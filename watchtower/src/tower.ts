/**
 * The watchtower loop. One pass: discover claims, simulate the new ones, challenge the bad ones (highest score first),
 * verify the rest on chain, check deadlines, then run the keeper (finalize, settle).
 * Nothing is sent unless a Sender is given (the CLI's --send).
 */
import { decodeEventLog, decodeFunctionResult, encodeFunctionData, type Hex, type TransactionReceipt } from "viem";
import { hubAbi, VERDICTS, type Verdict } from "./abi";
import { CALL_GAS, type Chain, type Claim, type Tournament } from "./chain";
import { chunkRange } from "./judge";
import { errText, type Log } from "./log";
import { sleep } from "./rpc";
import { InsufficientFunds, type Sender } from "./sender";
import { toJson, type Receipt, type Store } from "./store";
import { simulate, verifyOnChain, type Judge, type Simulated, type Verification } from "./verify";

export type TowerOptions = {
  chain: Chain; store: Store; log: Log; chainId: number; sender?: Sender; keeper?: boolean;
  /** only these cabinets / tournaments (empty = all). Set them in production: anyone can create tournaments. */
  cabinets?: bigint[]; tids?: bigint[];
  /** seconds before the challenge deadline at which an unsettled claim becomes a critical alert */
  nearSec?: number;
  /** stop verifying and look for new claims after this long */
  passBudgetMs?: number;
  estimateGas?: boolean; minBalanceWei?: bigint; judge?: Judge;
  /** withdraw won bonds (hub credit) back to the wallet once they reach this much; 0n turns it off. Default 0.002 OKB. */
  withdrawMinWei?: bigint;
  /**
   * Guard policy for open sponsoring: also guard any tournament whose bond is at least this much (a won bond then covers
   * the gas of a challenge), even if it is not in `tids`. Unset = only `tids` (or everything when `tids` is empty).
   */
  guardMinBondWei?: bigint;
  /** alert when the engine's fee float drops below this (payouts wait for a top-up). Default 0.01 OKB; 0n turns it off. */
  minFloatWei?: bigint;
};

type Work = { id: bigint; tid: bigint; claim: Claim; receipt: Receipt; sim?: Simulated; done: boolean };
type Tid = { t: Tournament; deadline: bigint; closed: boolean; ids: bigint[]; rechecked: boolean };

export class Tower {
  readonly works = new Map<bigint, Work>();
  readonly tids = new Map<bigint, Tid>();
  private seenCount = 0n;
  private lastPass: { at: string; ok: boolean; ms: number; block: string; chainTime: string } | null = null;
  private balance: bigint | null = null;
  private readonly startedAt = new Date().toISOString();

  constructor(private readonly o: TowerOptions) {}

  private get log() {
    return this.o.log;
  }

  /** Follow a transaction a previous run left behind, before anything else is sent. */
  async resume(): Promise<void> {
    if (!this.o.sender) return;
    try {
      const r = await this.o.sender.resume();
      const id = /^challenge claim (\d+)$/.exec(r?.label ?? "")?.[1];
      const stored = id ? this.o.store.receipt(id) : null;
      if (stored && r?.receipt?.status === "success") this.o.store.save({ ...stored, status: "voided", challenge: challengeInfo(r.receipt, BigInt(id!)), note: null, updatedAt: new Date().toISOString() });
      if (r) this.log.info(`resumed "${r.label}": ${r.receipt ? `${r.receipt.status} in block ${r.receipt.blockNumber}` : "replaced by another transaction"}`);
    } catch (e) {
      this.log.alert("critical", "resume", `could not finish the in-flight transaction: ${errText(e)}`);
    }
  }

  async run(opts: { intervalMs: number; signal?: AbortSignal }): Promise<void> {
    await this.resume();
    while (!opts.signal?.aborted) {
      await this.pass();
      this.o.store.touchLock();
      const until = Date.now() + opts.intervalMs;
      while (Date.now() < until && !opts.signal?.aborted) await sleep(Math.min(250, opts.intervalMs));
    }
  }

  /** Never throws: a failed pass is an alert, and the next one tries again. */
  async pass(): Promise<boolean> {
    const t0 = Date.now();
    let block = 0n;
    let now = 0n;
    let ok = true;
    try {
      ({ block, timestamp: now } = await this.o.chain.now());
      ok = await this.discover(now);
    } catch (e) {
      ok = false;
      this.log.alert("critical", "pass", `cannot read the chain, nothing is being verified: ${errText(e)}`);
      this.deadlines(BigInt(Math.floor(Date.now() / 1000))); // the local clock is better than silence
    }
    if (block > 0n) {
      ok = (await this.process(t0)) && ok;
      ok = (await this.guard("recheck", () => this.recheck(now))) && ok;
      ok = (await this.guard("balance", () => this.checkBalance())) && ok;
      this.deadlines(now);
      if (this.o.keeper !== false) for (const [tid, x] of this.tids) if (!x.closed) ok = (await this.guard(`keeper:${tid}`, () => this.keep(tid, x))) && ok;
      if (this.o.estimateGas !== false) await this.fillGas(t0);
    }
    this.lastPass = { at: new Date().toISOString(), ok, ms: Date.now() - t0, block: block.toString(), chainTime: now.toString() };
    return ok;
  }

  private async guard(key: string, f: () => Promise<void>): Promise<boolean> {
    try {
      await f();
      return true;
    } catch (e) {
      this.log.alert("critical", key, `${key}: ${errText(e)}`);
      return false;
    }
  }

  // ------------------------------------------------------------------ discovery

  /** true when limited to a tournament allowlist (--tids): --cabinets alone does not stop decoy tournaments on our cabinets. */
  get filtered(): boolean {
    return !!this.o.tids?.length || this.o.guardMinBondWei !== undefined;
  }

  /** Listed in `tids`, or (with a guard policy) not excluded before its bond is known. */
  private listed(tid: bigint): boolean {
    return !this.o.tids?.length || this.o.tids.includes(tid) || this.o.guardMinBondWei !== undefined;
  }

  /** Whether this watchtower guards (and keeps) the tournament. Decoys with a bond below the policy are left alone. */
  selected(tid: bigint, t: Tournament): boolean {
    const explicit = !!this.o.tids?.includes(tid);
    if (!explicit) {
      if (this.o.guardMinBondWei !== undefined) {
        if (t.bond < this.o.guardMinBondWei) return false;
      } else if (this.o.tids?.length) return false;
    }
    return !this.o.cabinets?.length || this.o.cabinets.includes(t.cabinetId);
  }

  private async discover(now: bigint): Promise<boolean> {
    let ok = true;
    const { chain } = this.o;
    const n = await chain.tournamentCount();
    if (n < this.seenCount) throw new Error(`the RPC is behind: ${n} tournaments, saw ${this.seenCount} before`);
    this.seenCount = n;
    for (let tid = 1n; tid <= n; tid++) {
      const known = this.tids.get(tid);
      if (known?.closed) continue;
      if (!this.listed(tid)) continue;
      const good = await this.guard(`tournament:${tid}`, async () => {
        // Before its end a tournament has no claims and nothing can change that matters here.
        if (known && now <= known.t.end) return;
        const t = await chain.tournament(tid);
        const x: Tid = known ?? { t, deadline: await chain.challengeDeadline(tid), closed: false, ids: [], rechecked: false };
        x.t = t;
        this.tids.set(tid, x);
        if (!this.selected(tid, t)) {
          x.closed = true;
          return;
        }
        if (now <= t.end) return;
        const ids = await chain.claimIds(tid);
        if (ids.length < x.ids.length) throw new Error(`the RPC is behind: ${ids.length} claims, saw ${x.ids.length} before`);
        x.ids = ids;
      });
      ok = ok && good;
    }
    return ok;
  }

  // ------------------------------------------------------------------ claims

  private async process(t0: number): Promise<boolean> {
    let ok = true;
    // 1. Load and simulate everything new. Cheap (milliseconds), so fraud is found before any long work starts.
    for (const [tid, x] of this.tids) {
      if (x.closed) continue;
      for (const id of x.ids) {
        if (this.works.get(id)?.done) continue;
        if (!(await this.attempt(id, () => this.load(tid, id)))) ok = false;
      }
    }
    const todo = [...this.works.values()].filter((w) => !w.done && w.sim).sort((a, b) => b.claim.score - a.claim.score);
    // 2. Challenge the bad ones.
    for (const w of todo.filter((w) => w.sim!.sim.verdict !== "Holds")) {
      if (!(await this.attempt(w.id, () => this.handleFraud(w)))) ok = false;
    }
    // 3. Verify the rest on chain, but come back for new claims after a while.
    for (const w of todo.filter((w) => w.sim!.sim.verdict === "Holds")) {
      if (Date.now() - t0 > (this.o.passBudgetMs ?? 60_000)) break;
      if (!(await this.attempt(w.id, () => this.handleGood(w)))) ok = false;
      this.o.store.touchLock();
    }
    return ok;
  }

  private async attempt(id: bigint, f: () => Promise<void>): Promise<boolean> {
    try {
      await f();
      return true;
    } catch (e) {
      const msg = errText(e);
      this.log.alert("critical", `claim:${id}`, `claim ${id} is NOT verified: ${msg}`);
      const w = this.works.get(id);
      if (w) this.save(w, { status: w.receipt.status === "fraud" ? "fraud" : "error", note: msg });
      return false;
    }
  }

  private async load(tid: bigint, id: bigint): Promise<void> {
    const { chain, store } = this.o;
    const claim = await chain.getClaim(id);
    let w = this.works.get(id);
    if (!w || w.claim.commitment !== claim.commitment) {
      const stored = store.receipt(id);
      const receipt = stored && matches(stored, claim) ? stored : this.blank(id, claim);
      w = { id, tid, claim, receipt, done: false };
      this.works.set(id, w);
    }
    w.claim = claim;
    if (claim.tid !== tid) throw new Error(`claim ${id} belongs to tournament ${claim.tid}, listed under ${tid}`);
    if (claim.status === 2) return this.markVoided(w);
    if (claim.status !== 1) throw new Error(`claim ${id} has status ${claim.status}`);
    if (w.receipt.status === "verified") {
      w.done = true;
      return;
    }
    if (!w.sim) {
      const data = await chain.claimData(id);
      w.sim = await simulate(chain, data, this.o.judge);
      this.save(w, describe(w.sim));
    }
  }

  private async handleGood(w: Work): Promise<void> {
    const v = await verifyOnChain(this.o.chain, w.sim!, false);
    this.record(w, v);
    if (v.status === "disagree") {
      this.log.alert("critical", `disagree:${w.id}`, `claim ${w.id}: SIMULATOR AND CHAIN DISAGREE (${v.note}). Not verified, not challenged: a person must look. Repeat with "coinop verify ${w.id}"`);
      return;
    }
    w.done = true;
    this.log.info(`claim ${w.id} verified: score ${w.claim.score}, ${v.sim.chunks} chunks, sim ${v.simMs.toFixed(0)} ms, chain ${v.chainMs.toFixed(0)} ms`);
  }

  private async handleFraud(w: Work): Promise<void> {
    const x = this.tids.get(w.tid)!;
    if (w.receipt.status === "fraud" && (x.t.finalized || (await this.o.chain.now()).timestamp > x.deadline)) return; // missed: already reported
    const v = await verifyOnChain(this.o.chain, w.sim!, true);
    this.record(w, v);
    if (v.note) this.log.alert("critical", `disagree:${w.id}`, `claim ${w.id}: SIMULATOR AND CHAIN DISAGREE (${v.note})${v.status === "fraud" ? "" : ". Not verified and not challenged: a person must look"}`);
    if (v.status !== "fraud") return;
    const { timestamp } = await this.o.chain.now();
    if (timestamp > x.deadline || x.t.finalized) {
      this.log.alert("critical", `missed:${w.id}`, `claim ${w.id} is FRAUD (${v.sim.verdict}) but its challenge window is over`);
      return;
    }
    await this.challenge(w, v.chain.verdict, v.chain.badChunk!, v.chain.stateAtChunkStart!);
  }

  /** Simulate, then send. Throws on failure; the next pass tries again until the deadline. */
  async challenge(w: Work, expected: Verdict, chunk: number, state: Hex): Promise<void> {
    const { chain, sender } = this.o;
    const d = w.sim!.data;
    const data = encodeFunctionData({ abi: hubAbi, functionName: "challenge", args: [w.id, BigInt(chunk), state, d.event.inputsPacked, d.event.checkpoints] });
    const from = sender?.address;
    const sim = await chain.pc.call({ to: chain.hub, data, gas: CALL_GAS, ...(from ? { account: from } : {}) }).catch(async (e) => {
      if ((await chain.getClaim(w.id)).status === 2) return null; // someone else was faster
      throw new Error(`challenge simulation failed: ${decodeRevert(e)}`);
    });
    if (!sim) return this.markVoided(w);
    const verdict = VERDICTS[decodeFunctionResult({ abi: hubAbi, functionName: "challenge", data: sim.data ?? "0x" })];
    if (verdict !== expected) throw new Error(`challenge simulation returned ${verdict}, expected ${expected}`);
    if (!sender) {
      this.log.alert("critical", `dry:${w.id}`, `claim ${w.id} (score ${w.claim.score}) is FRAUD: ${expected} in chunk ${chunk}. Challenge simulated OK. DRY RUN: not sent (start with --send)`);
      return;
    }
    const gas = await this.gasFor(data, 120n, 0n, 60_000_000n);
    this.log.info(`claim ${w.id}: challenging ${expected} in chunk ${chunk}`);
    let r;
    try {
      r = await sender.send({ label: `challenge claim ${w.id}`, to: chain.hub, data, gas }, async () => (await chain.getClaim(w.id)).status !== 1);
    } catch (e) {
      if (e instanceof InsufficientFunds) this.log.alert("critical", "funds", errText(e));
      w.claim = await chain.getClaim(w.id);
      if (w.claim.status === 2) return this.markVoided(w);
      throw e;
    }
    w.claim = await chain.getClaim(w.id);
    if (w.claim.status !== 2) throw new Error(`challenge tx ${r.transactionHash} ${r.status}, but the claim is still Pending`);
    if (r.status !== "success") return this.markVoided(w); // ours reverted because someone else's landed first
    w.done = true;
    const info = challengeInfo(r, w.id);
    this.save(w, { status: "voided", challenge: info, note: null });
    this.log.info(`claim ${w.id} VOIDED: ${info.verdict}, tx ${r.transactionHash}, gas ${r.gasUsed}`);
    await this.reclaimBonds().catch((e) => this.log.alert("warn", "withdraw", `withdraw failed: ${errText(e)}`));
  }

  /**
   * Bonds won by challenges are credited in the hub, not paid to the wallet. Pull them back so a flood of bonded fake
   * claims pays for its own challenges instead of draining the wallet (audit contracts-2 / webflow-1).
   */
  async reclaimBonds(): Promise<void> {
    const { chain, sender } = this.o;
    const min = this.o.withdrawMinWei ?? 2_000_000_000_000_000n;
    if (!sender || min === 0n) return;
    const credit = await chain.credit(sender.address);
    if (credit < min) return;
    const data = encodeFunctionData({ abi: hubAbi, functionName: "withdraw", args: [] });
    const r = await sender.send({ label: "withdraw won bonds", to: chain.hub, data, gas: 120_000n });
    this.log.info(`withdrew ${credit} wei of won bonds: tx ${r.transactionHash} ${r.status}`);
  }

  /** The CLI's `challenge`. `fromChain`: a person decided that the chain's re-run counts where the simulator disagrees. */
  async challengeOne(id: bigint, fromChain: boolean): Promise<boolean> {
    const { chain } = this.o;
    await this.resume();
    const claim = await chain.getClaim(id);
    const w: Work = { id, tid: claim.tid, claim, receipt: this.o.store.receipt(id) ?? this.blank(id, claim), done: false };
    this.works.set(id, w);
    if (claim.status !== 1) throw new Error(`claim ${id} is not Pending`);
    const v = await verifyOnChain(chain, await simulate(chain, await chain.claimData(id), this.o.judge), false);
    w.sim = v;
    this.record(w, v);
    this.log.info(`claim ${id}: simulator ${v.sim.verdict}, chain ${v.chain.verdict}`);
    if (v.chain.verdict === "Holds" || (v.status !== "fraud" && !fromChain)) return false;
    await this.challenge(w, v.chain.verdict, v.chain.badChunk!, v.chain.stateAtChunkStart!);
    return true;
  }

  private markVoided(w: Work): void {
    w.done = true;
    if (w.receipt.status === "voided") return;
    if (w.receipt.status === "verified") this.log.alert("critical", `voided-good:${w.id}`, `claim ${w.id} was verified here, but it is Invalid on chain`);
    this.save(w, { status: "voided", challenge: w.receipt.challenge ?? { tx: null, block: null, gasUsed: null, verdict: null, by: "not this watchtower" }, note: "already Invalid on chain" });
    this.log.info(`claim ${w.id} is already Invalid on chain`);
  }

  /** Once, in the last 15 minutes of each window: is every claim still the one we verified (reorg, wrong node)? */
  private async recheck(now: bigint): Promise<void> {
    for (const x of this.tids.values()) {
      if (x.closed || x.rechecked || now < x.deadline - 900n || now > x.deadline) continue;
      for (const id of x.ids) {
        const w = this.works.get(id);
        if (!w?.done) continue;
        const c = await this.o.chain.getClaim(id);
        if (matches(w.receipt, c) && (w.receipt.status === "voided") === (c.status === 2)) continue;
        this.log.alert("critical", `changed:${id}`, `claim ${id} changed on chain after it was checked; checking it again`);
        this.works.delete(id);
      }
      x.rechecked = true;
    }
  }

  private deadlines(now: bigint): void {
    const near = BigInt(this.o.nearSec ?? 600);
    for (const w of this.works.values()) {
      if (w.done) continue;
      const x = this.tids.get(w.tid)!;
      if (x.closed) continue;
      const left = x.deadline - now;
      if (left < 0n) this.log.alert("critical", `late:${w.id}`, `claim ${w.id} (${w.receipt.status}) was not settled before its challenge deadline`);
      else if (left <= near) this.log.alert("critical", `near:${w.id}`, `claim ${w.id} is ${w.receipt.status} and only ${left} s remain to challenge it`);
    }
  }

  private async checkBalance(): Promise<void> {
    if (!this.o.sender) return;
    await this.reclaimBonds().catch((e) => this.log.alert("warn", "withdraw", `withdraw failed: ${errText(e)}`));
    this.balance = await this.o.sender.balance();
    const min = this.o.minBalanceWei ?? 10_000_000_000_000_000n;
    if (this.balance < min) this.log.alert("critical", "balance", `wallet ${this.o.sender.address} holds ${this.balance} wei, less than ${min}: challenges may fail`);
    const minFloat = this.o.minFloatWei ?? 10_000_000_000_000_000n;
    if (minFloat > 0n) {
      const f = await this.o.chain.engineFloat();
      if (f < minFloat) this.log.alert("warn", "float", `the engine fee float holds ${f} wei, less than ${minFloat}: payouts wait until it is topped up`);
    }
  }

  // ------------------------------------------------------------------ keeper

  /** The claims that stop us from finalizing: anything Pending that this watchtower has not verified. Fresh reads. */
  async blockers(tid: bigint): Promise<string[]> {
    const out: string[] = [];
    for (const id of await this.o.chain.claimIds(tid)) {
      const c = await this.o.chain.getClaim(id);
      if (c.status === 2) continue;
      const w = this.works.get(id);
      if (w?.done && w.receipt.status === "verified" && matches(w.receipt, c)) continue;
      out.push(`${id} (${w?.receipt.status ?? "not seen"})`);
    }
    return out;
  }

  private async keep(tid: bigint, x: Tid): Promise<void> {
    const { chain, sender } = this.o;
    const { timestamp } = await chain.now();
    if (timestamp <= x.deadline) return;
    x.t = await chain.tournament(tid);
    if (!x.t.finalized) {
      const bad = await this.blockers(tid);
      if (bad.length) {
        this.log.alert("critical", `refuse:${tid}`, `NOT finalizing tournament ${tid}: unverified Pending claims ${bad.slice(0, 10).join(", ")}${bad.length > 10 ? " ..." : ""}`);
        return;
      }
      const data = encodeFunctionData({ abi: hubAbi, functionName: "finalize", args: [tid] });
      if (!(await this.sendKeeper(`finalize tournament ${tid}`, data))) return;
      x.t = await chain.tournament(tid);
      if (!x.t.finalized) throw new Error(`tournament ${tid} is still not finalized`);
      this.log.info(`tournament ${tid} finalized, paid out ${x.t.paidOut} of ${x.t.pool}`);
    }
    await this.settle(tid, x);
  }

  private async settle(tid: bigint, x: Tid): Promise<void> {
    const { chain, sender } = this.o;
    const unpaid = async () => (await chain.legsOf(tid)).map((l, i) => ({ ...l, i })).filter((l) => !l.paid);
    let legs = await unpaid();
    if (!legs.length) {
      // legsOf is empty only if every leg amount was zero, which the hub cannot produce for a pool > 0
      x.closed = true;
      return;
    }
    // settle() swallows a failed payout, so its simulation proves nothing. settleLeg() reverts: ask it, leg by leg.
    const payable: number[] = [];
    const broken: string[] = [];
    for (const l of legs) {
      try {
        await chain.pc.call({ to: chain.hub, data: encodeFunctionData({ abi: hubAbi, functionName: "settleLeg", args: [tid, BigInt(l.i)] }), ...(sender ? { account: sender.address } : {}) });
        payable.push(l.i);
      } catch (e) {
        broken.push(`leg ${l.i} to ${l.to}: ${decodeRevert(e)}`);
      }
    }
    if (broken.length) this.log.alert("critical", `legs:${tid}`, `tournament ${tid}: ${broken.length} unpaid leg(s) cannot be paid now (engine float empty, or the recipient rejects): ${broken.slice(0, 3).join("; ")}`);
    if (!payable.length) return;
    if (!broken.length) {
      const data = encodeFunctionData({ abi: hubAbi, functionName: "settle", args: [tid] });
      if (!(await this.sendKeeper(`settle tournament ${tid}`, data))) return;
    } else {
      for (const i of payable) {
        const data = encodeFunctionData({ abi: hubAbi, functionName: "settleLeg", args: [tid, BigInt(i)] });
        if (!(await this.sendKeeper(`settle leg ${i} of tournament ${tid}`, data))) return;
      }
    }
    legs = await unpaid();
    if (legs.length) throw new Error(`tournament ${tid}: ${legs.length} leg(s) are still unpaid after settling`);
    x.closed = true;
    x.t = await chain.tournament(tid);
    this.log.info(`tournament ${tid} fully paid`);
  }

  /** false in dry-run. finalize/settle catch a failed payout inside, so a tight gas estimate could make it fail: be generous. */
  private async sendKeeper(label: string, data: Hex): Promise<boolean> {
    const { chain, sender } = this.o;
    try {
      await chain.pc.call({ to: chain.hub, data, ...(sender ? { account: sender.address } : {}) });
    } catch (e) {
      throw new Error(`${label}: simulation failed: ${decodeRevert(e)}`);
    }
    if (!sender) {
      this.log.info(`DRY RUN: would ${label}`);
      return false;
    }
    const r = await sender.send({ label, to: chain.hub, data, gas: await this.gasFor(data, 200n, 1_000_000n, 30_000_000n) });
    if (r.status !== "success") throw new Error(`${label}: tx ${r.transactionHash} reverted`);
    this.log.info(`${label}: tx ${r.transactionHash}, gas ${r.gasUsed}`);
    return true;
  }

  private async gasFor(data: Hex, percent: bigint, extra: bigint, fallback: bigint): Promise<bigint> {
    try {
      const est = await this.o.chain.pc.estimateGas({ account: this.o.sender!.address, to: this.o.chain.hub, data });
      const g = (est * percent) / 100n + extra;
      return g > 200_000_000n ? 200_000_000n : g;
    } catch (e) {
      this.log.alert("warn", "estimate", `gas estimate failed, using ${fallback}: ${errText(e)}`);
      return fallback;
    }
  }

  // ------------------------------------------------------------------ receipts

  private blank(id: bigint, c: Claim): Receipt {
    return {
      schema: "coinop.receipt.v1", chainId: this.o.chainId, hub: this.o.chain.hub, claimId: id.toString(), tid: c.tid.toString(), player: c.player,
      score: c.score, nTicks: c.nTicks, commitment: c.commitment, claimBlock: c.blockNumber.toString(), status: "error", verdict: null, badChunk: null,
      chunks: null, circuit: null, round: null, sim: null, chain: null, gas: null, challenge: null, note: "not checked yet", updatedAt: "",
    };
  }

  private save(w: Work, patch: Partial<Receipt>): void {
    w.receipt = { ...w.receipt, ...patch, updatedAt: new Date().toISOString() };
    this.o.store.save(w.receipt);
  }

  private record(w: Work, v: Verification): void {
    this.save(w, { ...describe(v), ...fromVerification(v) });
  }

  /** Measured gas of each chunk the chain re-ran, added when there is nothing more urgent to do. */
  private async fillGas(t0: number): Promise<void> {
    for (const w of this.works.values()) {
      if (!w.done || w.receipt.gas || !w.receipt.chain || !w.sim) continue;
      if (Date.now() - t0 > (this.o.passBudgetMs ?? 60_000)) return;
      try {
        this.save(w, { gas: await estimateGas(this.o.chain, w.sim) });
        w.sim = undefined; // no longer needed
      } catch (e) {
        this.log.alert("warn", `gas:${w.id}`, `claim ${w.id}: gas estimate failed: ${errText(e)}`);
        return;
      }
    }
  }

  // ------------------------------------------------------------------ status

  snapshot() {
    const receipts = this.o.store.receipts();
    const count = (s: string) => receipts.filter((r) => r.status === s).length;
    return {
      service: "coinop-watchtower", chainId: this.o.chainId, hub: this.o.chain.hub, mode: this.o.sender ? "send" : "dry-run",
      wallet: this.o.sender?.address ?? null, balanceWei: this.balance?.toString() ?? null, startedAt: this.startedAt, lastPass: this.lastPass,
      rpcs: this.o.chain.pool.health(),
      counts: { claims: receipts.length, verified: count("verified"), voided: count("voided"), fraudPending: count("fraud"), disagree: count("disagree"), error: count("error") },
      tournaments: [...this.tids].filter(([tid, x]) => this.selected(tid, x.t)).map(([tid, x]) => ({
        tid: tid.toString(), cabinetId: x.t.cabinetId.toString(), pool: x.t.pool.toString(), paidOut: x.t.paidOut.toString(), end: x.t.end.toString(),
        challengeDeadline: x.deadline.toString(), finalized: x.t.finalized, fullyPaid: x.closed, claims: x.ids.length,
      })),
      receipts, alerts: this.log.recent.slice(-50),
    };
  }

  statusJson = () => toJson(this.snapshot());
}

function challengeInfo(r: TransactionReceipt, claimId: bigint): NonNullable<Receipt["challenge"]> {
  let verdict: Verdict | null = null;
  for (const l of r.logs) {
    try {
      const e = decodeEventLog({ abi: hubAbi, data: l.data, topics: l.topics });
      if (e.eventName === "Challenged" && e.args.claimId === claimId) verdict = VERDICTS[e.args.verdict] ?? null;
    } catch {
      /* another contract's event */
    }
  }
  return { tx: r.transactionHash, block: r.blockNumber.toString(), gasUsed: r.gasUsed.toString(), verdict, by: "this watchtower" };
}

/** A stored result may only be reused for exactly the claim it was made for. */
export function matches(r: Receipt, c: Claim): boolean {
  return (
    r.commitment === c.commitment && r.tid === c.tid.toString() && r.score === c.score && r.nTicks === c.nTicks &&
    r.player.toLowerCase() === c.player.toLowerCase() && r.claimBlock === c.blockNumber.toString()
  );
}

function describe(s: Simulated): Partial<Receipt> {
  const r = s.data.round;
  return {
    chunks: s.sim.chunks,
    circuit: { processor: r.processor, circuitId: r.circuitId.toString(), netlistHash: s.circuit.netlistHash, gates: s.circuit.gateCount, nState: r.nState },
    round: { seed: r.seed, maxTicks: r.maxTicks },
    sim: { verdict: s.sim.verdict, badChunk: s.sim.badChunk, score: s.sim.score, ms: Math.round(s.simMs) },
    note: "simulated; not verified on chain yet",
  };
}

export function fromVerification(v: Verification): Partial<Receipt> {
  const c = v.chain;
  return {
    status: v.status, verdict: v.status === "disagree" ? null : v.sim.verdict, badChunk: v.sim.badChunk,
    chain: { verdict: c.verdict, badChunk: c.badChunk, score: c.score, chunksRun: c.chunksRun, ethCalls: c.calls, atBlock: v.atBlock.toString(), ms: Math.round(v.chainMs) },
    note: v.note,
  };
}

/** Holds: every chunk. Bad: the chunk a challenge re-runs. */
export async function estimateGas(chain: Chain, s: Simulated): Promise<NonNullable<Receipt["gas"]>> {
  const which = s.sim.badChunk === null ? Array.from({ length: s.sim.chunks }, (_, j) => j) : [s.sim.badChunk];
  const perChunk: bigint[] = [];
  for (const j of which) {
    const { from, n } = chunkRange(s.data.event.nTicks, j);
    perChunk.push(await chain.estimateChunk(s.data, s.sim.states[j]!, from, n));
  }
  return { source: "eth_estimateGas(runChunk)", perChunk: perChunk.map(String), total: perChunk.reduce((a, b) => a + b, 0n).toString() };
}

export function decodeRevert(e: unknown): string {
  const errors: Record<string, string> = {};
  for (const a of hubAbi) if (a.type === "error") errors[selectorOf(a.name)] = a.name;
  for (let x = e as { data?: unknown; cause?: unknown } | undefined; x; x = x.cause as never) {
    const raw = typeof x.data === "string" ? x.data : (x.data as { data?: string } | undefined)?.data;
    if (typeof raw === "string" && raw.length >= 10) return errors[raw.slice(0, 10)] ?? `revert ${raw.slice(0, 10)}`;
  }
  return errText(e);
}
const selectorOf = (name: string): Hex => encodeFunctionData({ abi: [{ type: "function", name, inputs: [], outputs: [], stateMutability: "view" }], functionName: name }).slice(0, 10) as Hex;

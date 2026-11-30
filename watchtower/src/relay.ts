/**
 * TapeSend relay (docs/TAPESEND.md). Reads ChallengeRelay requests, re-runs each replay on the chip simulator, applies
 * spam limits, and delivers a TAP-10 public message from the lobby container (the holder calls hub.send). It also sends
 * payout receipts (receipts.ts). Dry-run unless a Messenger is given (`coinop relay --send`, key LOBBY_PK).
 *
 * Discovery needs no log scanning: ChallengeRelay keeps `count` and `blockOf(id)`, so each request is one view call plus
 * a one-block eth_getLogs (X Layer caps log ranges at 100 blocks). Requests are handled strictly in id order, and a
 * request whose log cannot be read stops the pass (it is retried; it is never skipped).
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { decodeEventLog, getAddress, hexToBytes, keccak256, parseAbi, toHex, type Address, type Hex, type PublicClient, type TransactionReceipt } from "viem";
import { normalizeCabinet, type CabinetDef } from "@coin-op/engine/cabinet";
import { decodeReplay } from "@coin-op/engine/replay";
import {
  blobToFragment, challengePayload, challengeRef, digestOf, endpointFor, HUB, LOBBY, lobbySendCalldata, relayAbi, scoreChallenge, tapesendAbi,
} from "@coin-op/engine/tapesend";
import { errText, type Log } from "./log";
import { writeAtomic } from "./store";

export class DataMissing extends Error {}

export type Request = { id: bigint; from: Address; to: Address; cabinetId: number; blob: Hex; block: bigint; timestamp: bigint };
export type OutEntry = { to: Hex; digest: Hex };

/** What the relay reads from the chain. ViemRelayChain is the real one; tests use a fake. */
export interface RelayChain {
  head(): Promise<{ block: bigint; timestamp: bigint }>;
  relayCount(): Promise<bigint>;
  /** null = the request's log is not visible yet (or a node is behind) */
  request(id: bigint): Promise<Request | null>;
  /** the newest `n` entries of the lobby container's outbox */
  outbox(n: number): Promise<OutEntry[]>;
  /** current holder of the lobby NFT (the only address that can send as the lobby) */
  holder(): Promise<Address>;
  netlistHash(circuitId: number): Promise<Hex>;
  balance(a: Address): Promise<bigint>;
  estimateGas(from: Address, to: Address, data: Hex): Promise<bigint>;
}

/** Sends one transaction and waits for its receipt. sender.ts Sender has this shape. */
export interface Messenger {
  readonly address: Address;
  send(tx: { label: string; to: Address; data: Hex; gas: bigint }): Promise<TransactionReceipt>;
  resume?(): Promise<{ label: string; receipt: TransactionReceipt | null } | null>;
}

const ownerAbi = parseAbi(["function ownerOf(uint256) view returns (address)", "function netlist(uint256) view returns (bytes)"]);

export class ViemRelayChain implements RelayChain {
  constructor(readonly pc: PublicClient, readonly relay: Address, readonly hub: Address = HUB) {}

  async head() {
    const b = await this.pc.getBlock({ blockTag: "latest" });
    return { block: b.number!, timestamp: b.timestamp };
  }

  relayCount() {
    return this.pc.readContract({ address: this.relay, abi: relayAbi, functionName: "count" });
  }

  async request(id: bigint): Promise<Request | null> {
    const block = await this.pc.readContract({ address: this.relay, abi: relayAbi, functionName: "blockOf", args: [id] });
    if (block === 0n) return null;
    const logs = await this.pc.getLogs({
      address: this.relay, event: relayAbi.find((x) => x.type === "event" && x.name === "ChallengeRequested")!, args: { id }, fromBlock: block, toBlock: block,
    } as never);
    const l = (logs as unknown as { topics: [Hex, ...Hex[]]; data: Hex }[])[0];
    if (!l) return null;
    const ev = decodeEventLog({ abi: relayAbi, eventName: "ChallengeRequested", topics: l.topics, data: l.data });
    const b = await this.pc.getBlock({ blockNumber: block });
    return { id, from: ev.args.from, to: ev.args.to, cabinetId: ev.args.cabinetId, blob: ev.args.replayBlob, block, timestamp: b.timestamp };
  }

  async outbox(n: number): Promise<OutEntry[]> {
    const total = await this.pc.readContract({ address: this.hub, abi: tapesendAbi, functionName: "outboxCount", args: [LOBBY.container] });
    const k = BigInt(Math.min(n, 200));
    const start = total > k ? total - k : 0n;
    if (total === 0n) return [];
    const page = await this.pc.readContract({ address: this.hub, abi: tapesendAbi, functionName: "outboxPage", args: [LOBBY.container, start, total - start] });
    return page.map((e) => ({ to: e.to, digest: e.digest }));
  }

  holder() {
    return this.pc.readContract({ address: LOBBY.processor, abi: ownerAbi, functionName: "ownerOf", args: [LOBBY.tokenId] });
  }

  async netlistHash(circuitId: number) {
    return keccak256(await this.pc.readContract({ address: LOBBY.processor, abi: ownerAbi, functionName: "netlist", args: [BigInt(circuitId)] }));
  }

  balance(a: Address) {
    return this.pc.getBalance({ address: a });
  }

  estimateGas(from: Address, to: Address, data: Hex) {
    return this.pc.estimateGas({ account: from, to, data });
  }
}

/** The launch cabinets, by their circuit id on the COIN-OP processor (the ChallengeRelay `cabinetId`). */
export function loadCabinets(dir = fileURLToPath(new URL("../../web/src/cabinets/", import.meta.url))): Map<number, CabinetDef> {
  const out = new Map<number, CabinetDef>();
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".json")).sort()) {
    const def = normalizeCabinet(JSON.parse(readFileSync(join(dir, f), "utf8")), f.replace(/\.json$/, ""));
    const id = Number(def.onchain?.circuitId);
    if (def.demo || !def.onchain || def.onchain.processor.toLowerCase() !== LOBBY.processor.toLowerCase() || !Number.isInteger(id)) continue;
    out.set(id, def);
  }
  return out;
}

// ------------------------------------------------------------------ state

export type Status = "sent" | "dropped" | "already-sent" | "would-send";
export type RecordEntry = { status: Status; reason?: string; tx?: Hex; score?: number; at: string };
export type Accepted = { id: string; from: string; to: string; cab: number; ts: number };
export type RelayStateData = {
  schema: "coinop.relay.v1";
  chainId: number;
  relay: string;
  /** next request id to handle */
  next: string;
  records: Record<string, RecordEntry>;
  accepted: Accepted[];
  /** receipts.ts: "tid:leg" -> record */
  receipts: Record<string, RecordEntry>;
  /** receipts.ts: tid -> last block at which a prize leg was still unpaid (start of the LegPaid search) */
  watch: Record<string, string>;
  /** receipts.ts: tournaments whose prize legs are all paid and receipted */
  closed: string[];
};

/** Relay state on disk, written after every decision. In dry-run nothing is written (`persist` false). */
export class RelayState {
  readonly file: string;
  d: RelayStateData;

  constructor(dir: string, chainId: number, relay: Address, readonly persist: boolean) {
    this.file = join(dir, "relay-state.json");
    const fresh: RelayStateData = { schema: "coinop.relay.v1", chainId, relay: relay.toLowerCase(), next: "1", records: {}, accepted: [], receipts: {}, watch: {}, closed: [] };
    let d = fresh;
    if (existsSync(this.file)) {
      const r = JSON.parse(readFileSync(this.file, "utf8")) as RelayStateData;
      if (r.schema !== "coinop.relay.v1" || r.chainId !== chainId || r.relay !== relay.toLowerCase()) throw new Error(`${this.file} belongs to another relay or chain`);
      d = { ...fresh, ...r };
    }
    this.d = d;
  }

  save(): void {
    if (this.persist) writeAtomic(this.file, JSON.stringify(this.d, null, 2) + "\n");
  }
}

// ------------------------------------------------------------------ relay

export type Limits = {
  /** accepted requests per sender per hour (chain time of the requests) */
  perSender: number;
  /** accepted requests per (sender, recipient, cabinet) per hour */
  perPair: number;
  /** accepted requests per hour, all senders: bounds our gas spend */
  perHour: number;
};
export const DEFAULT_LIMITS: Limits = { perSender: 5, perPair: 1, perHour: 30 };
const HOUR = 3600;

export type RelayOptions = {
  chain: RelayChain; state: RelayState; log: Log; cabinets: Map<number, CabinetDef>; relay: Address;
  messenger?: Messenger; limits?: Limits;
  /** don't send below this balance (wei) */
  minBalanceWei?: bigint;
  /** lobby site, for links */
  base?: string;
  hub?: Address;
};

export type Decision = { ok: true; score: number; fragment: string } | { ok: false; reason: string };

export class Relay {
  private checked = false;
  private out: Set<string> | null = null;
  readonly limits: Limits;

  constructor(private readonly o: RelayOptions) {
    this.limits = o.limits ?? DEFAULT_LIMITS;
  }

  private get log() {
    return this.o.log;
  }
  private get s() {
    return this.o.state.d;
  }

  /** Refuse to run on cabinets whose bundled netlist is not the one on chain. */
  async preflight(): Promise<void> {
    if (this.checked) return;
    for (const [id, def] of this.o.cabinets) {
      const onchain = await this.o.chain.netlistHash(id);
      if (onchain !== keccak256(def.netlistHex)) throw new Error(`cabinet ${def.id}: bundled netlist differs from circuit #${id} on chain`);
    }
    this.checked = true;
  }

  /** Validity and spam rules. Pure apart from reading the accepted history. */
  decide(r: Request): Decision {
    const def = this.o.cabinets.get(r.cabinetId);
    if (!def) return { ok: false, reason: `unknown cabinet ${r.cabinetId}` };
    const to = r.to.toLowerCase();
    if (to === LOBBY.container.toLowerCase() || to === this.o.relay.toLowerCase()) return { ok: false, reason: "recipient is the lobby or the relay" };
    let replay;
    try {
      replay = decodeReplay(hexToBytes(r.blob));
    } catch (e) {
      return { ok: false, reason: `bad replay: ${errText(e)}` };
    }
    let score: number;
    try {
      ({ score } = scoreChallenge(def, replay));
    } catch (e) {
      return { ok: false, reason: `not a finished round on ${def.id}: ${errText(e)}` };
    }
    if (score < 1) return { ok: false, reason: "score 0: nothing to beat" };
    const ts = Number(r.timestamp);
    const recent = this.s.accepted.filter((a) => a.ts > ts - HOUR);
    const from = r.from.toLowerCase();
    if (recent.length >= this.limits.perHour) return { ok: false, reason: `relay limit: ${this.limits.perHour} challenges per hour` };
    if (recent.filter((a) => a.from === from).length >= this.limits.perSender) return { ok: false, reason: `sender limit: ${this.limits.perSender} per hour` };
    if (recent.filter((a) => a.from === from && a.to === to && a.cab === r.cabinetId).length >= this.limits.perPair)
      return { ok: false, reason: `pair limit: ${this.limits.perPair} per hour for the same friend and cabinet` };
    return { ok: true, score, fragment: blobToFragment(r.blob) };
  }

  /** Digests already in the lobby's outbox (newest 200). Refreshed once per pass. */
  async sentDigests(refresh = false): Promise<Set<string>> {
    if (!this.out || refresh) this.out = new Set((await this.o.chain.outbox(200)).map((e) => e.digest.toLowerCase()));
    return this.out;
  }

  /** May we send right now? Checks the holder and the balance; alerts otherwise. */
  async canSend(): Promise<boolean> {
    const m = this.o.messenger;
    if (!m) return false;
    const holder = await this.o.chain.holder();
    if (holder.toLowerCase() !== m.address.toLowerCase()) {
      this.log.alert("critical", "relay:holder", `lobby NFT is held by ${holder}, not by the relay key ${m.address}: nothing can be sent`);
      return false;
    }
    const bal = await this.o.chain.balance(m.address);
    if (bal < (this.o.minBalanceWei ?? 0n)) {
      this.log.alert("critical", "relay:balance", `relay wallet ${m.address} holds ${bal} wei, below the minimum: not sending`);
      return false;
    }
    return true;
  }

  /** Send one lobby message (or say what would be sent). true = delivered or already in the outbox. */
  async deliver(label: string, to: Address, ref: Hex, payload: Uint8Array, sending: boolean): Promise<{ done: boolean; tx?: Hex; already?: boolean }> {
    const digest = digestOf(ref, payload).toLowerCase();
    if ((await this.sentDigests()).has(digest)) return { done: true, already: true };
    const data = lobbySendCalldata(endpointFor(to), ref, payload);
    if (!sending || !this.o.messenger) {
      this.log.info(`DRY RUN: would send ${label} to ${to} (${payload.length} B payload)`);
      return { done: false };
    }
    const hub = this.o.hub ?? HUB;
    let gas: bigint;
    try {
      gas = ((await this.o.chain.estimateGas(this.o.messenger.address, hub, data)) * 3n) / 2n + 30_000n;
    } catch (e) {
      throw new Error(`${label}: hub.send would revert: ${errText(e)}`);
    }
    const r = await this.o.messenger.send({ label, to: hub, data, gas });
    if (r.status !== "success") throw new Error(`${label}: tx ${r.transactionHash} reverted`);
    this.out?.add(digest);
    this.log.info(`${label}: delivered to ${to}, tx ${r.transactionHash}, gas ${r.gasUsed}`);
    return { done: true, tx: r.transactionHash };
  }

  /** Follow a transaction a previous run left in flight. */
  async resume(): Promise<void> {
    const r = await this.o.messenger?.resume?.();
    if (!r) return;
    const id = /^challenge (\d+)$/.exec(r.label)?.[1];
    if (id && r.receipt?.status === "success" && BigInt(id) === BigInt(this.s.next)) {
      this.s.records[id] = { status: "sent", tx: r.receipt.transactionHash, at: new Date().toISOString() };
      this.s.next = (BigInt(id) + 1n).toString();
      this.o.state.save();
    }
    this.log.info(`resumed "${r.label}": ${r.receipt ? r.receipt.status : "replaced by another transaction"}`);
  }

  /** Handle every new request in id order. Returns the number handled. Throws on missing data (the next pass retries). */
  async pass(): Promise<number> {
    await this.preflight();
    const count = await this.o.chain.relayCount();
    let next = BigInt(this.s.next);
    if (next > count) return 0;
    // With a key: send, or stop if the key may not send (holder changed, low balance). Without one: dry run, decide
    // everything in memory (the state is not written) and say what would be sent.
    const sending = !!this.o.messenger;
    if (sending && !(await this.canSend())) return 0;
    if (sending && this.o.state.persist === false) throw new Error("a sending relay must persist its state");
    await this.sentDigests(true);
    let handled = 0;
    for (; next <= count; next++) {
      const r = await this.o.chain.request(next);
      if (!r) throw new DataMissing(`request ${next}: its log is not visible yet`);
      const d = this.decide(r);
      const key = next.toString();
      if (!d.ok) {
        this.log.info(`request ${next} from ${r.from} to ${r.to}: dropped (${d.reason})`);
        this.s.records[key] = { status: "dropped", reason: d.reason, at: new Date().toISOString() };
      } else {
        const def = this.o.cabinets.get(r.cabinetId)!;
        const payload = challengePayload({ from: getAddress(r.from), def, score: d.score, fragment: d.fragment, base: this.o.base });
        const res = await this.deliver(`challenge ${next}`, r.to, challengeRef(next), payload, sending);
        this.s.records[key] = { status: res.already ? "already-sent" : res.done ? "sent" : "would-send", tx: res.tx, score: d.score, at: new Date().toISOString() };
        this.s.accepted.push({ id: key, from: r.from.toLowerCase(), to: r.to.toLowerCase(), cab: r.cabinetId, ts: Number(r.timestamp) });
      }
      const cutoff = Number(r.timestamp) - 2 * HOUR;
      this.s.accepted = this.s.accepted.filter((a) => a.ts > cutoff);
      this.s.next = (next + 1n).toString();
      this.o.state.save();
      handled++;
    }
    return handled;
  }
}

export const ZERO: Address = getAddress(toHex(0, { size: 20 }));

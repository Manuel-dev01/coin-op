/**
 * The transactions a player sends: open, enter, commit, reveal, reclaimBond, withdraw, finalize, settle.
 *
 * Order of work for a commit (docs/CONTRACTS.md §5.4): buildRun -> newSalt -> ClaimVault.save (must succeed) -> send
 * commit(hash) -> confirm with commitmentOf. Only the hash leaves the browser. The run and salt are first put in a
 * request by `reveal`, and only after a block with timestamp > end was read from the chain.
 *
 * Success is always decided by contract state, never by the wallet's answer: in-app wallets can lose the promise,
 * and speed-ups change the transaction hash.
 */
import { decodeErrorResult, encodeFunctionData } from "viem";
import type { Circuit } from "@coin-op/sim";
import { makeBackup } from "./backup";
import { buildRun, CHUNK_TICKS, hashRun, newSalt, type ClaimScope, type ClaimVault, type RevealArgs, type Run } from "./claim";
import type { ChainReader } from "./chain";
import { hubAbi } from "./hubAbi";
import { LeakGuard } from "./leak";
import { RpcError, type Hex } from "./rpc";
import type { StorageRisk } from "./storage";
import { canCommit, canReveal, commitValue, revealDeadline, ZERO_HASH, type Address, type Tournament } from "./tournament";
import { toWalletError, WalletError, type WalletErrorCode } from "./wallet";

export type Sender = {
  account: Address;
  send(tx: { from: Address; to: Address; data: Hex; value?: bigint }): Promise<Hex>;
};

export type FlowErrorCode =
  | "notEntered" | "notOpen" | "closed" | "tooEarly" | "revealWindowOver" | "alreadyRevealed" | "noCommitment"
  | "runNotHere" | "runChanged" | "scoreZero" | "badRun" | "wrongSeed" | "storageBlocked" | "backupNeeded"
  | "vault" | "wrongAccount" | "reverted" | "rpc";
export class FlowError extends Error {
  constructor(readonly code: FlowErrorCode, message: string = code, readonly revert?: string) {
    super(message);
  }
}

export type TxResult =
  | { kind: "confirmed"; tx?: Hex }
  | { kind: "walletError"; code: WalletErrorCode; message: string } // nothing was sent, as far as we know
  | { kind: "reverted"; tx: Hex }
  | { kind: "dropped"; tx: Hex } // its nonce was used by another transaction (cancelled in the wallet)
  | { kind: "overwritten"; tx?: Hex; hash: Hex } // another commit from this wallet landed instead
  | { kind: "unknown"; tx?: Hex }; // no answer in time: may still land. Never report this as failed.

export const scopeKey = (s: ClaimScope) => `${s.chainId}:${s.hub}:${s.tid}:${s.player}`.toLowerCase();

/** TournamentHub error name inside an RPC or wallet error, if there is one. */
export function revertName(e: unknown): string | undefined {
  const data = e instanceof RpcError || e instanceof WalletError ? e.data : undefined;
  if (!data) return undefined;
  try {
    return decodeErrorResult({ abi: hubAbi, data }).errorName;
  } catch {
    return undefined;
  }
}

export type FlowDeps = {
  reader: ChainReader;
  vault: ClaimVault;
  guard: LeakGuard;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  pollMs?: number;
  timeoutMs?: number;
};

export type PreparedCommit = {
  scope: ClaimScope;
  hash: Hex;
  reveal: RevealArgs;
  /** Contains the run and the salt: for the player's own backup only. */
  backup: string;
  /** storage is not proven durable: sendCommit refuses unless the player confirmed the backup is saved */
  backupFirst: boolean;
};

export class ClaimFlow {
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private readonly pollMs: number;
  private readonly timeoutMs: number;

  constructor(private readonly d: FlowDeps) {
    this.sleep = d.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.now = d.now ?? (() => Date.now());
    this.pollMs = d.pollMs ?? 2000;
    this.timeoutMs = d.timeoutMs ?? 90_000;
  }

  private get hub(): Address {
    return this.d.reader.addr.hub;
  }
  scope(tid: bigint, player: Address): ClaimScope {
    return { chainId: this.d.reader.addr.chainId, hub: this.hub, tid, player };
  }

  /**
   * Put every stored run of this scope under the leak guard, or release the scope once the chain says it ended.
   * Call whenever a tournament is loaded.
   */
  syncGuard(scope: ClaimScope, end: bigint, chainTimestamp: bigint, seed?: number) {
    if (this.d.guard.releaseIfEnded(scopeKey(scope), end, chainTimestamp)) return;
    let saved: ReturnType<ClaimVault["list"]> = [];
    try {
      saved = this.d.vault.list(scope);
    } catch {
      /* unreadable vault: nothing to protect, and commits will refuse */
    }
    for (const c of saved) this.d.guard.protect(scopeKey(scope), { ...c.reveal, seed });
  }

  // ---------------------------------------------------------------- commit

  /**
   * Re-execute the attempt, check that the contracts would accept its reveal, and store it. Sends no run data.
   * `seed` must come from the chain (TournamentView.player.seed).
   */
  prepareCommit(a: {
    t: Tournament;
    player: Address;
    seed: number;
    circuit: Circuit;
    attempt: { seed: number; log: ArrayLike<number> };
    storage: StorageRisk;
  }): PreparedCommit {
    if (a.storage.level === "blocked") throw new FlowError("storageBlocked", a.storage.reason);
    if (!a.t.seeded) throw new FlowError("notOpen");
    if (a.attempt.seed !== a.seed) throw new FlowError("wrongSeed");
    let run: Run;
    try {
      run = buildRun(a.circuit, a.t.maxTicks, a.seed, a.attempt.log);
    } catch (e) {
      throw new FlowError("badRun", (e as Error).message);
    }
    assertRevealable(run, a.t.maxTicks);
    if (run.score === 0) throw new FlowError("scoreZero");
    const scope = this.scope(a.t.tid, a.player);
    let reveal: RevealArgs;
    let hash: Hex;
    let backup: string;
    try {
      // The same run committed again keeps its salt, so retries do not pile up entries.
      const same = this.d.vault.list(scope).find((c) => sameRun(c.reveal, run));
      reveal = same?.reveal ?? { ...run, salt: newSalt() };
      this.d.guard.protect(scopeKey(scope), { ...reveal, seed: a.seed });
      hash = this.d.vault.save(scope, reveal, this.now());
      backup = makeBackup(this.d.vault, scope);
    } catch (e) {
      throw new FlowError("vault", (e as Error).message);
    }
    return { scope, hash, reveal, backup, backupFirst: a.storage.level !== "durable" };
  }

  /** Sends commit(tid, hash). `backupConfirmed`: the player saved the backup of this prepared commit. */
  async sendCommit(p: PreparedCommit, w: Sender, opts: { backupConfirmed: boolean; onTx?: (h: Hex) => void }): Promise<TxResult> {
    this.sameAccount(p.scope, w);
    if (p.backupFirst && !opts.backupConfirmed) throw new FlowError("backupNeeded");
    // The vault must still hold it (another tab, or cleared storage).
    if (!this.d.vault.find(p.scope, p.hash) || hashRun(p.scope, p.reveal) !== p.hash) throw new FlowError("vault", "the run is no longer stored");
    const v = await this.d.reader.view(p.scope.tid, p.scope.player);
    const me = v.player!;
    if (!me.entered) throw new FlowError("notEntered");
    if (!canCommit(v.t, v.timestamp, me.entered)) throw new FlowError(v.t.seeded ? "closed" : "notOpen");
    if (me.commitment.hash === p.hash) return { kind: "confirmed" };
    const before = me.commitment.seq;
    const value = commitValue(v.t, me.commitment);
    const data = encodeFunctionData({ abi: hubAbi, functionName: "commit", args: [p.scope.tid, p.hash] });
    await this.simulate(w.account, data, value);
    return this.sendAndConfirm(w, { data, value }, opts.onTx, async () => {
      const c = await this.d.reader.commitment(p.scope.tid, p.scope.player);
      if (c.hash === p.hash) return { kind: "confirmed" };
      if (c.seq > before) return { kind: "overwritten", hash: c.hash };
      return null;
    });
  }

  // ---------------------------------------------------------------- reveal

  /** The stored run that matches the on-chain commitment, or null (then the player needs a backup). Local only. */
  findRun(scope: ClaimScope, onchainHash: Hex): RevealArgs | null {
    if (onchainHash === ZERO_HASH) return null;
    try {
      return this.d.vault.find(scope, onchainHash) ?? null;
    } catch {
      return null;
    }
  }

  /** Dry-runs and sends `reveal`. Refuses, before building any request, until a block past `end` has been read. */
  async sendReveal(scope: ClaimScope, w: Sender, onTx?: (h: Hex) => void): Promise<TxResult> {
    const t: Tournament = { ...(await this.d.reader.read<Omit<Tournament, "tid">>("tournament", scope.tid)), tid: scope.tid };
    const c = await this.d.reader.commitment(scope.tid, scope.player);
    const block = await this.rpc(() => this.d.reader.rpc.latestBlock());
    if (block.timestamp <= t.end) throw new FlowError("tooEarly");
    if (c.hash === ZERO_HASH) throw new FlowError("noCommitment");
    if (c.revealed) throw new FlowError("alreadyRevealed");
    if (block.timestamp > revealDeadline(t)) throw new FlowError("revealWindowOver");
    if (!canReveal(t, block.timestamp, c)) throw new FlowError("tooEarly");
    const r = this.findRun(scope, c.hash);
    if (!r) throw new FlowError("runNotHere");
    this.d.guard.releaseIfEnded(scopeKey(scope), t.end, block.timestamp);
    const data = encodeFunctionData({ abi: hubAbi, functionName: "reveal", args: [scope.tid, scope.player, r] });
    await this.simulate(w.account, data, 0n);
    return this.sendAndConfirm(w, { data, value: 0n }, onTx, async () =>
      (await this.d.reader.commitment(scope.tid, scope.player)).revealed ? { kind: "confirmed" } : null,
    );
  }

  // ---------------------------------------------------------------- simple calls

  open(tid: bigint, w: Sender, onTx?: (h: Hex) => void) {
    return this.simple(w, encodeFunctionData({ abi: hubAbi, functionName: "open", args: [tid] }), onTx, async () =>
      (await this.d.reader.read<{ seeded: boolean }>("tournament", tid)).seeded,
    );
  }
  enter(tid: bigint, w: Sender, onTx?: (h: Hex) => void) {
    return this.simple(w, encodeFunctionData({ abi: hubAbi, functionName: "enter", args: [tid] }), onTx, () =>
      this.d.reader.read<boolean>("entered", tid, w.account),
    );
  }
  reclaimBond(tid: bigint, player: Address, w: Sender, onTx?: (h: Hex) => void) {
    return this.simple(w, encodeFunctionData({ abi: hubAbi, functionName: "reclaimBond", args: [tid, player] }), onTx, async () =>
      (await this.d.reader.commitment(tid, player)).bond === 0n,
    );
  }
  withdraw(w: Sender, onTx?: (h: Hex) => void) {
    return this.simple(w, encodeFunctionData({ abi: hubAbi, functionName: "withdraw" }), onTx, async () =>
      (await this.d.reader.read<bigint>("credit", w.account)) === 0n,
    );
  }
  finalize(tid: bigint, w: Sender, onTx?: (h: Hex) => void) {
    return this.simple(w, encodeFunctionData({ abi: hubAbi, functionName: "finalize", args: [tid] }), onTx, async () =>
      (await this.d.reader.read<{ finalized: boolean }>("tournament", tid)).finalized,
    );
  }
  /** Retries unpaid legs. A failed batch does not revert, so success means every leg is paid. */
  settle(tid: bigint, w: Sender, onTx?: (h: Hex) => void) {
    return this.simple(w, encodeFunctionData({ abi: hubAbi, functionName: "settle", args: [tid] }), onTx, async () =>
      (await this.d.reader.read<readonly { paid: boolean }[]>("legsOf", tid)).every((l) => l.paid),
    );
  }

  private async simple(w: Sender, data: Hex, onTx: ((h: Hex) => void) | undefined, done: () => Promise<boolean>): Promise<TxResult> {
    await this.simulate(w.account, data, 0n);
    return this.sendAndConfirm(w, { data, value: 0n }, onTx, async () => ((await done()) ? { kind: "confirmed" } : null));
  }

  // ---------------------------------------------------------------- shared

  private sameAccount(scope: ClaimScope, w: Sender) {
    if (scope.player.toLowerCase() !== w.account.toLowerCase()) throw new FlowError("wrongAccount");
  }

  private async rpc<T>(f: () => Promise<T>): Promise<T> {
    try {
      return await f();
    } catch (e) {
      throw e instanceof RpcError ? new FlowError("rpc", e.message) : e;
    }
  }

  /** Dry run, so the player sees the contract's reason instead of a failed transaction. */
  private async simulate(from: Address, data: Hex, value: bigint) {
    try {
      await this.d.reader.rpc.request("eth_call", [{ from, to: this.hub, data, value: `0x${value.toString(16)}` }, "latest"]);
    } catch (e) {
      if (!(e instanceof RpcError)) throw e;
      const name = revertName(e);
      throw new FlowError(REVERT_CODE[name ?? ""] ?? "reverted", e.message, name);
    }
  }

  /**
   * Sends, then polls `check` (contract state) while the wallet prompt is open and until the timeout. `check` decides;
   * the receipt and nonce only explain a failure.
   */
  private async sendAndConfirm(
    w: Sender,
    tx: { data: Hex; value: bigint },
    onTx: ((h: Hex) => void) | undefined,
    check: () => Promise<TxResult | null>,
  ): Promise<TxResult> {
    const s: { hash?: Hex; err?: WalletError } = {};
    void w.send({ from: w.account, to: this.hub, ...tx }).then(
      (h) => {
        s.hash = h;
        onTx?.(h);
      },
      (e: unknown) => {
        s.err = toWalletError(e);
      },
    );
    let deadline = this.now() + this.timeoutMs;
    let sawHash = false;
    let dropped = 0;
    for (;;) {
      await this.sleep(this.pollMs);
      const failed = s.err; // read before the check, so a late landing still wins
      if (s.hash && !sawHash) {
        sawHash = true; // the clock starts when the transaction exists, not while the prompt is open
        deadline = this.now() + this.timeoutMs;
      }
      let r: TxResult | null = null;
      try {
        r = await check();
        if (!r && s.hash) r = await this.whyNot(s.hash, w.account, check);
      } catch {
        /* node trouble: keep polling */
      }
      // Nodes behind the load balancer can disagree for a moment: call it dropped only when seen repeatedly.
      if (r?.kind === "dropped" && ++dropped < 3) r = null;
      if (r) return r.kind === "confirmed" || r.kind === "overwritten" ? { ...r, tx: r.tx ?? s.hash } : r;
      if (failed) return { kind: "walletError", code: failed.code, message: failed.message };
      if (this.now() >= deadline) return { kind: "unknown", tx: s.hash };
    }
  }

  /** Reverted (receipt), or dropped (nonce used by another transaction and the state did not change). */
  private async whyNot(hash: Hex, from: Address, check: () => Promise<TxResult | null>): Promise<TxResult | null> {
    const rpc = this.d.reader.rpc;
    const rc = await rpc.request<{ status: Hex } | null>("eth_getTransactionReceipt", [hash]);
    if (rc) return BigInt(rc.status) === 0n ? { kind: "reverted", tx: hash } : check(); // mined: state may lag a moment
    const t = await rpc.request<{ nonce: Hex; blockNumber: Hex | null } | null>("eth_getTransactionByHash", [hash]);
    if (!t || t.blockNumber) return null;
    const next = BigInt(await rpc.request<Hex>("eth_getTransactionCount", [from, "latest"]));
    if (next <= BigInt(t.nonce)) return null;
    // The nonce is spent: it was replaced. A speed-up has the same effect, so look at the state once more.
    return (await check()) ?? { kind: "dropped", tx: hash };
  }
}

const REVERT_CODE: Record<string, FlowErrorCode> = {
  NotEntered: "notEntered",
  NotOpen: "notOpen",
  Closed: "closed",
  TooEarly: "tooEarly",
  AlreadyRevealed: "alreadyRevealed",
  BadReveal: "runChanged",
};

/** What TournamentHub.reveal requires (besides the hash). A run that fails this could never be revealed. */
export function assertRevealable(r: Run, maxTicks: number) {
  const bad = (m: string) => new FlowError("badRun", m);
  if (r.nTicks < 1 || r.nTicks > maxTicks) throw bad("length");
  const bytes = (r.inputsPacked.length - 2) / 2;
  if (bytes !== Math.ceil(r.nTicks / 2)) throw bad("replay size");
  if (r.nTicks % 2 === 1 && r.inputsPacked[r.inputsPacked.length - 2] !== "0") throw bad("padding");
  if (r.checkpoints.length !== Math.ceil((r.nTicks + 1) / CHUNK_TICKS)) throw bad("checkpoints");
  if (r.score < 0 || r.score > 0xffff) throw bad("score");
}

const sameRun = (a: Run, b: Run) =>
  a.score === b.score && a.nTicks === b.nTicks && a.inputsPacked === b.inputsPacked && a.checkpoints.join() === b.checkpoints.join();

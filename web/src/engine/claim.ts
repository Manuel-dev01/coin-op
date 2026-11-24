/**
 * Commit-reveal claims (contracts/src/TournamentHub.sol, docs/CONTRACTS.md §5.4). No DOM, no React, no network.
 *
 * Everything is computed locally: sending a run or its salt to a server or RPC before the tournament's end discloses
 * it. contracts/test/unit/WebClaim.t.sol checks that these values equal what the contracts compute.
 */
import { packBits, type Circuit } from "@coin-op/sim";
import { bytesToHex, encodeAbiParameters, keccak256, type Address, type Hex } from "viem";
import { Machine } from "./machine";
import { packInputLog } from "./replay";

export const CHUNK_TICKS = 30;

export type Run = { score: number; nTicks: number; inputsPacked: Hex; checkpoints: Hex[] };
export type RevealArgs = Run & { salt: Hex };
export type ClaimScope = { chainId: number; hub: Address; tid: bigint; player: Address };

/** Re-execute a finished round into the claim the contracts expect. Throws if the round is not finished. */
export function buildRun(circuit: Circuit, maxTicks: number, seed: number, log: ArrayLike<number>): Run {
  const m = new Machine(circuit, maxTicks, seed);
  const checkpoints: Hex[] = [];
  const mark = () => checkpoints.push(keccak256(packBits(m.state)));
  for (let i = 0; i < log.length && !m.finished; i++) {
    m.tick(log[i]!);
    if (m.ticks % CHUNK_TICKS === 0) mark();
  }
  if (!m.finished) throw new Error("round not finished");
  if (m.ticks % CHUNK_TICKS !== 0) mark();
  return { score: m.score, nTicks: m.log.length, inputsPacked: bytesToHex(packInputLog(m.log)), checkpoints };
}

/** TournamentHub.hashRun */
export function hashRun(s: ClaimScope, r: RevealArgs): Hex {
  return keccak256(
    encodeAbiParameters(
      [
        { type: "uint256" }, { type: "address" }, { type: "uint256" }, { type: "address" }, { type: "uint16" },
        { type: "uint32" }, { type: "bytes" }, { type: "bytes32[]" }, { type: "bytes32" },
      ],
      [BigInt(s.chainId), s.hub, s.tid, s.player, r.score, r.nTicks, r.inputsPacked, r.checkpoints, r.salt],
    ),
  );
}

export function newSalt(): Hex {
  return bytesToHex(globalThis.crypto.getRandomValues(new Uint8Array(32)));
}

// ------------------------------------------------------------------ vault

export type KV = Pick<Storage, "getItem" | "setItem">;
export type SavedClaim = { hash: Hex; reveal: RevealArgs; savedAt: number };

const key = (s: ClaimScope) => `coinop.claim.v1:${s.chainId}:${s.hub}:${s.tid}:${s.player}`.toLowerCase();

/** Thrown when the salt could not be stored. The caller must NOT send the commit, or the claim could be lost. */
export class VaultError extends Error {}

/**
 * Keeps every run committed for a tournament, keyed by its hash. Nothing is dropped when a player commits again: a
 * replacement transaction may fail, and then the older run is the one to reveal.
 */
export class ClaimVault {
  constructor(private readonly kv: KV) {}

  /** Call BEFORE sending the commit. Verifies the write by reading it back. Returns the hash to commit. */
  save(scope: ClaimScope, reveal: RevealArgs, now = Date.now()): Hex {
    const hash = hashRun(scope, reveal);
    const list = this.list(scope).filter((c) => c.hash !== hash);
    try {
      this.kv.setItem(key(scope), JSON.stringify([...list, { hash, reveal, savedAt: now } satisfies SavedClaim]));
    } catch (e) {
      throw new VaultError(`could not store the claim: ${(e as Error).message}`);
    }
    if (!this.find(scope, hash)) throw new VaultError("the claim was not stored");
    return hash;
  }

  /** The run matching the hash that is on-chain (TournamentHub.commitmentOf), or undefined. */
  find(scope: ClaimScope, hash: Hex): RevealArgs | undefined {
    const c = this.list(scope).find((x) => x.hash === hash);
    return c && hashRun(scope, c.reveal) === hash ? c.reveal : undefined;
  }

  list(scope: ClaimScope): SavedClaim[] {
    const raw = this.kv.getItem(key(scope));
    if (!raw) return [];
    let v: unknown;
    try {
      v = JSON.parse(raw);
    } catch {
      v = undefined;
    }
    // Never overwrite data we cannot read: it may hold the only copy of a salt.
    if (!Array.isArray(v)) throw new VaultError("stored claims are unreadable");
    return v as SavedClaim[];
  }

  /** Text the player can keep as a backup. It reveals the run: not to be shared before the tournament's end. */
  exportBackup(scope: ClaimScope): string {
    return JSON.stringify(this.list(scope));
  }

  /** Restore a backup. Entries whose hash does not match their contents in this scope are rejected. */
  importBackup(scope: ClaimScope, text: string): number {
    const entries = JSON.parse(text) as SavedClaim[];
    for (const c of entries) {
      if (hashRun(scope, c.reveal) !== c.hash) throw new VaultError("backup is damaged, or for another tournament or wallet");
    }
    for (const c of entries) this.save(scope, c.reveal, c.savedAt);
    return entries.length;
  }
}

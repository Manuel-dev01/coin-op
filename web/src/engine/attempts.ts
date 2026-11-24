/**
 * Tournament attempts, kept only in this browser. The player replays the same seed as often as they like and picks
 * which attempt to commit. A finished attempt is stored as (seed, packed log); its score is always recomputed by
 * re-execution (buildRun) before it is committed, never taken from here.
 */
import { bytesToHex, hexToBytes } from "@coin-op/sim";
import type { ClaimScope, KV } from "./claim";
import { packInputLog, unpackInputLog } from "./replay";

export type Attempt = {
  id: string;
  seed: number;
  score: number;
  nTicks: number;
  packed: `0x${string}`;
  over: boolean;
  playedAt: number;
};

const MAX_KEPT = 30;
const key = (s: ClaimScope) => `coinop.attempts.v1:${s.chainId}:${s.hub}:${s.tid}:${s.player}`.toLowerCase();

export class AttemptStore {
  private mem = new Map<string, Attempt[]>();
  constructor(private readonly kv: KV | null) {}

  list(scope: ClaimScope): Attempt[] {
    const k = key(scope);
    let stored: Attempt[] = [];
    try {
      const v: unknown = JSON.parse(this.kv?.getItem(k) ?? "[]");
      if (Array.isArray(v)) stored = v.filter(isAttempt);
    } catch {
      /* unreadable or blocked: memory only */
    }
    const ids = new Set(stored.map((a) => a.id));
    return [...stored, ...(this.mem.get(k) ?? []).filter((a) => !ids.has(a.id))].sort(
      (a, b) => b.score - a.score || a.playedAt - b.playedAt,
    );
  }

  add(scope: ClaimScope, a: { seed: number; score: number; over: boolean; log: ArrayLike<number> }, now = Date.now()): Attempt {
    const at: Attempt = {
      id: `${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      seed: a.seed,
      score: a.score,
      nTicks: a.log.length,
      packed: bytesToHex(packInputLog(a.log)) as `0x${string}`,
      over: a.over,
      playedAt: now,
    };
    // best MAX_KEPT; the newest is always kept so the player sees it
    const rest = this.list(scope);
    const kept = [at, ...rest.slice(0, MAX_KEPT - 1)];
    const k = key(scope);
    this.mem.set(k, kept);
    try {
      this.kv?.setItem(k, JSON.stringify(kept));
    } catch {
      /* stays in memory for this visit */
    }
    return at;
  }

  log(a: Attempt): number[] {
    return unpackInputLog(hexToBytes(a.packed), a.nTicks);
  }
}

function isAttempt(a: unknown): a is Attempt {
  const x = a as Partial<Attempt> | null;
  return (
    !!x && typeof x.id === "string" && Number.isInteger(x.seed) && Number.isInteger(x.score) && Number.isInteger(x.nTicks) &&
    typeof x.packed === "string" && /^0x([0-9a-f]{2})*$/.test(x.packed) && x.packed.length === 2 + 2 * Math.ceil(x.nTicks! / 2)
  );
}

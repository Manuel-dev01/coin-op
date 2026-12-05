/**
 * No-leak rules for tournament runs (docs/CONTRACTS.md §5.4): until a tournament's `end` has passed ON CHAIN, its
 * replay and salt must not leave this browser except in a backup file the player saves. Two independent layers:
 *
 *  1. LeakGuard: every outgoing RPC body and wallet request is checked against the registered secrets and refused if
 *     it contains one. This is a safety net; the flows are written so it never fires.
 *  2. Share policy: share links, replay links and raw logs are offered only when the rules below allow it.
 */
import { hexToBytes } from "@coin-op/sim";
import { replayToFragment, unpackInputLog } from "./replay";

type Hex = `0x${string}`;
type KV = Pick<Storage, "getItem" | "setItem">;
export type Secret = { inputsPacked: Hex; nTicks: number; salt?: Hex; seed?: number };

export class LeakError extends Error {}

const bare = (h: string) => h.replace(/^0x/i, "").toLowerCase();
/**
 * Only match runs that cannot occur in ordinary ABI data. A run with no presses is all zeros, and a run with one or two
 * presses near its start or end is a long zero run next to a small number: both appear in calldata padding (an
 * argument of 1 or 32 next to a zero word) and would block every read (audit webflow-2). Such a run still cannot be
 * claimed by anyone else: the commitment also binds the salt, which is always protected.
 */
const distinctive = (hex: string) => {
  const core = hex.replace(/^0+|0+$/g, "");
  return hex.length >= 16 && core.length >= 8 && core.replace(/0/g, "").length >= 4 && !/^(.)\1*$/.test(core);
};

export class LeakGuard {
  private scopes = new Map<string, { hex: Set<string>; text: Set<string> }>();

  protect(scope: string, s: Secret) {
    const set = this.scopes.get(scope) ?? { hex: new Set<string>(), text: new Set<string>() };
    const packed = bare(s.inputsPacked);
    if (distinctive(packed)) {
      set.hex.add(packed);
      // what a share link would carry
      if (s.seed !== undefined)
        set.text.add(replayToFragment({ seed: s.seed, log: unpackInputLog(hexToBytes(s.inputsPacked), s.nTicks) }));
    }
    if (s.salt) set.hex.add(bare(s.salt));
    this.scopes.set(scope, set);
  }

  /** Call only with a block timestamp read from the chain. Returns true if the scope is no longer secret. */
  releaseIfEnded(scope: string, end: bigint, chainTimestamp: bigint): boolean {
    if (chainTimestamp <= end) return false;
    this.scopes.delete(scope);
    return true;
  }

  protects(scope: string) {
    return this.scopes.has(scope);
  }

  check(body: string) {
    if (this.scopes.size === 0) return;
    const low = body.toLowerCase();
    for (const set of this.scopes.values()) {
      for (const n of set.hex) if (low.includes(n)) throw new LeakError(LEAK);
      for (const n of set.text) if (body.includes(n)) throw new LeakError(LEAK);
    }
  }
}
const LEAK = "blocked: this request contains a tournament run that must stay private until the close";

// ------------------------------------------------------------------ share policy

/** A seed some tournament uses. A "practice" run on it is a usable tournament run, so it is treated as one. */
export type LiveSeed = { cabinet: string; seed: number; key: string; end: string; closed?: boolean };

const BOOK = "coinop.seeds.v1";
const idOf = (s: LiveSeed) => `${s.key}:${s.cabinet}:${s.seed}`;

/** Remembers tournament seeds across reloads (best effort: without storage it still works within the page). */
export class SeedBook {
  private mem: LiveSeed[] = [];
  constructor(private readonly kv: KV | null) {}

  private all(): LiveSeed[] {
    let stored: LiveSeed[] = [];
    try {
      const v: unknown = JSON.parse(this.kv?.getItem(BOOK) ?? "[]");
      if (Array.isArray(v)) stored = v as LiveSeed[];
    } catch {
      /* unreadable: the memory copy is used */
    }
    const m = new Map<string, LiveSeed>();
    for (const s of [...stored, ...this.mem]) {
      const closed = s.closed || m.get(idOf(s))?.closed;
      m.set(idOf(s), closed ? { ...s, closed } : s);
    }
    return [...m.values()];
  }

  private write(list: LiveSeed[]) {
    this.mem = list;
    try {
      this.kv?.setItem(BOOK, JSON.stringify(list));
    } catch {
      /* the memory copy stays */
    }
  }

  /** `key` names the tournament, e.g. "196:0xhub:7". */
  remember(cabinet: string, seed: number, key: string, end: bigint) {
    const s: LiveSeed = { cabinet, seed, key, end: end.toString() };
    const list = this.all();
    if (!list.some((x) => idOf(x) === idOf(s))) this.write([...list, s]);
  }

  /** Mark seeds whose tournament has ended, given a block timestamp read from the chain. */
  observe(chainTimestamp: bigint) {
    const list = this.all();
    if (list.some((s) => !s.closed && chainTimestamp > BigInt(s.end)))
      this.write(list.map((s) => (chainTimestamp > BigInt(s.end) ? { ...s, closed: true } : s)));
  }

  isLive(cabinet: string, seed: number): boolean {
    return this.all().some((s) => s.cabinet === cabinet && s.seed === seed && !s.closed);
  }
}

export type ShareSubject = { kind: "practice"; cabinet: string; seed: number } | { kind: "tournament"; end: bigint };

/** chainTimestamp: a block timestamp read from the chain, or null if none was read. Never the device clock. */
export function canShare(s: ShareSubject, chainTimestamp: bigint | null, book: SeedBook): boolean {
  if (s.kind === "tournament") return chainTimestamp !== null && chainTimestamp > s.end;
  return !book.isLive(s.cabinet, s.seed);
}

/** The route a wallet deep link may carry. Replay links are reduced to the start page: they contain a run. */
export function deepLinkSafeHash(hash: string): string {
  const path = hash.replace(/^#/, "").split("?", 1)[0]!;
  return /^\/(arcade|tournaments|tournament\/\d+(\/play)?|cabinet\/[\w-]+|me|proof|about)$/.test(path) ? `#${path}` : "#/";
}

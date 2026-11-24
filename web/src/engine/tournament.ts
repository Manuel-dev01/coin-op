/**
 * Tournament and player state, derived only from chain data (docs/CONTRACTS.md §5). Pure functions, no network.
 * Time rules copy TournamentHub.sol exactly, for a block at `now`:
 *   commit / enter / open   now <= end   (open also needs now >= start)
 *   reveal                  end < now <= end + revealWindow
 *   reclaimBond             now > end + revealWindow
 *   challenge               now <= end + revealWindow + 1800, and not finalized
 *   finalize                now > end + revealWindow + 1800
 */
export type Hex = `0x${string}`;
export type Address = `0x${string}`;
export const CHALLENGE_WINDOW = 1800n; // TournamentHub.CHALLENGE_WINDOW
export const ZERO_HASH: Hex = `0x${"0".repeat(64)}`;
export const NATIVE: Address = `0x${"0".repeat(40)}`;

export type Tournament = {
  tid: bigint;
  cabinetId: bigint;
  token: Address;
  sponsor: Address;
  creator: Address;
  platform: Address;
  pool: bigint;
  paidOut: bigint;
  start: bigint;
  end: bigint;
  revealWindow: number;
  bond: bigint;
  perPlayerSeed: boolean;
  seeded: boolean;
  finalized: boolean;
  creatorBps: number;
  platformBps: number;
  maxTicks: number;
  tournamentSeed: Hex;
};
export type Commitment = { hash: Hex; bond: bigint; seq: number; revealed: boolean };
export const CLAIM_STATUS = { None: 0, Pending: 1, Invalid: 2 } as const;
export type Claim = {
  id: bigint;
  tid: bigint;
  player: Address;
  score: number;
  nTicks: number;
  status: number;
  blockNumber: bigint;
  commitSeq: number;
  bond: bigint;
};
export const LEG_KIND = { Prize: 0, Creator: 1, Platform: 2, Refund: 3 } as const;
export type Leg = { to: Address; amount: bigint; kind: number; claimId: bigint; paid: boolean };

type Window = Pick<Tournament, "end" | "revealWindow">;
export const revealDeadline = (t: Window) => t.end + BigInt(t.revealWindow);
export const challengeDeadline = (t: Window) => revealDeadline(t) + CHALLENGE_WINDOW;

// ------------------------------------------------------------------ tournament phase

export type Phase =
  | "upcoming" // now < start
  | "unopened" // start <= now <= end, seed not fixed yet
  | "live" // seed fixed, now <= end
  | "reveal" // end < now <= revealDeadline
  | "challenge" // revealDeadline < now <= challengeDeadline
  | "finalizable" // now > challengeDeadline, not finalized
  | "settling" // finalized, some legs unpaid
  | "settled"; // finalized, every leg paid

export function phaseOf(t: Tournament, now: bigint, legs: readonly Leg[] = []): Phase {
  if (t.finalized) return legs.some((l) => !l.paid) ? "settling" : "settled";
  if (now <= t.end) {
    if (t.seeded) return "live";
    return now < t.start ? "upcoming" : "unopened";
  }
  if (now <= revealDeadline(t)) return "reveal";
  return now <= challengeDeadline(t) ? "challenge" : "finalizable";
}

/** What the current phase counts down to, or null. Deadlines are inclusive: the action still works in that second. */
export function phaseDeadline(t: Tournament, now: bigint): bigint | null {
  if (t.finalized) return null;
  if (now < t.start && !t.seeded) return t.start;
  if (now <= t.end) return t.end;
  if (now <= revealDeadline(t)) return revealDeadline(t);
  return now <= challengeDeadline(t) ? challengeDeadline(t) : null;
}

// ------------------------------------------------------------------ what a call would do in a block at `now`

export const canOpen = (t: Tournament, now: bigint) => !t.seeded && now >= t.start && now <= t.end;
export const canEnter = (t: Tournament, now: bigint, entered: boolean) => !entered && now <= t.end;
export const canCommit = (t: Tournament, now: bigint, entered: boolean) => t.seeded && entered && now <= t.end;
export const canReveal = (t: Tournament, now: bigint, c: Commitment) =>
  c.hash !== ZERO_HASH && !c.revealed && now > t.end && now <= revealDeadline(t);
export const canReclaimBond = (t: Tournament, now: bigint, c: Commitment) => c.bond > 0n && now > revealDeadline(t);
export const canFinalize = (t: Tournament, now: bigint) => !t.finalized && now > challengeDeadline(t);
/** The first commit pays the bond; a replacement pays nothing. */
export const commitValue = (t: Tournament, c: Commitment) => (c.hash === ZERO_HASH ? t.bond : 0n);

// ------------------------------------------------------------------ player state

export type PlayerChain = {
  entered: boolean;
  commitment: Commitment;
  /** TournamentHub.currentClaimOf: 0 before the reveal, and again after a successful challenge. */
  claimId: bigint;
  claim: Claim | null;
};

export type PlayerState =
  | { kind: "notEntered"; canEnter: boolean }
  | { kind: "entered"; waiting: "start" | "open" | "commit" }
  | { kind: "missedCommit" } // entered, never committed, closed
  | { kind: "committed"; hash: Hex; seq: number }
  | { kind: "revealOpen"; hash: Hex; deadline: bigint }
  | { kind: "missedReveal"; bond: bigint } // bond > 0: reclaimable now
  | { kind: "revealed"; claim: Claim; challengeUntil: bigint } // can still be challenged
  | { kind: "awaitingFinalize"; claim: Claim }
  | { kind: "invalidated" }
  | { kind: "won"; claim: Claim; amount: bigint } // prize leg scheduled, not paid yet
  | { kind: "paid"; claim: Claim; amount: bigint }
  | { kind: "notRanked"; claim: Claim };

export function derivePlayer(t: Tournament, p: PlayerChain, legs: readonly Leg[], now: bigint): PlayerState {
  const c = p.commitment;
  if (c.hash === ZERO_HASH) {
    if (!p.entered) return { kind: "notEntered", canEnter: canEnter(t, now, false) };
    if (now > t.end) return { kind: "missedCommit" };
    return { kind: "entered", waiting: t.seeded ? "commit" : now < t.start ? "start" : "open" };
  }
  if (!c.revealed) {
    if (now <= t.end) return { kind: "committed", hash: c.hash, seq: c.seq };
    if (now <= revealDeadline(t)) return { kind: "revealOpen", hash: c.hash, deadline: revealDeadline(t) };
    return { kind: "missedReveal", bond: c.bond };
  }
  // Revealed. The hub clears currentClaimOf only when a challenge proves fraud.
  if (p.claimId === 0n) return { kind: "invalidated" };
  if (!p.claim || p.claim.id !== p.claimId) throw new Error("claim not loaded");
  if (p.claim.status === CLAIM_STATUS.Invalid) return { kind: "invalidated" };
  if (!t.finalized)
    return now <= challengeDeadline(t)
      ? { kind: "revealed", claim: p.claim, challengeUntil: challengeDeadline(t) }
      : { kind: "awaitingFinalize", claim: p.claim };
  const leg = legs.find((l) => l.kind === LEG_KIND.Prize && l.claimId === p.claimId);
  if (!leg) return { kind: "notRanked", claim: p.claim };
  return { kind: leg.paid ? "paid" : "won", claim: p.claim, amount: leg.amount };
}

/** Until the challenge deadline a claim is only a claim: nothing may call it verified, or a win. */
export const claimsAreUnverified = (t: Tournament, now: bigint) => !t.finalized && now <= challengeDeadline(t);

export function prizeFor(t: Tournament, bps: readonly number[], rank: number): bigint {
  const b = bps[rank - 1];
  return b === undefined ? 0n : (t.pool * BigInt(b)) / 10000n;
}

// ------------------------------------------------------------------ chain clock

/** Extrapolates the last block timestamp for countdowns. Decisions that matter re-read the chain. */
export class ChainClock {
  private at = 0;
  private base: bigint | null = null;
  private seen: bigint | null = null;
  constructor(private readonly mono: () => number = () => performance.now()) {}

  observe(timestamp: bigint) {
    if (this.seen === null || timestamp > this.seen) this.seen = timestamp;
    const now = this.now();
    // Keep countdowns monotonic over a few seconds of node lag; correct larger jumps.
    if (now !== null && timestamp <= now && now - timestamp < 30n) return;
    this.base = timestamp;
    this.at = this.mono();
  }
  /** Newest timestamp really read from a block. Use this, never now(), to decide that a tournament has ended. */
  observed(): bigint | null {
    return this.seen;
  }
  now(): bigint | null {
    return this.base === null ? null : this.base + BigInt(Math.max(0, Math.floor((this.mono() - this.at) / 1000)));
  }
}

// State machine: every transition and the exact second it happens, as in TournamentHub.sol.
import { describe, expect, it } from "vitest";
import {
  canCommit, canEnter, canFinalize, canOpen, canReclaimBond, canReveal, ChainClock, challengeDeadline, claimsAreUnverified,
  commitValue, derivePlayer, LEG_KIND, phaseDeadline, phaseOf, prizeFor, revealDeadline, ZERO_HASH,
  type Claim, type Commitment, type Leg, type PlayerChain, type Tournament,
} from "../src/engine/tournament";

const A = "0x2222222222222222222222222222222222222222" as const;
const t = (o: Partial<Tournament> = {}): Tournament => ({
  tid: 7n, cabinetId: 1n, token: A, sponsor: A, creator: A, platform: A, pool: 1000n, paidOut: 0n, start: 100n, end: 200n,
  revealWindow: 600, bond: 5n, perPlayerSeed: false, seeded: true, finalized: false, creatorBps: 1000, platformBps: 500,
  maxTicks: 270, tournamentSeed: ZERO_HASH, ...o,
});
const END = 200n;
const RD = 800n; // end + 600
const CD = 2600n; // RD + 1800
const H = `0x${"ab".repeat(32)}` as const;
const none: Commitment = { hash: ZERO_HASH, bond: 0n, seq: 0, revealed: false };
const com: Commitment = { hash: H, bond: 5n, seq: 3, revealed: false };
const rev: Commitment = { hash: H, bond: 0n, seq: 3, revealed: true };
const claim = (status = 1): Claim => ({ id: 9n, tid: 7n, player: A, score: 12, nTicks: 100, status, blockNumber: 1n, commitSeq: 3, bond: 5n });
const p = (o: Partial<PlayerChain> = {}): PlayerChain => ({ entered: true, commitment: com, claimId: 0n, claim: null, ...o });
const revealed = p({ commitment: rev, claimId: 9n, claim: claim() });
const kind = (x: Tournament, pl: PlayerChain, now: bigint, legs: Leg[] = []) => derivePlayer(x, pl, legs, now).kind;
const prize: Leg = { to: A, amount: 500n, kind: LEG_KIND.Prize, claimId: 9n, paid: true };

describe("deadlines", () => {
  it("match the contract's formulas", () => {
    expect(revealDeadline(t())).toBe(RD);
    expect(challengeDeadline(t())).toBe(CD);
  });
});

describe("phase boundaries", () => {
  it.each([
    [99n, false, "upcoming"], [100n, false, "unopened"], [200n, false, "unopened"], [100n, true, "live"], [END, true, "live"],
    [END + 1n, true, "reveal"], [RD, true, "reveal"], [RD + 1n, true, "challenge"], [CD, true, "challenge"], [CD + 1n, true, "finalizable"],
    [END + 1n, false, "reveal"],
  ] as const)("now=%s seeded=%s -> %s", (now, seeded, want) => {
    expect(phaseOf(t({ seeded }), now)).toBe(want);
  });
  it("finalized: settling while a leg is unpaid, then settled", () => {
    expect(phaseOf(t({ finalized: true }), CD + 5n, [{ ...prize, paid: false }])).toBe("settling");
    expect(phaseOf(t({ finalized: true }), CD + 5n, [prize])).toBe("settled");
  });
  it("counts down to the right moment", () => {
    expect(phaseDeadline(t({ seeded: false }), 99n)).toBe(100n);
    expect(phaseDeadline(t(), END)).toBe(END);
    expect(phaseDeadline(t(), END + 1n)).toBe(RD);
    expect(phaseDeadline(t(), RD)).toBe(RD);
    expect(phaseDeadline(t(), RD + 1n)).toBe(CD);
    expect(phaseDeadline(t(), CD + 1n)).toBeNull();
    expect(phaseDeadline(t({ finalized: true }), RD)).toBeNull();
  });
});

describe("actions: exact seconds", () => {
  it("open: start <= now <= end, once", () => {
    const u = t({ seeded: false });
    expect([99n, 100n, 200n, 201n].map((n) => canOpen(u, n))).toEqual([false, true, true, false]);
    expect(canOpen(t(), 150n)).toBe(false);
  });
  it("enter: now <= end, also before start, once", () => {
    expect([0n, END, END + 1n].map((n) => canEnter(t(), n, false))).toEqual([true, true, false]);
    expect(canEnter(t(), 150n, true)).toBe(false);
  });
  it("commit: seeded, entered, now <= end", () => {
    expect([END, END + 1n].map((n) => canCommit(t(), n, true))).toEqual([true, false]);
    expect(canCommit(t(), END, false)).toBe(false);
    expect(canCommit(t({ seeded: false }), END, true)).toBe(false);
  });
  it("reveal: end < now <= revealDeadline, once", () => {
    expect([END, END + 1n, RD, RD + 1n].map((n) => canReveal(t(), n, com))).toEqual([false, true, true, false]);
    expect(canReveal(t(), RD, rev)).toBe(false);
    expect(canReveal(t(), RD, none)).toBe(false);
  });
  it("reclaimBond: now > revealDeadline and a bond is held", () => {
    expect([RD, RD + 1n].map((n) => canReclaimBond(t(), n, com))).toEqual([false, true]);
    expect(canReclaimBond(t(), RD + 1n, { ...com, bond: 0n })).toBe(false);
  });
  it("finalize: now > challengeDeadline, once", () => {
    expect([CD, CD + 1n].map((n) => canFinalize(t(), n))).toEqual([false, true]);
    expect(canFinalize(t({ finalized: true }), CD + 1n)).toBe(false);
  });
  it("bond is paid by the first commit only", () => {
    expect(commitValue(t(), none)).toBe(5n);
    expect(commitValue(t(), com)).toBe(0n);
  });
});

describe("player state", () => {
  it("not entered", () => {
    const n = p({ entered: false, commitment: none });
    expect(derivePlayer(t(), n, [], END)).toEqual({ kind: "notEntered", canEnter: true });
    expect(derivePlayer(t(), n, [], END + 1n)).toEqual({ kind: "notEntered", canEnter: false });
  });
  it("entered: waiting for start, open, then commit; missed after end", () => {
    const e = p({ commitment: none });
    expect(derivePlayer(t({ seeded: false }), e, [], 99n)).toEqual({ kind: "entered", waiting: "start" });
    expect(derivePlayer(t({ seeded: false }), e, [], 100n)).toEqual({ kind: "entered", waiting: "open" });
    expect(derivePlayer(t(), e, [], END)).toEqual({ kind: "entered", waiting: "commit" });
    expect(kind(t(), e, END + 1n)).toBe("missedCommit");
  });
  it("committed -> reveal open -> missed", () => {
    expect(kind(t(), p(), END)).toBe("committed");
    expect(derivePlayer(t(), p(), [], END + 1n)).toEqual({ kind: "revealOpen", hash: H, deadline: RD });
    expect(kind(t(), p(), RD)).toBe("revealOpen");
    expect(derivePlayer(t(), p(), [], RD + 1n)).toEqual({ kind: "missedReveal", bond: 5n });
    expect(derivePlayer(t(), p({ commitment: { ...com, bond: 0n } }), [], RD + 1n)).toEqual({ kind: "missedReveal", bond: 0n });
    expect(kind(t({ finalized: true }), p(), CD + 1n)).toBe("missedReveal");
  });
  it("revealed stays challengeable through challengeDeadline", () => {
    expect(kind(t(), revealed, END + 1n)).toBe("revealed");
    expect(kind(t(), revealed, CD)).toBe("revealed");
    expect(kind(t(), revealed, CD + 1n)).toBe("awaitingFinalize");
    expect(claimsAreUnverified(t(), CD)).toBe(true);
    expect(claimsAreUnverified(t(), CD + 1n)).toBe(false);
  });
  it("invalidated: the hub cleared currentClaimOf, or the claim says Invalid", () => {
    expect(kind(t(), p({ commitment: rev }), RD)).toBe("invalidated");
    expect(kind(t(), { ...revealed, claim: claim(2) }, RD)).toBe("invalidated");
    expect(kind(t({ finalized: true }), p({ commitment: rev }), CD + 1n)).toBe("invalidated");
  });
  it("won -> paid, or not ranked", () => {
    const f = t({ finalized: true });
    expect(derivePlayer(f, revealed, [{ ...prize, paid: false }], CD + 1n)).toMatchObject({ kind: "won", amount: 500n });
    expect(derivePlayer(f, revealed, [prize], CD + 1n)).toMatchObject({ kind: "paid", amount: 500n });
    expect(kind(f, revealed, CD + 1n, [{ ...prize, claimId: 8n }])).toBe("notRanked");
    expect(kind(f, revealed, CD + 1n, [{ ...prize, kind: LEG_KIND.Creator }])).toBe("notRanked");
  });
  it("never guesses when the claim was not loaded", () => {
    expect(() => derivePlayer(t(), { ...revealed, claim: null }, [], RD)).toThrow(/not loaded/);
  });
});

describe("prizes and clock", () => {
  it("prize rounds down, unknown rank is 0", () => {
    expect(prizeFor(t({ pool: 999n }), [5000, 2500], 1)).toBe(499n);
    expect(prizeFor(t(), [5000], 2)).toBe(0n);
  });
  it("clock: observed() never runs ahead of the chain, now() is monotonic over node lag", () => {
    let ms = 0;
    const c = new ChainClock(() => ms);
    expect(c.now()).toBeNull();
    expect(c.observed()).toBeNull();
    c.observe(100n);
    ms = 5500;
    expect(c.now()).toBe(105n);
    expect(c.observed()).toBe(100n);
    c.observe(103n); // a real block, behind the extrapolation
    expect(c.now()).toBe(105n);
    expect(c.observed()).toBe(103n);
    c.observe(101n); // lagging node
    expect(c.observed()).toBe(103n);
    c.observe(200n);
    expect(c.now()).toBe(200n);
  });
});

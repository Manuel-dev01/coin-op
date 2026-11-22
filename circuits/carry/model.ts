/**
 * CARRY behavioural model, written from the rules in docs/CABINETS.md (not from the Verilog netlist).
 * One call to `step` is one tick: outputs come from the state before the tick (CAB-1 Moore timing, docs/CAB1.md).
 *
 * The state uses the same fields as the registers in circuits/carry/carry.v, so the parity harness can compare
 * them every tick: q (pulse position), l (LFSR), s (score), k (lives lost), pa (A last tick), d (divider), f (sfx).
 */

export type CabInputs = { left: boolean; right: boolean; a: boolean; b: boolean; reset: boolean; seed: number };
export type CabOutputs = { frame: bigint; score: number; lives: number; over: boolean; sfx: number };

export type CarryState = {
  pos: number; // 0..15, ring position of the pulse; 0 is the carry-out gate
  lfsr: number; // 9 bits
  score: number; // 0..255
  lost: number; // 0..3 lives lost
  prevA: boolean;
  div: number; // 0..3
  sfx: number; // 0 none, 1 hit, 2 miss with lives left
};

export const CARRY_START_POS = 12;
export const CARRY_LIVES = 3;

/** The pre-RESET state: every register 0 (on-chain state starts as the caller passes it, normally zeros). */
export function carryZero(): CarryState {
  return { pos: 0, lfsr: 0, score: 0, lost: 0, prevA: false, div: 0, sfx: 0 };
}

/** x^9 + x^5 + 1, Fibonacci form shifting right: the new bit 8 is bit0 XOR bit5. Period 511 on nonzero states. */
export function carryLfsrStep(l: number): number {
  const fb = (l ^ (l >> 5)) & 1;
  return (l >> 1) | (fb << 8);
}

/** Where the pulse is re-injected after a hit: LFSR bits {8,6,3,1} as a 4-bit number (bit 8 is the MSB). */
export function carryReinject(l: number): number {
  const bit = (i: number) => (l >> i) & 1;
  return (bit(8) << 3) | (bit(6) << 2) | (bit(3) << 1) | bit(1);
}

/** Ticks per pulse step: 4 at score 0, then 3, 2, and 1 from score 3 on. */
export function carryPeriod(score: number): number {
  return 4 - Math.min(score, 3);
}

/** Ring position -> [row, col]: a 6x4 rectangle (rows 2..5, cols 1..6) walked clockwise from (2,1). */
export function carryRingCell(p: number): [number, number] {
  if (p <= 5) return [2, 1 + p];
  if (p <= 7) return [p - 3, 6];
  if (p <= 13) return [5, 6 - (p - 8)];
  return [18 - p, 1];
}

export function carryView(s: CarryState): CabOutputs {
  let frame = 0n;
  const lit = (p: number) => {
    const [r, c] = carryRingCell(p);
    frame |= 1n << BigInt(r * 8 + c);
  };
  lit(0); // the gate is always lit
  lit(s.pos); // the pulse (merges with the gate when it is on it)
  return { frame, score: s.score, lives: CARRY_LIVES - s.lost, over: s.lost >= CARRY_LIVES, sfx: s.sfx };
}

export function carryNext(s: CarryState, i: CabInputs): CarryState {
  if (i.reset) {
    return { pos: CARRY_START_POS, lfsr: (i.seed & 0x1ff) ^ 0x100, score: 0, lost: 0, prevA: i.a, div: 3, sfx: 0 };
  }
  const over = s.lost >= CARRY_LIVES;
  if (over) return { ...s, prevA: true }; // frozen (prevA is already true: the losing tick was a press)
  const press = i.a && !s.prevA;
  const hit = press && s.pos === 0;
  const miss = press && s.pos !== 0;
  const moves = s.div === 0;
  const next: CarryState = {
    pos: hit ? carryReinject(s.lfsr) : (s.pos + (moves ? 1 : 0)) & 15,
    lfsr: hit ? carryLfsrStep(s.lfsr) : s.lfsr,
    score: (s.score + (hit ? 1 : 0)) & 0xff,
    lost: s.lost + (miss ? 1 : 0),
    prevA: i.a,
    div: moves ? carryPeriod(s.score) - 1 : s.div - 1,
    sfx: hit ? 1 : miss && s.lost < CARRY_LIVES - 1 ? 2 : 0,
  };
  return next;
}

/** One tick: (outputs of this tick, state after it). */
export function carryStep(s: CarryState, i: CabInputs): { out: CabOutputs; next: CarryState } {
  return { out: carryView(s), next: carryNext(s, i) };
}

/** The register encoding used by circuits/carry/carry.v. */
export function carryRegs(s: CarryState): Record<string, bigint> {
  return {
    q: BigInt(s.pos),
    l: BigInt(s.lfsr),
    s: BigInt(s.score),
    k: BigInt(s.lost),
    pa: s.prevA ? 1n : 0n,
    d: BigInt(s.div),
    f: BigInt(s.sfx),
  };
}

export function carryFromRegs(r: Record<string, bigint>): CarryState {
  return {
    pos: Number(r.q ?? 0n),
    lfsr: Number(r.l ?? 0n),
    score: Number(r.s ?? 0n),
    lost: Number(r.k ?? 0n),
    prevA: (r.pa ?? 0n) !== 0n,
    div: Number(r.d ?? 0n),
    sfx: Number(r.f ?? 0n),
  };
}

/**
 * CARRY behavioural model, written from the rules in docs/CABINETS.md (not from the gate structure).
 * One call to `carryStep` is one tick; outputs come from the state before the tick (Moore, docs/CAB1.md).
 */
export type CabInputs = { left: boolean; right: boolean; a: boolean; b: boolean; reset: boolean; seed: number };
export type CabOutputs = { frame: bigint; score: number; lives: number; over: boolean; sfx: number };

export type CarryState = {
  pos: number; // 0..15, ring position of the pulse; 0 is the gate
  lfsr: number; // 9 bits
  score: number; // 0..63
  lost: number; // 0..3
  over: boolean;
  released: boolean; // A was up on the previous tick
  beat: number; // 0..3, free-running beat counter
  sfx: number; // 0 none, 1 hit, 2 miss (3 only in the all-zero power-on state)
};

export const CARRY_START_POS = 15;
export const CARRY_LIVES = 3;

/** The pre-RESET state: every register 0. SFX is stored inverted, so this state shows SFX 3 (tick 0 only). */
export function carryZero(): CarryState {
  return { pos: 0, lfsr: 0, score: 0, lost: 0, over: false, released: false, beat: 0, sfx: 3 };
}

/** x^9 + x^5 + 1, shifting right: the new bit 8 is bit 0 XOR bit 5. */
export function carryLfsrStep(l: number): number {
  return (l >> 1) | (((l ^ (l >> 5)) & 1) << 8);
}

/** Does the pulse move this tick? Every 4th tick at score 0..1, every 2nd at 2..7, every tick from 8 on. */
export function carryMoves(score: number, beat: number): boolean {
  if (score >= 8) return true;
  if (score >= 2) return beat % 2 === 1;
  return beat === 3;
}

/** Where a hit throws the pulse: LFSR bits 8 and 4 choose 0, 4, 8 or 12, plus the move it was due. */
export function carryJump(lfsr: number, moves: boolean): number {
  return ((lfsr >> 8) & 1) * 8 + ((lfsr >> 4) & 1) * 4 + (moves ? 1 : 0);
}

/** Ring position -> [row, col]: a 6x4 rectangle (rows 2..5, cols 1..6) walked clockwise from (2,1). */
export function carryRingCell(p: number): [number, number] {
  if (p <= 5) return [2, 1 + p];
  if (p <= 7) return [p - 3, 6];
  if (p <= 13) return [5, 6 - (p - 8)];
  return [18 - p, 1];
}

const px = (r: number, c: number) => 1n << BigInt(r * 8 + c);

export function carryView(s: CarryState): CabOutputs {
  let frame = px(1, 0) | px(1, 1) | px(2, 0); // gate marker
  for (let p = 0; p < 16; p++) if (p !== s.pos) frame |= px(...carryRingCell(p)); // reverse video: the pulse is dark
  return { frame, score: s.score, lives: CARRY_LIVES - s.lost, over: s.over, sfx: s.sfx };
}

export function carryNext(s: CarryState, i: CabInputs): CarryState {
  if (i.reset) return { pos: CARRY_START_POS, lfsr: i.seed & 0x1ff, score: 0, lost: 0, over: false, released: true, beat: 3, sfx: 0 };
  // No lives left: the first such tick (OVER still 0) shuts the chip down, later ones change nothing.
  if (s.lost === CARRY_LIVES) return { ...s, lfsr: 0, over: true, released: true, beat: 3, sfx: 0 };
  const press = i.a && s.released;
  const hit = press && s.pos === 0;
  const miss = press && s.pos !== 0;
  const moves = carryMoves(s.score, s.beat);
  return {
    pos: hit ? carryJump(s.lfsr, moves) : (s.pos + (moves ? 1 : 0)) % 16,
    lfsr: carryLfsrStep(s.lfsr),
    score: (s.score + (hit ? 1 : 0)) % 64,
    lost: s.lost + (miss ? 1 : 0),
    over: false,
    released: !i.a,
    beat: (s.beat + 1) % 4,
    sfx: hit ? 1 : miss ? 2 : 0,
  };
}

export function carryStep(s: CarryState, i: CabInputs): { out: CabOutputs; next: CarryState } {
  return { out: carryView(s), next: carryNext(s, i) };
}

/** The register encoding of circuits/carry/carry.v, for state parity. */
export function carryRegs(s: CarryState): Record<string, bigint> {
  return {
    q: BigInt(s.pos),
    l: BigInt(s.lfsr),
    s: BigInt(s.score),
    k: BigInt(s.lost),
    o: s.over ? 1n : 0n,
    npa: s.released ? 1n : 0n,
    d: BigInt(s.beat),
    f: BigInt(3 - s.sfx),
  };
}

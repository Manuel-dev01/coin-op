/**
 * BIT RAIN behavioural model, written from the rules in docs/CABINETS.md (not from the Verilog netlist).
 * One call to `step` is one tick: outputs come from the state before the tick (CAB-1 Moore timing, docs/CAB1.md).
 *
 * Each field row remembers the spawn record that produced it. `bitrainRegs` encodes the state as the registers
 * of circuits/bitrain/bitrain.v (H, Lo, P, l, s, k, d, f) so the parity harness can compare them every tick.
 */

export type CabInputs = { left: boolean; right: boolean; a: boolean; b: boolean; reset: boolean; seed: number };
export type CabOutputs = { frame: bigint; score: number; lives: number; over: boolean; sfx: number };

/** A spawn record. `present` false is an empty row; `glitch` and `half` are still stored (they are LFSR bits). */
export type Spawn = { present: boolean; glitch: boolean; pair: number; half: number };

export type BitRainState = {
  rows: (Spawn | null)[]; // index 0..5 = frame rows 1..6; null = cleared by RESET (or the all-zero state)
  player: number; // lane 0..7
  lfsr: number; // 16 bits
  score: number; // 0..255
  lost: number; // 0..3
  div: number; // 0..3
  sfx: number; // 0 none, 1 caught a bit, 2 hit by a glitch with lives left
};

export const BITRAIN_STORED_ROWS = 6;
export const BITRAIN_START_LANE = 3;
export const BITRAIN_LIVES = 3;

export function bitrainZero(): BitRainState {
  return { rows: Array(BITRAIN_STORED_ROWS).fill(null), player: 0, lfsr: 0, score: 0, lost: 0, div: 0, sfx: 0 };
}

/** x^16 + x^14 + x^13 + x^11 + 1 (the same LFSR as circuits/lib/lfsr16.v): new bit 15 = bit0^bit2^bit3^bit5. */
export function bitrainLfsrStep(l: number): number {
  const fb = (l ^ (l >> 2) ^ (l >> 3) ^ (l >> 5)) & 1;
  return (l >> 1) | (fb << 15);
}

/** The row the LFSR will drop next (frame row 0). */
export function bitrainSpawn(l: number): Spawn {
  const bit = (i: number) => (l >> i) & 1;
  return { present: bit(0) === 1, glitch: (bit(3) & bit(6)) === 1, pair: (bit(9) << 1) | bit(12), half: bit(15) };
}

/** Lanes lit by a row: a data bit lights one lane, a glitch lights the two lanes of its pair. */
export function bitrainLanes(r: Spawn | null): number[] {
  if (!r || !r.present) return [];
  return r.glitch ? [2 * r.pair, 2 * r.pair + 1] : [2 * r.pair + r.half];
}

/** Field shift period in ticks: 4 for scores 0..7, 3 for 8..15, 2 for 16..23, 1 from 24 on. */
export function bitrainPeriod(score: number): number {
  return 4 - Math.min(score >> 3, 3);
}

export function bitrainView(s: BitRainState): CabOutputs {
  let frame = 0n;
  const light = (row: number, lane: number) => (frame |= 1n << BigInt(row * 8 + lane));
  for (const lane of bitrainLanes(bitrainSpawn(s.lfsr))) light(0, lane);
  s.rows.forEach((r, i) => bitrainLanes(r).forEach((lane) => light(i + 1, lane)));
  light(7, s.player);
  return { frame, score: s.score, lives: BITRAIN_LIVES - s.lost, over: s.lost >= BITRAIN_LIVES, sfx: s.sfx };
}

export function bitrainNext(s: BitRainState, i: CabInputs): BitRainState {
  if (i.reset) {
    return { ...bitrainZero(), player: BITRAIN_START_LANE, lfsr: (i.seed & 0xffff) ^ 0x8000, div: 3 };
  }
  if (s.lost >= BITRAIN_LIVES) return s; // over: frozen
  const shift = s.div === 0;
  let caught = false;
  let hurt = false;
  let rows = s.rows;
  let lfsr = s.lfsr;
  if (shift) {
    const bottom = s.rows[BITRAIN_STORED_ROWS - 1]!;
    if (bitrainLanes(bottom).includes(s.player)) {
      if (bottom!.glitch) hurt = true;
      else caught = true;
    }
    rows = [bitrainSpawn(s.lfsr), ...s.rows.slice(0, BITRAIN_STORED_ROWS - 1)];
    lfsr = bitrainLfsrStep(s.lfsr);
  }
  let player = s.player;
  if (i.right && !i.left && player < 7) player++;
  else if (i.left && !i.right && player > 0) player--;
  return {
    rows,
    player,
    lfsr,
    score: (s.score + (caught ? 1 : 0)) & 0xff,
    lost: s.lost + (hurt ? 1 : 0),
    div: shift ? bitrainPeriod(s.score) - 1 : s.div - 1,
    sfx: caught ? 1 : hurt && s.lost < BITRAIN_LIVES - 1 ? 2 : 0,
  };
}

export function bitrainStep(s: BitRainState, i: CabInputs): { out: CabOutputs; next: BitRainState } {
  return { out: bitrainView(s), next: bitrainNext(s, i) };
}

/** Row encoding of circuits/bitrain/bitrain.v: H = one-hot pair if present; Lo = 11 glitch, 10 right, 01 left. */
function encodeRow(r: Spawn | null): { h: number; lo: number } {
  if (!r) return { h: 0, lo: 0 };
  return { h: r.present ? 1 << r.pair : 0, lo: r.glitch ? 3 : r.half ? 2 : 1 };
}

export function bitrainRegs(s: BitRainState): Record<string, bigint> {
  let H = 0n;
  let Lo = 0n;
  s.rows.forEach((r, i) => {
    const e = encodeRow(r);
    H |= BigInt(e.h) << BigInt(4 * i);
    Lo |= BigInt(e.lo) << BigInt(2 * i);
  });
  return { H, Lo, P: BigInt(s.player), l: BigInt(s.lfsr), s: BigInt(s.score), k: BigInt(s.lost), d: BigInt(s.div), f: BigInt(s.sfx) };
}

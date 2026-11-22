/**
 * CAB-1 v0 cabinet I/O standard (docs/SPEC.md §4). Pure functions, no DOM.
 *
 * Inputs  (nIn = 21, LSB-first like all TapeOut IO): [0] LEFT [1] RIGHT [2] A [3] B [4] RESET [5..20] SEED
 * Outputs (nOut = 86): [0..63] FRAME 8x8 row-major (row 0 = top) · [64..79] SCORE u16 · [80..81] LIVES ·
 *                      [82] OVER · [83..85] SFX code
 */
export const CAB1 = {
  nIn: 21,
  nOut: 86,
  in: { LEFT: 0, RIGHT: 1, A: 2, B: 3, RESET: 4, SEED: 5 },
  out: { FRAME: 0, SCORE: 64, LIVES: 80, OVER: 82, SFX: 83 },
  frameW: 8,
  frameH: 8,
} as const;

/** The 4 player buttons of one tick as a nibble: bit0 LEFT, bit1 RIGHT, bit2 A, bit3 B (= inputs [0..3]). */
export type Buttons = number;
export const BTN = { LEFT: 1, RIGHT: 2, A: 4, B: 8 } as const;
export type ButtonName = keyof typeof BTN;

export type Cab1Out = {
  frame: Uint8Array; // 64 bits, index = row * 8 + col
  score: number;
  lives: number;
  over: boolean;
  sfx: number;
};

/** Unpacked input bits for one tick. The reset tick carries the seed; gameplay ticks carry only buttons. */
export function encodeInputs(buttons: Buttons, reset: boolean, seed = 0): Uint8Array {
  const bits = new Uint8Array(CAB1.nIn);
  for (let k = 0; k < 4; k++) bits[k] = (buttons >> k) & 1;
  if (reset) {
    bits[CAB1.in.RESET] = 1;
    for (let k = 0; k < 16; k++) bits[CAB1.in.SEED + k] = (seed >> k) & 1;
  }
  return bits;
}

function uint(bits: ArrayLike<number>, from: number, n: number): number {
  let v = 0;
  for (let k = 0; k < n; k++) if (bits[from + k]) v |= 1 << k;
  return v;
}

export function decodeOutputs(bits: ArrayLike<number>): Cab1Out {
  const frame = new Uint8Array(64);
  for (let i = 0; i < 64; i++) frame[i] = bits[CAB1.out.FRAME + i] ? 1 : 0;
  return {
    frame,
    score: uint(bits, CAB1.out.SCORE, 16),
    lives: uint(bits, CAB1.out.LIVES, 2),
    over: !!bits[CAB1.out.OVER],
    sfx: uint(bits, CAB1.out.SFX, 3),
  };
}

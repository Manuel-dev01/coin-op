/** S2 spike circuits: a 4-bit counter and a loadable 16-bit LFSR. */
import { Builder } from "./builder.js";

/** inputs: [0] EN. outputs: q[0..3] (value before this tick's increment). 4 latches. */
export function counter4() {
  const b = new Builder(1);
  const en = b.input(0);
  const q = [b.latch(), b.latch(), b.latch(), b.latch()];
  let carry = en;
  q.forEach((l, i) => {
    l.setD(b.xor(l.q, carry));
    if (i < 3) carry = b.and(l.q, carry);
  });
  b.outputs(q.map((l) => l.q));
  return b.build();
}

/**
 * Fibonacci LFSR, polynomial x^16 + x^14 + x^13 + x^11 + 1 (maximal length).
 * inputs: [0] LOAD, [1..16] SEED. outputs: state[0..15] (before this tick).
 * LOAD=1 → next = SEED; else next = (state >> 1) | (fb << 15), fb = s0 ^ s2 ^ s3 ^ s5.
 */
export function lfsr16() {
  const b = new Builder(17);
  const load = b.input(0);
  const s = Array.from({ length: 16 }, () => b.latch());
  const fb = b.xor(b.xor(s[0]!.q, s[2]!.q), b.xor(s[3]!.q, s[5]!.q));
  for (let i = 0; i < 16; i++) {
    const shifted = i === 15 ? fb : s[i + 1]!.q;
    s[i]!.setD(b.mux(load, b.input(1 + i), shifted));
  }
  b.outputs(s.map((l) => l.q));
  return b.build();
}

/** Software reference for lfsr16 (independent of the netlist), used in tests. */
export function lfsr16Ref(state: number): number {
  const fb = (state ^ (state >> 2) ^ (state >> 3) ^ (state >> 5)) & 1;
  return ((state >>> 1) | (fb << 15)) & 0xffff;
}

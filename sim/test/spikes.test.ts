import { describe, expect, it } from "vitest";
import { buildCircuit, counter4, lfsr16, lfsr16Ref, packBits, step, unpackBits } from "../src/index.js";

const toInt = (b: Uint8Array, n: number) => [...unpackBits(b, n)].reduce((a, v, i) => a | (v << i), 0);

describe("counter4", () => {
  const c = counter4();
  const circ = buildCircuit(c.netlist, c.nIn, c.nOut);
  it("has the expected shape", () => expect([c.nIn, c.nOut, c.nState, circ.info.nState]).toEqual([1, 4, 4, 4]));
  it("counts 0..15 and wraps when EN=1, holds when EN=0", () => {
    let s: Uint8Array = new Uint8Array(1);
    for (let t = 0; t < 40; t++) {
      const en = t % 7 === 3 ? 0 : 1;
      const r = step(circ, s, Uint8Array.of(en));
      const before = toInt(s, 4);
      expect(toInt(r.outputs, 4)).toBe(before);
      expect(toInt(r.newState, 4)).toBe((before + en) & 15);
      s = r.newState;
    }
  });
});

describe("lfsr16", () => {
  const c = lfsr16();
  const circ = buildCircuit(c.netlist, c.nIn, c.nOut);
  it("loads a seed, then follows the software reference for 1000 ticks", () => {
    const seed = 0xace1;
    const loadIn = packBits([1, ...Array.from({ length: 16 }, (_, i) => (seed >> i) & 1)]);
    let s = step(circ, new Uint8Array(2), loadIn).newState;
    let ref = seed;
    expect(toInt(s, 16)).toBe(ref);
    for (let t = 0; t < 1000; t++) {
      const r = step(circ, s, new Uint8Array(3));
      expect(toInt(r.outputs, 16)).toBe(ref);
      ref = lfsr16Ref(ref);
      expect(toInt(r.newState, 16)).toBe(ref);
      s = r.newState;
    }
  });
  it("is maximal length (period 65535)", () => {
    let x = 1, n = 0;
    do { x = lfsr16Ref(x); n++; } while (x !== 1);
    expect(n).toBe(65535);
  });
});

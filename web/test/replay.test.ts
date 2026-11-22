import { describe, expect, it } from "vitest";
import { bytesToHex, packBits } from "@coin-op/sim";
import {
  decodeReplay,
  encodeReplay,
  fromBase64Url,
  packInputLog,
  replayFromFragment,
  replayToFragment,
  toBase64Url,
  unpackInputLog,
} from "../src/engine/replay";
import { circuitFor, normalizeCabinet } from "../src/engine/cabinet";
import { Machine, runReplay } from "../src/engine/machine";
import demoJson from "../src/cabinets/demo-dot.json";

// xorshift32: deterministic "player" input streams
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => ((s ^= s << 13), (s ^= s >>> 17), (s ^= s << 5), s >>> 0);
}

describe("input-log packing", () => {
  it("packs 4 bits per tick, LSB-first, low nibble = even tick", () => {
    expect([...packInputLog([0x1, 0x2, 0xf])]).toEqual([0x21, 0x0f]);
    expect(packInputLog([]).length).toBe(0);
  });

  it("equals TapeOut packBits over the concatenated button bits", () => {
    const r = rng(7);
    const log = Array.from({ length: 271 }, () => r() & 15);
    const bits = log.flatMap((v) => [0, 1, 2, 3].map((k) => (v >> k) & 1));
    expect(bytesToHex(packInputLog(log))).toBe(bytesToHex(packBits(bits)));
  });

  it("270 ticks -> 135 bytes", () => {
    expect(packInputLog(new Array(270).fill(5)).length).toBe(135);
  });

  it("round-trips any length", () => {
    const r = rng(3);
    for (const n of [0, 1, 2, 3, 64, 269, 270]) {
      const log = Array.from({ length: n }, () => r() & 15);
      expect(unpackInputLog(packInputLog(log), n)).toEqual(log);
    }
  });

  it("rejects non-nibbles and short buffers", () => {
    expect(() => packInputLog([16])).toThrow();
    expect(() => packInputLog([-1])).toThrow();
    expect(() => unpackInputLog(new Uint8Array(1), 3)).toThrow();
  });
});

describe("share blob", () => {
  it("round-trips through base64url", () => {
    const r = rng(11);
    for (const n of [0, 1, 5, 270]) {
      const rep = { seed: r() & 0xffff, log: Array.from({ length: n }, () => r() & 15) };
      const frag = replayToFragment(rep);
      expect(frag).toMatch(/^[A-Za-z0-9_-]*$/);
      expect(replayFromFragment(frag)).toEqual(rep);
    }
  });

  it("base64url handles all byte values and padding lengths", () => {
    for (let n = 0; n < 9; n++) {
      const b = Uint8Array.from({ length: n }, (_, i) => (i * 97 + 250) & 255);
      expect([...fromBase64Url(toBase64Url(b))]).toEqual([...b]);
    }
  });

  it("rejects corrupt blobs", () => {
    const good = encodeReplay({ seed: 1, log: [1, 2, 3] });
    expect(() => decodeReplay(good.subarray(0, 4))).toThrow();
    const badVer = good.slice();
    badVer[0] = 9;
    expect(() => decodeReplay(badVer)).toThrow(/version/);
    const badPad = good.slice();
    badPad[badPad.length - 1]! |= 0xf0;
    expect(() => decodeReplay(badPad)).toThrow(/padding/);
    expect(() => encodeReplay({ seed: 70000, log: [] })).toThrow();
  });
});

describe("replay round-trip on the DEMO cabinet (real simulator)", () => {
  const def = normalizeCabinet(demoJson);
  const circuit = circuitFor(def);

  it("record -> pack -> unpack -> replay gives the same score, tick count and final state", () => {
    const r = rng(42);
    for (let game = 0; game < 25; game++) {
      const seed = r() & 0xffff;
      const live = new Machine(circuit, def.maxTicks, seed);
      // keep "playing" past the end: the machine must ignore inputs after the round finishes
      for (let i = 0; i < def.maxTicks + 20; i++) live.tick(r() & 15);
      expect(live.finished).toBe(true);

      const frag = replayToFragment({ seed: live.seed, log: [...live.log] });
      const back = replayFromFragment(frag);
      const rep = runReplay(circuit, def.maxTicks, back.seed, back.log);
      expect(rep.score).toBe(live.score);
      expect(rep.ticks).toBe(live.log.length);
      expect(rep.over).toBe(live.out.over);
      expect(bytesToHex(packBits(rep.finalState))).toBe(bytesToHex(packBits(live.state)));
      expect(rep.history.length).toBe(rep.ticks + 1); // + reset tick
    }
  });

  it("score rule: round stops at first OVER or at maxTicks", () => {
    const idle = runReplay(circuit, def.maxTicks, 1234, new Array(400).fill(0));
    // never zapping: lose 3 lives -> OVER well before 270 ticks, score 0
    expect(idle.over).toBe(true);
    expect(idle.score).toBe(0);
    expect(idle.ticks).toBeLessThan(def.maxTicks);
    const capped = runReplay(circuit, 10, 1234, new Array(400).fill(0));
    expect(capped.ticks).toBe(10);
    expect(capped.over).toBe(false);
  });
});

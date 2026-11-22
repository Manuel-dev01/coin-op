import { describe, expect, it } from "vitest";
import { bytesToHex } from "@coin-op/sim";
import { buildDemoDot } from "../scripts/demo-dot";
import demoJson from "../src/cabinets/demo-dot.json";
import { CAB1, encodeInputs, decodeOutputs, BTN } from "../src/engine/cab1";
import { CabinetError, circuitFor, normalizeCabinet } from "../src/engine/cabinet";
import { Machine } from "../src/engine/machine";
import { layoutDie, litCount } from "../src/engine/dieshot";
import { signalsAt, runReplay } from "../src/engine/machine";
import { DICT } from "../src/lib/i18n";
import { parseHash } from "../src/lib/router";
import { parseSeed } from "../src/engine/session";
import counterFixture from "../../contracts/test/fixtures/s3-counter.json";

const def = normalizeCabinet(demoJson);
const c = circuitFor(def);

describe("DEMO cabinet", () => {
  it("is labelled demo and reproducible from its generator script", () => {
    expect(def.demo).toBe(true);
    expect(def.name.en).toMatch(/DEMO/);
    expect(def.netlistHex).toBe(bytesToHex(buildDemoDot().netlist));
  });

  it("is CAB-1 v0 shaped", () => {
    expect(c.info.nIn).toBe(CAB1.nIn);
    expect(c.info.nOut).toBe(CAB1.nOut);
    expect(c.info.nState).toBeGreaterThan(0);
  });

  it("reset shows the dot at (7,3), 3 lives, no OVER", () => {
    const m = new Machine(c, def.maxTicks, 0);
    expect(m.out.lives).toBe(3);
    expect(m.out.over).toBe(false);
    expect(m.out.score).toBe(0);
    expect(m.out.frame[7 * 8 + 3]).toBe(1);
  });

  it("LEFT/RIGHT move the dot and saturate at the edges", () => {
    const m = new Machine(c, def.maxTicks, 0);
    m.tick(BTN.LEFT);
    expect(m.out.frame[56 + 2]).toBe(1);
    for (let i = 0; i < 6; i++) m.tick(BTN.LEFT);
    expect(m.out.frame[56 + 0]).toBe(1);
    for (let i = 0; i < 10; i++) m.tick(BTN.RIGHT);
    expect(m.out.frame[56 + 7]).toBe(1);
  });

  it("a perfect player who stays under the target and zaps scores", () => {
    // Greedy bot that reads only the FRAME output (what a human sees).
    const m = new Machine(c, def.maxTicks, 777);
    while (!m.finished) {
      const f = m.out.frame;
      let tx = -1;
      for (let r = 0; r < 7 && tx < 0; r++) for (let k = 0; k < 8; k++) if (f[r * 8 + k]) tx = k;
      let px = -1;
      for (let k = 0; k < 8; k++) if (f[56 + k]) px = k;
      const btn = tx < 0 || px < 0 ? 0 : tx < px ? BTN.LEFT : tx > px ? BTN.RIGHT : BTN.A;
      m.tick(btn);
    }
    expect(m.score).toBeGreaterThan(20);
  });
});

describe("cabinet definitions", () => {
  it("rejects non-CAB-1 circuits (e.g. the counter fixture)", () => {
    expect(() => normalizeCabinet({ ...counterFixture, id: "x" })).toThrow(CabinetError);
  });
  it("accepts a compiler fixture shape with `netlist` instead of `netlistHex`", () => {
    const d = normalizeCabinet({ id: "fx", netlist: def.netlistHex, nIn: 21, nOut: 86, name: "FX" });
    expect(d.netlistHex).toBe(def.netlistHex);
    expect(d.name.zh).toBe("FX");
  });
  it("CAB-1 IO encode/decode", () => {
    const bits = encodeInputs(BTN.A | BTN.LEFT, true, 0xbeef);
    expect(bits[0]).toBe(1);
    expect(bits[2]).toBe(1);
    expect(bits[4]).toBe(1);
    let seed = 0;
    for (let k = 0; k < 16; k++) seed |= bits[5 + k]! << k;
    expect(seed).toBe(0xbeef);
    const out = new Uint8Array(86);
    out[64] = 1;
    out[66] = 1;
    out[80] = 1;
    out[81] = 1;
    out[82] = 1;
    out[85] = 1;
    expect(decodeOutputs(out)).toMatchObject({ score: 5, lives: 3, over: true, sfx: 4 });
  });
});

describe("die shot layout", () => {
  const L = layoutDie(c);
  it("places every element once, latches in column 0", () => {
    expect(L.counts.latch).toBe(c.info.nState);
    expect(L.counts.nand + L.counts.latch).toBe(c.elements.length);
    expect(L.cells.length).toBe(2 + c.info.nIn + c.elements.length);
    for (const cell of L.cells) {
      expect(cell.x).toBeGreaterThanOrEqual(0);
      expect(cell.x).toBeLessThanOrEqual(1);
      expect(cell.y).toBeGreaterThan(0);
      expect(cell.y).toBeLessThan(1);
      if (cell.kind === "latch") expect(cell.col).toBe(0);
    }
    expect(L.feedback.length).toBeGreaterThan(0);
  });
  it("wires go strictly left to right", () => {
    for (const [a, b] of L.wires) expect(L.cells[a]!.col).toBeLessThan(L.cells[b]!.col);
  });
  it("lights from recorded ticks", () => {
    const rep = runReplay(c, def.maxTicks, 5, [1, 2, 4, 0, 0]);
    const s = signalsAt(c, rep.history[3]!);
    const { lit, total } = litCount(L, s);
    expect(lit).toBeGreaterThan(0);
    expect(lit).toBeLessThan(total);
  });
});

describe("i18n + routing", () => {
  it("EN and 中文 dictionaries have the same keys and no empty strings", () => {
    const en = Object.keys(DICT.en).sort();
    expect(Object.keys(DICT.zh).sort()).toEqual(en);
    for (const k of en) {
      expect(DICT.en[k as keyof typeof DICT.en].trim()).not.toBe("");
      expect(DICT.zh[k as keyof typeof DICT.zh].trim()).not.toBe("");
      const ph = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
      expect(ph(DICT.zh[k as keyof typeof DICT.zh])).toEqual(ph(DICT.en[k as keyof typeof DICT.en]));
    }
  });
  it("parses hash routes and seeds", () => {
    const r = parseHash("#/cabinet/demo-dot?seed=0x1F");
    expect(r.parts).toEqual(["cabinet", "demo-dot"]);
    expect(parseSeed(r.query.get("seed"))).toBe(31);
    expect(parseSeed("70000")).toBeNull();
    expect(parseSeed("abc")).toBeNull();
    expect(parseHash("").parts).toEqual([]);
  });
});

/**
 * S3 parity A (default run, kept short). For each circuit in circuits/lib/:
 *   - Yosys JSON contains only mappable cells
 *   - compiled netlist (run in sim/) == RTL reference (Yosys `sat -seq` on the pre-synthesis design)
 *     on S3_RTL_STREAMS random streams (default 25) of 50 ticks
 *   - compiled netlist == independent behavioural model on 1000 random streams of 50 ticks
 * The full 1000-stream RTL run is `pnpm parity:full` (scripts/parity.ts).
 */
import { beforeAll, describe, expect, it } from "vitest";
import { counter4, lfsr16 } from "../../sim/src/spikes.js";
import { buildCircuit, stepBits } from "../../sim/src/circuit.js";
import { encodeNetlist, type Element } from "../../sim/src/netlist.js";
import { compileVerilog, type CompileResult } from "../src/synth.js";
import { rtlSimulate } from "../src/rtl.js";
import { circuitOf, diffTraces, packInputs, randomStreams, registerNames, runNetlist } from "../src/harness.js";
import { REFERENCES, runModel, sourceOf } from "./reference.js";

const RTL_STREAMS = Number(process.env.S3_RTL_STREAMS ?? 25);
const MODEL_STREAMS = 1000;
const TICKS = 50;

for (const ref of REFERENCES) {
  describe(ref.top, () => {
    let c: CompileResult;
    beforeAll(async () => {
      c = await compileVerilog(sourceOf(ref), ref.top);
    }, 60_000);

    it("synthesises to NAND / NOT / DFF_P only and maps cleanly", () => {
      const types = new Set(Object.values(c.yosysJson.modules[ref.top]!.cells).map((x) => x.type));
      for (const t of types) expect(["$_NAND_", "$_NOT_", "$_DFF_P_"]).toContain(t);
      expect(c.warnings).toEqual([]);
      expect(c.gateCount).toBe(c.nNand + c.nLatch);
      // outputs are the last nOut signals
      const nSig = 2 + c.nIn + c.elements.length;
      expect(c.ioMap.outputBits.map((b) => b.signal)).toEqual(Array.from({ length: c.nOut }, (_, j) => nSig - c.nOut + j));
      console.log(`${ref.top}: ${c.nNand} NAND + ${c.nLatch} LATCH = ${c.gateCount} gates, ${c.bytes} bytes`);
    });

    it(`matches the RTL reference (Yosys sat -seq) on ${RTL_STREAMS} random streams x ${TICKS} ticks`, async () => {
      const streams = randomStreams(c.ioMap.inputs, RTL_STREAMS, TICKS, 0x5300 + ref.top.length);
      const gold = await rtlSimulate(sourceOf(ref), ref.top, { inputs: c.ioMap.inputs, outputs: c.ioMap.outputs, regs: registerNames(c) }, streams);
      const circ = circuitOf(c);
      const mm = streams.flatMap((s, i) => diffTraces(gold[i]!, runNetlist(c, s, circ), i));
      expect(mm).toEqual([]);
      // the behavioural model agrees with the RTL reference too (guards against a wrong model)
      const mm2 = streams.flatMap((s, i) => diffTraces(gold[i]!, runModel(ref.model, s), i));
      expect(mm2).toEqual([]);
      // non-vacuous: outputs actually change
      const distinct = new Set(gold.flatMap((g) => g.outputs.map((o) => JSON.stringify(o, (_, v) => (typeof v === "bigint" ? v.toString() : v)))));
      expect(distinct.size).toBeGreaterThan(5);
    }, 120_000);

    const mutant = (i: number, patch: Partial<{ a: number; b: number; d: number }>) => {
      const els = c.elements.map((e) => ({ ...e }));
      Object.assign(els[i]!, patch);
      return { ...c, netlist: encodeNetlist(els as Element[]), elements: els as Element[] };
    };

    it("negative control: mutants (output 0 stuck, latch 0 stuck) are caught by the RTL reference and the model", async () => {
      const tail0 = c.elements.length - c.nOut;
      const l0 = c.elements[0]! as { d: number };
      const mutants = [mutant(tail0, { a: 0, b: 0 }), mutant(0, { d: l0.d === 1 ? 0 : 1 })];
      const streams = randomStreams(c.ioMap.inputs, 5, TICKS, 0x53ff);
      const gold = await rtlSimulate(sourceOf(ref), ref.top, { inputs: c.ioMap.inputs, outputs: c.ioMap.outputs, regs: registerNames(c) }, streams);
      for (const bad of mutants) {
        const circ = circuitOf(bad);
        expect(streams.flatMap((s, k) => diffTraces(gold[k]!, runNetlist(bad, s, circ), k)).length).toBeGreaterThan(0);
        expect(streams.flatMap((s, k) => diffTraces(runModel(ref.model, s), runNetlist(bad, s, circ), k)).length).toBeGreaterThan(0);
      }
    }, 60_000);

    it("mutation sweep: every NAND stuck-at-1, 20 streams vs the model (reports the kill rate)", () => {
      const streams = randomStreams(c.ioMap.inputs, 20, TICKS, 0x53fe);
      let killed = 0;
      let total = 0;
      c.elements.forEach((e, i) => {
        if (e.op !== 0 || (e.a === 0 && e.b === 0)) return;
        total++;
        const bad = mutant(i, { a: 0, b: 0 });
        const circ = circuitOf(bad);
        if (streams.some((s, k) => diffTraces(runModel(ref.model, s), runNetlist(bad, s, circ), k, 1).length)) killed++;
      });
      console.log(`${ref.top}: stuck-at-1 mutants killed ${killed}/${total}`);
      expect(killed).toBeGreaterThan(0);
    }, 60_000);

    it(`matches the behavioural model on ${MODEL_STREAMS} random streams x ${TICKS} ticks`, () => {
      const streams = randomStreams(c.ioMap.inputs, MODEL_STREAMS, TICKS, 0x5301);
      const circ = circuitOf(c);
      const mm = streams.flatMap((s, i) => diffTraces(runModel(ref.model, s), runNetlist(c, s, circ), i));
      expect(mm).toEqual([]);
    });
  });
}

describe("compiled Verilog vs the hand-built S2 spikes (sim/src/spikes.ts)", () => {
  for (const [top, hand] of [["counter", counter4()], ["lfsr16", lfsr16()]] as const) {
    it(`${top}: same outputs as the hand netlist on 1000 streams x 50 ticks`, async () => {
      const ref = REFERENCES.find((r) => r.top === top)!;
      const c = await compileVerilog(sourceOf(ref), top);
      expect([c.nIn, c.nOut, c.nState]).toEqual([hand.nIn, hand.nOut, hand.nState]);
      expect(c.gateCount).toBeLessThanOrEqual(hand.gates);
      const hc = buildCircuit(hand.netlist, hand.nIn, hand.nOut);
      const cc = circuitOf(c);
      let bad = 0;
      for (const s of randomStreams(c.ioMap.inputs, 1000, 50, 0x5302)) {
        let sa: Uint8Array = new Uint8Array(c.nState);
        let sb: Uint8Array = new Uint8Array(hand.nState);
        for (const v of s.inputs) {
          const bits = packInputs(c, v);
          const ra = stepBits(cc, sa, bits);
          const rb = stepBits(hc, sb, bits);
          if (ra.outputs.join() !== rb.outputs.join()) bad++;
          sa = ra.newState;
          sb = rb.newState;
        }
      }
      expect(bad).toBe(0);
    }, 60_000);
  }
});

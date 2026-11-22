/**
 * S3 parity A, full run: N random streams x T ticks per reference circuit, compiled netlist (sim/) vs
 *   (1) the RTL reference: Yosys `sat -seq` on the pre-synthesis design (src/rtl.ts)
 *   (2) the behavioural model in test/reference.ts
 * Compares every output port every tick, every register before every tick, and the final state.
 *
 *   npx tsx scripts/parity.ts --streams 1000 --ticks 50 [--seed 1] [--only score] [--batch 100]
 * Writes reports/s3-parity.json. Exits 1 on any mismatch.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { compileVerilog } from "../src/synth.js";
import { rtlSimulate } from "../src/rtl.js";
import { circuitOf, diffTraces, randomStreams, registerNames, runNetlist, type Mismatch } from "../src/harness.js";
import { REFERENCES, runModel, sourceOf } from "../test/reference.js";

const arg = (k: string, d: string) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1]! : d;
};
const N = Number(arg("streams", "1000"));
const T = Number(arg("ticks", "50"));
const SEED = Number(arg("seed", "1"));
const BATCH = Number(arg("batch", "100"));
const ONLY = arg("only", "");

const report: Record<string, unknown> = { date: new Date().toISOString(), streams: N, ticks: T, seed: SEED, circuits: {} };
let failed = false;
for (const ref of REFERENCES) {
  if (ONLY && ref.top !== ONLY) continue;
  const t0 = Date.now();
  const c = await compileVerilog(sourceOf(ref), ref.top);
  const circ = circuitOf(c);
  const streams = randomStreams(c.ioMap.inputs, N, T, SEED * 1000 + ref.top.length);
  const ports = { inputs: c.ioMap.inputs, outputs: c.ioMap.outputs, regs: registerNames(c) };
  const rtlMm: Mismatch[] = [];
  const modelMm: Mismatch[] = [];
  let rtlStreams = 0;
  let compared = 0;
  for (let b = 0; b < N; b += BATCH) {
    const chunk = streams.slice(b, b + BATCH);
    const gold = await rtlSimulate(sourceOf(ref), ref.top, ports, chunk);
    chunk.forEach((s, k) => {
      const dut = runNetlist(c, s, circ);
      rtlMm.push(...diffTraces(gold[k]!, dut, b + k));
      modelMm.push(...diffTraces(runModel(ref.model, s), dut, b + k));
      rtlStreams++;
      compared += s.inputs.length;
    });
    process.stdout.write(`\r${ref.top}: ${rtlStreams}/${N} streams, RTL mismatches ${rtlMm.length}, model mismatches ${modelMm.length}   `);
  }
  const secs = (Date.now() - t0) / 1000;
  console.log(`\n${ref.top}: ${c.nNand} NAND + ${c.nLatch} LATCH = ${c.gateCount} gates; ${rtlStreams} streams x ${T} ticks = ${compared} ticks; ` +
    `RTL mismatches ${rtlMm.length}; model mismatches ${modelMm.length}; ${secs.toFixed(1)} s`);
  if (rtlMm.length || modelMm.length) failed = true;
  (report.circuits as Record<string, unknown>)[ref.top] = {
    gates: c.gateCount,
    nand: c.nNand,
    latch: c.nLatch,
    bytes: c.bytes,
    streams: rtlStreams,
    ticksCompared: compared,
    rtlMismatches: rtlMm.length,
    modelMismatches: modelMm.length,
    firstMismatches: [...rtlMm, ...modelMm].slice(0, 10).map((m) => ({ ...m, expected: String(m.expected), actual: String(m.actual) })),
    seconds: secs,
  };
}
mkdirSync(new URL("../reports/", import.meta.url), { recursive: true });
const out = new URL(`../reports/s3-parity${ONLY ? `-${ONLY}` : ""}.json`, import.meta.url);
writeFileSync(out, JSON.stringify(report, null, 2) + "\n");
console.log(`wrote ${out.pathname}`);
process.exit(failed ? 1 : 0);

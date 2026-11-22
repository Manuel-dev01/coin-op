/**
 * Writes contracts/test/fixtures/s3-<top>.json for each reference circuit: the Yosys-compiled netlist plus
 * sim-computed step rows (state, inputs, newState, outputs as canonical LSB-first hex) for STREAMS random
 * streams of TICKS ticks, each starting from the zero state. Before writing, every row is cross-checked against
 * the RTL reference (Yosys sat -seq) and the behavioural model; the script aborts on any disagreement.
 *
 *   npx tsx scripts/export-fixtures.ts [--streams 4] [--ticks 50] [--seed 7]
 */
import { writeFileSync } from "node:fs";
import { bytesToHex, packBits } from "../../sim/src/bits.js";
import { compileVerilog } from "../src/synth.js";
import { rtlSimulate } from "../src/rtl.js";
import { circuitOf, diffTraces, randomStreams, registerNames, runNetlist } from "../src/harness.js";
import { REFERENCES, runModel, sourceOf } from "../test/reference.js";

const arg = (k: string, d: string) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1]! : d;
};
const STREAMS = Number(arg("streams", "4"));
const TICKS = Number(arg("ticks", "50"));
const SEED = Number(arg("seed", "7"));

for (const ref of REFERENCES) {
  const c = await compileVerilog(sourceOf(ref), ref.top);
  const circ = circuitOf(c);
  const streams = randomStreams(c.ioMap.inputs, STREAMS, TICKS, SEED * 7919 + ref.top.length);
  const gold = await rtlSimulate(sourceOf(ref), ref.top, { inputs: c.ioMap.inputs, outputs: c.ioMap.outputs, regs: registerNames(c) }, streams);
  const rows: { state: string; inputs: string; newState: string; outputs: string }[] = [];
  streams.forEach((s, k) => {
    const tr = runNetlist(c, s, circ);
    const mm = [...diffTraces(gold[k]!, tr, k), ...diffTraces(runModel(ref.model, s), tr, k)];
    if (mm.length) throw new Error(`${ref.top}: reference disagreement, not exporting: ${JSON.stringify(mm, (_, v) => (typeof v === "bigint" ? String(v) : v))}`);
    for (const r of tr.rows)
      rows.push({ state: bytesToHex(packBits(r.state)), inputs: bytesToHex(packBits(r.inputs)), newState: bytesToHex(packBits(r.newState)), outputs: bytesToHex(packBits(r.outputs)) });
  });
  const fixture = {
    source: `circuits/lib/${ref.file}`,
    top: ref.top,
    yosys: c.yosysVersion,
    netlist: bytesToHex(c.netlist),
    nIn: c.nIn,
    nOut: c.nOut,
    nState: c.nState,
    nNand: c.nNand,
    nLatch: c.nLatch,
    gates: c.gateCount,
    bytes: c.bytes,
    streams: STREAMS,
    ticks: TICKS,
    seed: SEED,
    nRows: rows.length,
    rows,
  };
  const path = new URL(`../../contracts/test/fixtures/s3-${ref.top}.json`, import.meta.url);
  writeFileSync(path, JSON.stringify(fixture, null, 2) + "\n");
  console.log(`${ref.top}: ${c.nNand} NAND + ${c.nLatch} LATCH = ${c.gateCount} gates, ${c.bytes} bytes, ${rows.length} rows (RTL + model agree) -> ${path.pathname}`);
}

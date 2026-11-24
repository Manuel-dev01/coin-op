/**
 * Cabinet parity, full run. For each CAB-1 cabinet (test/cabinets.ts): N streams x T ticks (tick 0 = RESET with
 * a random SEED; stream kinds in cabStreams), compiled netlist (sim/) vs
 *   (1) the behavioural model (circuits/<cab>/model.ts): all N streams
 *   (2) the RTL reference (Yosys sat -seq on the pre-synthesis Verilog): the first R streams, split over J
 *       worker processes (sat -seq costs ~5 s / ~13 s per 270-tick stream for carry / bitrain)
 * Compares every output port and every register on every tick, and the final state.
 *
 *   npx tsx scripts/cabinet-parity.ts [--streams 1000] [--ticks 270] [--rtl-streams 1000] [--jobs 2]
 *                                     [--seed 1] [--only carry] [--batch 10]
 * Writes reports/cab-parity[-<only>].json. Exits 1 on any mismatch.
 */
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { compileVerilog } from "../src/synth.js";
import { rtlSimulate } from "../src/rtl.js";
import { diffTraces, type Mismatch } from "../src/harness.js";
import { buildCircuit } from "../../sim/src/circuit.js";
import { CABINETS, cabinet, cabSource, cabStreams, coverage, regMap, runCabModel, runCabNetlist, STREAM_KINDS } from "../test/cabinets.js";

const arg = (k: string, d: string) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1]! : d;
};
const N = Number(arg("streams", "1000"));
const T = Number(arg("ticks", "270"));
const R = Math.min(N, Number(arg("rtl-streams", String(N))));
const J = Number(arg("jobs", "2"));
const SEED = Number(arg("seed", "1"));
const BATCH = Number(arg("batch", "10"));
const ONLY = arg("only", "");
const streamSeed = (top: string) => SEED * 7777 + top.length;
const fmt = (m: Mismatch[]) => m.slice(0, 10).map((x) => ({ ...x, expected: String(x.expected), actual: String(x.actual) }));

// ---- worker: RTL parity on streams [from, to) -------------------------------------------------------------
if (process.argv.includes("--worker")) {
  const cab = cabinet(arg("top", ""));
  const from = Number(arg("from", "0"));
  const to = Number(arg("to", "0"));
  const c = await compileVerilog(cabSource(cab), cab.top);
  const map = regMap(c, cab.regs);
  const circ = buildCircuit(c.netlist, c.nIn, c.nOut);
  const streams = cabStreams(cab, to, T, streamSeed(cab.top)).slice(from, to);
  const ports = { inputs: c.ioMap.inputs, outputs: c.ioMap.outputs, regs: cab.regs };
  const vsNetlist: Mismatch[] = [];
  const vsModel: Mismatch[] = [];
  let done = 0;
  for (let b = 0; b < streams.length; b += BATCH) {
    const chunk = streams.slice(b, b + BATCH);
    const gold = await rtlSimulate(cabSource(cab), cab.top, ports, chunk);
    chunk.forEach((s, k) => {
      vsNetlist.push(...diffTraces(gold[k]!, runCabNetlist(c, map, s, circ), from + b + k));
      vsModel.push(...diffTraces(gold[k]!, runCabModel(cab, s), from + b + k));
      done++;
    });
    process.stderr.write(`[${cab.top} ${from}..${to}] ${done}/${streams.length}\n`);
  }
  process.stdout.write(JSON.stringify({ done, ticks: done * T, vsNetlist: fmt(vsNetlist), nNetlist: vsNetlist.length, vsModel: fmt(vsModel), nModel: vsModel.length }) + "\n");
  process.exit(0);
}

type WorkerResult = { done: number; ticks: number; nNetlist: number; nModel: number; vsNetlist: unknown[]; vsModel: unknown[] };
function runWorker(top: string, from: number, to: number): Promise<WorkerResult> {
  return new Promise((resolve, reject) => {
    const self = fileURLToPath(import.meta.url);
    const p = spawn(process.execPath, ["--import", "tsx", self, "--worker", "--top", top, "--from", String(from), "--to", String(to), "--ticks", String(T), "--seed", String(SEED), "--batch", String(BATCH)], {
      stdio: ["ignore", "pipe", "inherit"],
    });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.on("exit", (code) => (code === 0 ? resolve(JSON.parse(out.trim().split("\n").pop()!)) : reject(new Error(`worker ${top} ${from}..${to} exited ${code}`))));
  });
}

// ---- main -------------------------------------------------------------------------------------------------
const report: Record<string, unknown> = { date: new Date().toISOString(), streams: N, ticks: T, rtlStreams: R, jobs: J, seed: SEED, cabinets: {} };
let failed = false;
for (const cab of CABINETS) {
  if (ONLY && cab.top !== ONLY) continue;
  const t0 = Date.now();
  const c = await compileVerilog(cabSource(cab), cab.top);
  const map = regMap(c, cab.regs);
  const circ = buildCircuit(c.netlist, c.nIn, c.nOut);
  const streams = cabStreams(cab, N, T, streamSeed(cab.top));
  const modelMm: Mismatch[] = [];
  const cov = streams.map((s, i) => {
    const m = runCabModel(cab, s);
    modelMm.push(...diffTraces(m, runCabNetlist(c, map, s, circ), i));
    return coverage(m, s);
  });
  const tModel = (Date.now() - t0) / 1000;
  console.log(`${cab.top}: ${c.nNand} NAND + ${c.nLatch} LATCH; model vs netlist: ${N} streams x ${T} ticks, ${modelMm.length} mismatches (${tModel.toFixed(1)} s)`);

  const t1 = Date.now();
  const per = Math.ceil(R / J);
  const parts = await Promise.all(Array.from({ length: J }, (_, j) => [j * per, Math.min(R, (j + 1) * per)] as const).filter(([a, b]) => b > a).map(([a, b]) => runWorker(cab.top, a, b)));
  const rtl = parts.reduce((acc, p) => ({ done: acc.done + p.done, ticks: acc.ticks + p.ticks, nNetlist: acc.nNetlist + p.nNetlist, nModel: acc.nModel + p.nModel }), { done: 0, ticks: 0, nNetlist: 0, nModel: 0 });
  const tRtl = (Date.now() - t1) / 1000;
  console.log(`${cab.top}: RTL (sat -seq) vs netlist: ${rtl.done} streams x ${T} ticks, ${rtl.nNetlist} mismatches; RTL vs model ${rtl.nModel} mismatches (${tRtl.toFixed(0)} s, ${J} jobs)`);
  if (modelMm.length || rtl.nNetlist || rtl.nModel || rtl.done !== R) failed = true;

  const kinds = Object.fromEntries(
    STREAM_KINDS.map((k, ki) => {
      const cs = cov.filter((_, i) => i % STREAM_KINDS.length === ki);
      return [k, { streams: cs.length, maxScore: Math.max(...cs.map((x) => x.maxScore)), reachedOver: cs.filter((x) => x.reachedOver).length, withMidRoundReset: cs.filter((x) => x.resets > 1).length }];
    }),
  );
  (report.cabinets as Record<string, unknown>)[cab.top] = {
    source: `circuits/${cab.file}`,
    nand: c.nNand,
    latch: c.nLatch,
    gates: c.gateCount,
    bytes: c.bytes,
    budget: cab.budget,
    model: { streams: N, ticksCompared: N * T, mismatches: modelMm.length, firstMismatches: fmt(modelMm), seconds: tModel },
    rtl: { streams: rtl.done, ticksCompared: rtl.ticks, vsNetlistMismatches: rtl.nNetlist, vsModelMismatches: rtl.nModel, firstMismatches: parts.flatMap((p) => [...p.vsNetlist, ...p.vsModel]).slice(0, 10), seconds: tRtl, jobs: J },
    coverage: { byKind: kinds, sfxCodes: [...new Set(cov.flatMap((x) => x.sfx))].sort() },
  };
}
mkdirSync(new URL("../reports/", import.meta.url), { recursive: true });
const out = new URL(`../reports/cab-parity${ONLY ? `-${ONLY}` : ""}.json`, import.meta.url);
writeFileSync(out, JSON.stringify(report, null, 2) + "\n");
console.log(`wrote ${fileURLToPath(out)}`);
process.exit(failed ? 1 : 0);

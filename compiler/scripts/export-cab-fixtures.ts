/**
 * Writes contracts/test/fixtures/cab-<top>.json for each CAB-1 cabinet: the compiled netlist plus sim-computed
 * step rows for a few complete rounds in the shape contracts/src/Cab1.sol uses:
 *   tick 0      RESET = 1, SEED = round seed, buttons 0
 *   ticks 1..N  buttons from the replay nibble (LEFT, RIGHT, A, B), RESET = 0, SEED = 0
 * Each round is N = 270 gameplay ticks (271 steps). Rows are chained: row t+1's state is row t's newState.
 * Per round it also records the packed replay, the score by the Cab1 rule (SCORE in the outputs of the first
 * gameplay tick showing OVER, else of tick N) and the final state.
 * Before writing, every row is cross-checked against the behavioural model and the RTL reference (sat -seq);
 * the script aborts on any disagreement.
 *
 *   npx tsx scripts/export-cab-fixtures.ts [--ticks 270]
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { bytesToHex, packBits } from "../../sim/src/bits.js";
import { buildCircuit, stepBits } from "../../sim/src/circuit.js";
import { compileVerilog } from "../src/synth.js";
import { rtlSimulate, type PortValues } from "../src/rtl.js";
import { diffTraces, rng, unpackOutputs } from "../src/harness.js";
import { CABINETS, cabSource, regMap, runCabModel, runCabNetlist, toPortInputs, type Buttons, type CabInputs } from "../test/cabinets.js";

const arg = (k: string, d: string) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1]! : d;
};
const N = Number(arg("ticks", "270"));
const big = (_: string, v: unknown) => (typeof v === "bigint" ? String(v) : v);

type Policy = { name: string; seed: number; pick: (s: any, r: () => number) => Buttons };
const policies = (cab: (typeof CABINETS)[number]): Policy[] => [
  { name: "bot", seed: 0x00a5, pick: (s) => cab.model.bot(s) },
  {
    name: "bot-noisy",
    seed: 0x1234,
    pick: (s, r) => {
      const b = cab.model.bot(s);
      const f = (x: boolean) => (r() < 0.05 ? !x : x);
      return { left: f(b.left), right: f(b.right), a: f(b.a), b: f(b.b) };
    },
  },
  { name: "antibot", seed: 0xbeef, pick: (s) => cab.model.antibot(s) },
  { name: "random", seed: 0x7777, pick: (_, r) => ({ left: r() < 0.3, right: r() < 0.3, a: r() < 0.3, b: r() < 0.3 }) },
];

for (const cab of CABINETS) {
  const c = await compileVerilog(cabSource(cab), cab.top);
  const map = regMap(c, cab.regs);
  const circ = buildCircuit(c.netlist, c.nIn, c.nOut);
  const rows: { state: string; inputs: string; newState: string; outputs: string }[] = [];
  const rounds: Record<string, unknown>[] = [];
  const streams: { inputs: PortValues[] }[] = [];
  for (const pol of policies(cab)) {
    const r = rng(pol.seed);
    let s = cab.model.zero();
    const inputs: PortValues[] = [];
    const nibbles: number[] = [];
    for (let t = 0; t <= N; t++) {
      const b: Buttons = t === 0 ? { left: false, right: false, a: false, b: false } : pol.pick(s, r);
      const i: CabInputs = { ...b, reset: t === 0, seed: t === 0 ? pol.seed : 0 };
      if (t > 0) nibbles.push(+b.left | (+b.right << 1) | (+b.a << 2) | (+b.b << 3));
      inputs.push(toPortInputs(i));
      s = cab.model.step(s, i).next;
    }
    streams.push({ inputs });
    const tr = runCabNetlist(c, map, { inputs }, circ);
    const mm = diffTraces(runCabModel(cab, { inputs }), tr, rounds.length);
    if (mm.length) throw new Error(`${cab.top}/${pol.name}: model disagreement, not exporting: ${JSON.stringify(mm, big)}`);
    // Cab1 scoring: first gameplay tick 1..N whose outputs show OVER, else tick N
    let overTick = 0;
    for (let t = 1; t <= N; t++) if (tr.outputs[t]!.over) { overTick = t; break; }
    const scored = tr.outputs[overTick || N]!;
    const replay = new Uint8Array(Math.ceil(N / 2));
    nibbles.forEach((x, k) => (replay[k >> 1]! |= x << ((k & 1) * 4)));
    const final = tr.rows[N]!.newState;
    rounds.push({
      policy: pol.name,
      seed: pol.seed,
      nTicks: N,
      replay: bytesToHex(replay),
      overTick,
      score: Number(scored.score),
      firstRow: rows.length,
      finalState: bytesToHex(packBits(final)),
      finalOutputs: bytesToHex(packBits(stepBits(circ, final, new Uint8Array(c.nIn)).outputs)),
      finalView: { score: Number(unpackOutputs(c, stepBits(circ, final, new Uint8Array(c.nIn)).outputs).score) },
    });
    for (const row of tr.rows)
      rows.push({ state: bytesToHex(packBits(row.state)), inputs: bytesToHex(packBits(row.inputs)), newState: bytesToHex(packBits(row.newState)), outputs: bytesToHex(packBits(row.outputs)) });
    console.log(`${cab.top}/${pol.name}: seed 0x${pol.seed.toString(16)}, score ${scored.score}, overTick ${overTick}`);
  }
  // RTL cross-check of every exported row
  const gold = await rtlSimulate(cabSource(cab), cab.top, { inputs: c.ioMap.inputs, outputs: c.ioMap.outputs, regs: cab.regs }, streams);
  streams.forEach((s, k) => {
    const mm = diffTraces(gold[k]!, runCabNetlist(c, map, s, circ), k);
    if (mm.length) throw new Error(`${cab.top}: RTL disagreement on round ${k}, not exporting: ${JSON.stringify(mm.slice(0, 3), big)}`);
  });
  const fixture = {
    source: `circuits/${cab.file}`,
    top: cab.top,
    yosys: c.yosysVersion,
    generator: "compiler/scripts/export-cab-fixtures.ts",
    netlist: bytesToHex(c.netlist),
    nIn: c.nIn,
    nOut: c.nOut,
    nState: c.nState,
    nNand: c.nNand,
    nLatch: c.nLatch,
    gates: c.gateCount,
    bytes: c.bytes,
    roundTicks: N + 1,
    nRounds: rounds.length,
    rounds,
    nRows: rows.length,
    states: rows.map((x) => x.state),
    inputs: rows.map((x) => x.inputs),
    newStates: rows.map((x) => x.newState),
    outputs: rows.map((x) => x.outputs),
  };
  const path = new URL(`../../contracts/test/fixtures/cab-${cab.top}.json`, import.meta.url);
  writeFileSync(path, JSON.stringify(fixture, null, 2) + "\n");
  console.log(`${cab.top}: ${c.nNand} NAND + ${c.nLatch} LATCH = ${c.gateCount} gates, ${c.bytes} bytes, ${rows.length} rows (model + RTL agree) -> ${fileURLToPath(path)}`);
}

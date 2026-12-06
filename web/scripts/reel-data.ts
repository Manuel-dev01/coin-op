/**
 * Data for the launch reel and thread images (brand/reel): real runs of BIT RAIN and CARRY on the cabinets' own
 * netlists (the same circuits taped out as #4 and #3), with every display frame, score and the full gate-level signal
 * vector per tick for the die shot. The runs are played by the look-ahead planner from playtest-planner.ts (a bot, not
 * a person), and each one is re-checked with runReplay before it is written.
 *   pnpm exec tsx scripts/reel-data.ts ../brand/reel/data.js
 */
import { writeFileSync } from "node:fs";
import { bytesToHex, packBits, step, stepBits, type Circuit } from "@coin-op/sim";
import { decodeFunctionResult, encodeFunctionData, type Hex } from "viem";
import { CHAIN, PROCESSOR } from "../src/config/deployments";
import { Rpc } from "../src/engine/rpc";
import { processorAbi } from "../src/engine/verify";
import bitRainJson from "../src/cabinets/bit-rain.json";
import carryJson from "../src/cabinets/carry.json";
import { BTN, decodeOutputs, encodeInputs } from "../src/engine/cab1";
import { circuitFor, normalizeCabinet, type CabinetDef } from "../src/engine/cabinet";
import { layoutDie } from "../src/engine/dieshot";
import { Machine, runReplay } from "../src/engine/machine";

function plan(c: Circuit, acts: number[], depth: number) {
  const inputs = acts.map((b) => encodeInputs(b, false));
  const best = (state: Uint8Array, d: number): number => {
    let top = -Infinity;
    for (const inp of inputs) {
      const r = stepBits(c, state, inp);
      const o = decodeOutputs(r.outputs);
      const v = o.over ? -1e6 + o.score : d <= 1 ? o.lives * 1000 + o.score : best(r.newState, d - 1);
      if (v > top) top = v;
    }
    return top;
  };
  return (state: Uint8Array) => {
    let bi = 0, bv = -Infinity;
    inputs.forEach((inp, i) => {
      const r = stepBits(c, state, inp);
      const o = decodeOutputs(r.outputs);
      const v = o.over ? -1e6 + o.score : depth <= 1 ? o.lives * 1000 + o.score : best(r.newState, depth - 1);
      if (v > bv) (bv = v), (bi = i);
    });
    return acts[bi]!;
  };
}

const b64 = (bits: ArrayLike<number>) => {
  const bytes = new Uint8Array(Math.ceil(bits.length / 8));
  for (let i = 0; i < bits.length; i++) if (bits[i]) bytes[i >> 3]! |= 1 << (i & 7);
  return Buffer.from(bytes).toString("base64");
};

function record(def: CabinetDef, circuitId: number, acts: number[], depth: number, seeds: number[], ticks: number) {
  const c = circuitFor(def);
  const choose = plan(c, acts, depth);
  let pick: { seed: number; m: Machine } | null = null;
  for (const seed of seeds) {
    const m = new Machine(c, def.maxTicks, seed);
    while (!m.finished && m.log.length < ticks) m.tick(choose(m.state));
    if (!pick || m.score > pick.m.score) pick = { seed, m };
  }
  const { seed } = pick!;
  // Re-run the chosen input log from scratch, keeping every tick's signals.
  const m = new Machine(c, def.maxTicks, seed, true);
  const frames: string[] = [], score: number[] = [], lives: number[] = [], buttons: number[] = [], signals: string[] = [];
  const push = () => {
    let hex = "";
    for (let r = 0; r < 8; r++) {
      let v = 0;
      for (let k = 0; k < 8; k++) if (m.out.frame[r * 8 + k]) v |= 1 << k;
      hex += v.toString(16).padStart(2, "0");
    }
    frames.push(hex), score.push(m.out.score), lives.push(m.out.lives), signals.push(b64(m.signals));
  };
  push(); // reset tick
  for (const b of pick!.m.log) {
    m.tick(b);
    buttons.push(b);
    push();
  }
  const check = runReplay(c, def.maxTicks, seed, pick!.m.log, false);
  if (check.score !== m.score) throw new Error(`${def.id}: replay mismatch`);
  const L = layoutDie(c);
  return {
    history: m.history,
    circuit: c,
    id: def.id,
    name: def.name,
    circuitId,
    nand: c.info.gateCount - c.info.nState,
    latch: c.info.nState,
    tickHz: def.tickHz,
    seed,
    finalScore: m.score,
    frames, score, lives, buttons, signals,
    die: {
      cols: L.cols,
      maxRows: L.maxRows,
      cells: L.cells.map((k) => [+k.x.toFixed(4), +k.y.toFixed(4), k.kind, k.sig]),
      wires: L.wires,
      feedback: L.feedback,
    },
  };
}

/** The reel's "sim = chain" rows: run the processor's own step() (eth_call, free) on these ticks of the demo run. */
const CHECK_TICKS = [40, 47, 54, 61, 68, 75];
async function chainCheck(r: ReturnType<typeof record>) {
  const rpc = new Rpc(CHAIN.rpcs);
  const block = Number(BigInt(await rpc.request<Hex>("eth_blockNumber", [])));
  const rows = [];
  for (const tick of CHECK_TICKS) {
    const h = r.history[tick]!;
    const state = packBits(h.stateBefore), inputs = packBits(h.inputs);
    const sim = step(r.circuit, state, inputs);
    const data = encodeFunctionData({ abi: processorAbi, functionName: "step", args: [BigInt(r.circuitId), bytesToHex(state), bytesToHex(inputs)] });
    const res = await rpc.request<Hex>("eth_call", [{ to: PROCESSOR, data }, "latest"]);
    const [ns, outs] = decodeFunctionResult({ abi: processorAbi, functionName: "step", data: res }) as readonly [Hex, Hex];
    const match = ns.toLowerCase() === bytesToHex(sim.newState) && outs.toLowerCase() === bytesToHex(sim.outputs);
    rows.push({ tick, match });
    if (!match) throw new Error(`step() mismatch at tick ${tick}`);
  }
  return { block, processor: PROCESSOR, circuitId: r.circuitId, rows };
}
const strip = ({ history: _h, circuit: _c, ...rest }: ReturnType<typeof record>) => rest;

const seeds = Array.from({ length: 24 }, (_, i) => (i * 2654435761 + 12345) & 0xffff);
const br = record(normalizeCabinet(bitRainJson, "bit-rain"), 4, [0, BTN.LEFT, BTN.RIGHT], 4, seeds, 200);
const ca = record(normalizeCabinet(carryJson, "carry"), 3, [0, BTN.A], 6, seeds, 200);
const data = {
  note: "Real runs on the taped-out netlists, played by a look-ahead bot (web/scripts/reel-data.ts). Not a human player.",
  bitRain: { ...strip(br), chainCheck: await chainCheck(br) },
  carry: strip(ca),
};
const out = process.argv[2] ?? "../brand/reel/data.js";
writeFileSync(out, `window.REEL_DATA = ${JSON.stringify(data)};\n`);
console.log(out, data.bitRain.chainCheck, { bitRain: [data.bitRain.seed, data.bitRain.finalScore, data.bitRain.frames.length], carry: [data.carry.seed, data.carry.finalScore, data.carry.frames.length] });

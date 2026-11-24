/**
 * CAB-1 cabinets (circuits/carry, circuits/bitrain): sources, behavioural-model adapters, input-stream
 * generators and a netlist runner that names state bits by the Verilog register they implement.
 * Used by test/cabinets.test.ts, scripts/cabinet-parity.ts and scripts/export-cab-fixtures.ts.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildCircuit, stepBits, type Circuit } from "../../sim/src/circuit.js";
import type { PortValues, RtlStream, RtlTrace } from "../src/rtl.js";
import type { CompileResult, Source } from "../src/synth.js";
import { packInputs, rng, unpackOutputs, type NetlistTrace } from "../src/harness.js";
import { carryRegs, carryStep, carryZero, type CarryState } from "../../circuits/carry/model.js";
import { bitrainLanes, bitrainRegs, bitrainStep, bitrainZero, type BitRainState } from "../../circuits/bitrain/model.js";

export type CabInputs = { left: boolean; right: boolean; a: boolean; b: boolean; reset: boolean; seed: number };
export type CabOutputs = { frame: bigint; score: number; lives: number; over: boolean; sfx: number };
export type Buttons = { left: boolean; right: boolean; a: boolean; b: boolean };

export type CabModel<S> = {
  zero: () => S;
  step: (s: S, i: CabInputs) => { out: CabOutputs; next: S };
  regs: (s: S) => Record<string, bigint>;
  /** a reasonable player, used to generate streams that reach high scores (noise is added by the generator) */
  bot: (s: S) => Buttons;
  /** a player that tries to lose, used to reach OVER and exercise the freeze */
  antibot: (s: S) => Buttons;
};

export type Cabinet<S = unknown> = {
  top: string;
  file: string; // relative to circuits/
  regs: string[]; // Verilog register names, compared every tick
  budget: { nand: number; latch: number };
  model: CabModel<S>;
};

/** CAB-1 v0 (docs/CAB1.md): port names in declaration order, with widths. */
export const CAB1_INPUTS = [
  { name: "left", width: 1 },
  { name: "right", width: 1 },
  { name: "a", width: 1 },
  { name: "b", width: 1 },
  { name: "reset", width: 1 },
  { name: "seed", width: 16 },
];
export const CAB1_OUTPUTS = [
  { name: "frame", width: 64 },
  { name: "score", width: 16 },
  { name: "lives", width: 2 },
  { name: "over", width: 1 },
  { name: "sfx", width: 3 },
];

const carryBot = (s: CarryState): Buttons => ({ left: false, right: false, b: false, a: s.lost < 3 && s.pos === 0 && s.released });
const carryAntibot = (s: CarryState): Buttons => ({ left: false, right: false, b: false, a: s.pos !== 0 && s.released });

/** Walk under the lowest data bit; step out from under a glitch that is about to land. */
const bitrainBot = (s: BitRainState): Buttons => {
  const bottom = s.rows[s.rows.length - 1] ?? null;
  const danger = bottom?.kind === "glitch" ? bitrainLanes(bottom) : [];
  let target = s.player;
  for (let r = s.rows.length - 1; r >= 0; r--) {
    const row = s.rows[r];
    if (row?.kind === "left" || row?.kind === "right") {
      target = bitrainLanes(row)[0]!;
      break;
    }
  }
  if (danger.includes(target)) target = danger[0]! > 0 ? danger[0]! - 1 : danger[1]! + 1;
  return { left: target < s.player, right: target > s.player, a: false, b: false };
};

/** Walk under the lowest glitch. */
const bitrainAntibot = (s: BitRainState): Buttons => {
  let target = s.player;
  for (let r = s.rows.length - 1; r >= 0; r--) {
    const row = s.rows[r];
    if (row?.kind === "glitch") {
      target = bitrainLanes(row)[0]!;
      break;
    }
  }
  return { left: target < s.player, right: target > s.player, a: false, b: false };
};

export const CABINETS: Cabinet<any>[] = [
  {
    top: "carry",
    file: "carry/carry.v",
    regs: ["q", "l", "s", "k", "o", "npa", "d", "f"],
    budget: { nand: 250, latch: 50 },
    model: { zero: carryZero, step: carryStep, regs: carryRegs, bot: carryBot, antibot: carryAntibot } satisfies CabModel<CarryState>,
  },
  {
    top: "bitrain",
    file: "bitrain/bitrain.v",
    regs: ["H", "Lo", "P", "l", "s", "k", "o", "d", "f"],
    budget: { nand: 450, latch: 110 },
    model: { zero: bitrainZero, step: bitrainStep, regs: bitrainRegs, bot: bitrainBot, antibot: bitrainAntibot } satisfies CabModel<BitRainState>,
  },
];

export const cabinet = (top: string) => CABINETS.find((c) => c.top === top)!;

export function cabSource(cab: Cabinet): Source[] {
  const path = fileURLToPath(new URL(`../../circuits/${cab.file}`, import.meta.url));
  return [{ name: cab.file.split("/").pop()!, text: readFileSync(path, "utf8") }];
}

// ---- port values <-> model types --------------------------------------------------------------------------
export function toCabInputs(v: PortValues): CabInputs {
  return { left: !!v.left, right: !!v.right, a: !!v.a, b: !!v.b, reset: !!v.reset, seed: Number(v.seed ?? 0n) };
}
export function toPortInputs(i: CabInputs): PortValues {
  return { left: BigInt(+i.left), right: BigInt(+i.right), a: BigInt(+i.a), b: BigInt(+i.b), reset: BigInt(+i.reset), seed: BigInt(i.seed & 0xffff) };
}
export function toPortOutputs(o: CabOutputs): PortValues {
  return { frame: o.frame, score: BigInt(o.score), lives: BigInt(o.lives), over: o.over ? 1n : 0n, sfx: BigInt(o.sfx) };
}
export function fromPortOutputs(v: PortValues): CabOutputs {
  return { frame: v.frame ?? 0n, score: Number(v.score ?? 0n), lives: Number(v.lives ?? 0n), over: !!v.over, sfx: Number(v.sfx ?? 0n) };
}

/** Behavioural model over a port-level stream, in the RtlTrace shape (regs = state before each tick). */
export function runCabModel(cab: Cabinet, stream: RtlStream): RtlTrace {
  let s = cab.model.zero();
  const outputs: PortValues[] = [];
  const regs: PortValues[] = [];
  for (const v of stream.inputs) {
    const r = cab.model.step(s, toCabInputs(v));
    outputs.push(toPortOutputs(r.out));
    regs.push(cab.model.regs(s));
    s = r.next;
  }
  return { outputs, regs, finalRegs: cab.model.regs(s) };
}

// ---- netlist state bits -> Verilog registers ---------------------------------------------------------------
export type RegMap = { name: string; width: number; bits: ({ state: number } | { const: 0 | 1 })[] };

/**
 * For each register name, which state bit (LATCH index) holds each of its bits. Built from the Yosys JSON:
 * the mapper emits LATCHes in $_DFF_P_ cell order (src/map.ts), and the register's netname lists its Q nets.
 * Unlike ioMap.state names this does not depend on which alias Yosys lists first.
 */
export function regMap(c: CompileResult, names: string[]): RegMap[] {
  const mod = c.yosysJson.modules[c.top]!;
  const qIndex = new Map<number, number>();
  let i = 0;
  for (const cell of Object.values(mod.cells)) {
    if (cell.type !== "$_DFF_P_") continue;
    qIndex.set(cell.connections.Q![0] as number, i++);
  }
  if (i !== c.nState) throw new Error(`regMap: ${i} DFFs vs nState ${c.nState}`);
  return names.map((name) => {
    const nn = mod.netnames[name];
    if (!nn) throw new Error(`regMap: no netname ${name} in ${c.top}`);
    const bits = nn.bits.map((b, k) => {
      if (b === "0" || b === "1") return { const: Number(b) as 0 | 1 };
      const st = qIndex.get(b as number);
      if (st === undefined) throw new Error(`regMap: ${name}[${k}] is not a DFF output`);
      return { state: st };
    });
    return { name, width: bits.length, bits };
  });
}

export function regsOf(map: RegMap[], state: ArrayLike<number>): PortValues {
  const v: PortValues = {};
  for (const r of map) {
    let x = 0n;
    r.bits.forEach((b, k) => {
      if ("const" in b ? b.const : state[b.state]) x |= 1n << BigInt(k);
    });
    v[r.name] = x;
  }
  return v;
}

/** Run a stream on the compiled netlist (sim/), from the all-zero state. */
export function runCabNetlist(c: CompileResult, map: RegMap[], stream: RtlStream, circ: Circuit = buildCircuit(c.netlist, c.nIn, c.nOut)): NetlistTrace {
  let state: Uint8Array = new Uint8Array(c.nState);
  const outputs: PortValues[] = [];
  const regs: PortValues[] = [];
  const rows: NetlistTrace["rows"] = [];
  for (const v of stream.inputs) {
    const inBits = packInputs(c, v);
    const r = stepBits(circ, state, inBits);
    outputs.push(unpackOutputs(c, r.outputs));
    regs.push(regsOf(map, state));
    rows.push({ state, inputs: inBits, newState: r.newState, outputs: r.outputs });
    state = r.newState;
  }
  return { outputs, regs, finalRegs: regsOf(map, state), rows };
}

// ---- input streams -----------------------------------------------------------------------------------------
export type StreamKind = "random" | "sparse" | "bot" | "bot+resets" | "antibot";
export const STREAM_KINDS: StreamKind[] = ["random", "sparse", "bot", "bot+resets", "antibot"];

/**
 * Seeded CAB-1 input streams. Every stream starts with RESET=1 and a random SEED on tick 0. On every tick the
 * SEED bits are random (they must be ignored unless RESET=1). Kinds, by stream index mod 5:
 *   random      each button held with its own per-stream density in [0, 1]
 *   sparse      each button pressed with probability <= 0.15 per tick
 *   bot         the cabinet's bot (played on the behavioural model), each button flipped with p in [0, 0.08)
 *               (a quarter of bot streams have no noise at all)
 *   bot+resets  as bot, plus RESET (with a fresh SEED) with p = 0.01 per tick
 *   antibot     a player that tries to lose (reaches OVER, then keeps pressing buttons while frozen)
 * random and sparse streams also get RESET with p = 0.002 per tick.
 */
export function cabStreams(cab: Cabinet, count: number, ticks: number, seed: number): RtlStream[] {
  const r = rng(seed);
  const streams: RtlStream[] = [];
  for (let n = 0; n < count; n++) {
    const kind = STREAM_KINDS[n % STREAM_KINDS.length]!;
    const dens = [r(), r(), r(), r()].map((x) => (kind === "sparse" ? x * 0.15 : x));
    const noise = r() < 0.25 ? 0 : r() * 0.08;
    const pReset = kind === "bot+resets" ? 0.01 : kind === "random" || kind === "sparse" ? 0.002 : 0;
    let s = cab.model.zero();
    const inputs: PortValues[] = [];
    for (let t = 0; t < ticks; t++) {
      let btn: Buttons;
      if (kind === "bot" || kind === "bot+resets" || kind === "antibot") {
        const want = kind === "antibot" ? cab.model.antibot(s) : cab.model.bot(s);
        const flip = (x: boolean) => (r() < noise ? !x : x);
        btn = { left: flip(want.left), right: flip(want.right), a: flip(want.a), b: flip(want.b) };
        if (kind === "antibot" && r() < 0.3) btn = { left: r() < 0.5, right: r() < 0.5, a: r() < 0.5, b: r() < 0.5 };
      } else {
        btn = { left: r() < dens[0]!, right: r() < dens[1]!, a: r() < dens[2]!, b: r() < dens[3]! };
      }
      const i: CabInputs = { ...btn, reset: t === 0 || r() < pReset, seed: Math.floor(r() * 65536) };
      inputs.push(toPortInputs(i));
      s = cab.model.step(s, i).next;
    }
    streams.push({ inputs });
  }
  return streams;
}

/** Coverage of a model trace (tick 0, the power-on view, is skipped): highest score, whether OVER was reached, ticks spent over, resets, sfx codes seen. */
export function coverage(trace: RtlTrace, stream: RtlStream) {
  let maxScore = 0n;
  let overTicks = 0;
  const sfx = new Set<string>();
  for (const o of trace.outputs.slice(1)) {
    if (o.score! > maxScore) maxScore = o.score!;
    if (o.over) overTicks++;
    sfx.add(String(o.sfx));
  }
  const resets = stream.inputs.filter((v) => v.reset).length;
  return { maxScore: Number(maxScore), reachedOver: overTicks > 0, overTicks, resets, sfx: [...sfx].sort() };
}

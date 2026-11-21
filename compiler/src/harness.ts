/** Run port-level input streams on a compiled netlist with the reference simulator (sim/), and compare traces. */
import { buildCircuit, stepBits, type Circuit } from "../../sim/src/circuit.js";
import type { MapResult } from "./map.js";
import type { PortValues, RtlStream, RtlTrace } from "./rtl.js";

export type NetlistTrace = RtlTrace & {
  /** raw bit vectors, for fixtures: state before tick t, inputs, newState, outputs */
  rows: { state: Uint8Array; inputs: Uint8Array; newState: Uint8Array; outputs: Uint8Array }[];
};

export function circuitOf(c: Pick<MapResult, "netlist" | "nIn" | "nOut">): Circuit {
  return buildCircuit(c.netlist, c.nIn, c.nOut);
}

/** Port values → input bit vector, by the IO ordering rule (ports in order, LSB first). */
export function packInputs(c: MapResult, v: PortValues): Uint8Array {
  const bits = new Uint8Array(c.nIn);
  for (const b of c.ioMap.inputBits) bits[b.index] = Number(((v[b.port] ?? 0n) >> BigInt(b.bit)) & 1n);
  return bits;
}

export function unpackOutputs(c: MapResult, bits: ArrayLike<number>): PortValues {
  const v: PortValues = {};
  for (const p of c.ioMap.outputs) v[p.name] = 0n;
  for (const b of c.ioMap.outputBits) if (bits[b.index]) v[b.port] = v[b.port]! | (1n << BigInt(b.bit));
  return v;
}

/** State bit vector → register values, using the state names recovered from Yosys netnames. */
export function unpackState(c: MapResult, bits: ArrayLike<number>): PortValues {
  const v: PortValues = {};
  for (const s of c.ioMap.state) {
    v[s.reg] ??= 0n;
    if (bits[s.index]) v[s.reg] = v[s.reg]! | (1n << BigInt(s.bit));
  }
  return v;
}

export function registerNames(c: MapResult): string[] {
  return [...new Set(c.ioMap.state.map((s) => s.reg))];
}

export function runNetlist(c: MapResult, stream: RtlStream, circ = circuitOf(c)): NetlistTrace {
  let state: Uint8Array = new Uint8Array(c.nState);
  const outputs: PortValues[] = [];
  const regs: PortValues[] = [];
  const rows: NetlistTrace["rows"] = [];
  for (const inp of stream.inputs) {
    const inBits = packInputs(c, inp);
    const r = stepBits(circ, state, inBits);
    outputs.push(unpackOutputs(c, r.outputs));
    regs.push(unpackState(c, state));
    rows.push({ state, inputs: inBits, newState: r.newState, outputs: r.outputs });
    state = r.newState;
  }
  return { outputs, regs, finalRegs: unpackState(c, state), rows };
}

export type Mismatch = { stream: number; tick: number; what: string; expected: bigint; actual: bigint };

/** Compare two traces port by port. Registers are compared only if present in both. */
export function diffTraces(golden: RtlTrace, dut: RtlTrace, stream: number, limit = 10): Mismatch[] {
  const mm: Mismatch[] = [];
  const cmp = (tick: number, kind: string, a: PortValues, b: PortValues) => {
    for (const k of Object.keys(a)) {
      if (!(k in b)) continue;
      if (a[k] !== b[k] && mm.length < limit) mm.push({ stream, tick, what: `${kind} ${k}`, expected: a[k]!, actual: b[k]! });
    }
  };
  if (golden.outputs.length !== dut.outputs.length) throw new Error("trace length mismatch");
  for (let t = 0; t < golden.outputs.length; t++) {
    for (const k of Object.keys(golden.outputs[t]!)) if (!(k in dut.outputs[t]!)) throw new Error(`output ${k} missing in DUT trace`);
    cmp(t, "out", golden.outputs[t]!, dut.outputs[t]!);
    cmp(t, "reg", golden.regs[t]!, dut.regs[t]!);
  }
  cmp(golden.outputs.length, "final reg", golden.finalRegs, dut.finalRegs);
  return mm;
}

/** Deterministic PRNG (mulberry32). */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Random input streams. Each stream draws, per input port, a bit density p in [0,1] (so control inputs such as
 * clr/load/en are sometimes rare and sometimes constant-ish, and data inputs are sometimes near all-ones,
 * which drives saturation and carry paths). Each bit of each tick is then 1 with probability p.
 */
export function randomStreams(ports: { name: string; width: number }[], count: number, ticks: number, seed: number): RtlStream[] {
  const r = rng(seed);
  const streams: RtlStream[] = [];
  for (let s = 0; s < count; s++) {
    const dens = ports.map(() => {
      const x = r();
      return x < 0.15 ? 0.03 : x > 0.85 ? 0.97 : r();
    });
    const inputs: PortValues[] = [];
    for (let t = 0; t < ticks; t++) {
      const v: PortValues = {};
      ports.forEach((p, i) => {
        let x = 0n;
        for (let b = 0; b < p.width; b++) if (r() < dens[i]!) x |= 1n << BigInt(b);
        v[p.name] = x;
      });
      inputs.push(v);
    }
    streams.push({ inputs });
  }
  return streams;
}

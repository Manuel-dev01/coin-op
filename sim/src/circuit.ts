/**
 * Reference evaluator for TapeOut circuits. Must stay bit-exact with on-chain eval()/step();
 * see docs/NETLIST.md and sim/scripts/diff-onchain.ts for the differential tests.
 */
import { packBits, unpackBits } from "./bits.js";
import { decodeNetlist, type Element, OP_LATCH, OP_NAND, OP_REF, signalCount } from "./netlist.js";

export type CircuitInfo = { nIn: number; nOut: number; nState: number; gateCount: number };

export type Circuit = {
  info: CircuitInfo;
  elements: Element[];
  nSignals: number;
  /** state offset per element index (LATCH: its bit; REF: start of the sub-circuit's slice) */
  stateOffset: Int32Array;
  subs: (Circuit | null)[];
};

export type Resolver = (cpu: `0x${string}`, id: bigint) => Circuit;

const noRefs: Resolver = () => {
  throw new Error("circuit contains REF: a resolver is required");
};

export function buildCircuit(netlist: Uint8Array, nIn: number, nOut: number, resolve: Resolver = noRefs): Circuit {
  const elements = decodeNetlist(netlist, nIn);
  const stateOffset = new Int32Array(elements.length).fill(-1);
  const subs: (Circuit | null)[] = new Array(elements.length).fill(null);
  let nState = 0;
  let gateCount = 0; // flattened: a REF counts its target's gates (matches on-chain circuitInfo)
  elements.forEach((e, i) => {
    gateCount += 1;
    if (e.op === OP_LATCH) stateOffset[i] = nState++;
    else if (e.op === OP_REF) {
      gateCount -= 1;
      const sub = resolve(e.cpu, e.id);
      if (sub.info.nIn !== e.ins.length || sub.info.nOut !== e.nOut)
        throw new Error(`REF ${e.cpu}#${e.id}: pin mismatch ${e.ins.length}/${e.nOut} vs ${sub.info.nIn}/${sub.info.nOut}`);
      subs[i] = sub;
      stateOffset[i] = nState;
      nState += sub.info.nState;
      gateCount += sub.info.gateCount;
    }
  });
  const nSignals = signalCount(elements, nIn);
  if (nOut > nSignals - 2 - nIn) throw new Error(`nOut ${nOut} exceeds element signals`);
  return { info: { nIn, nOut, nState, gateCount }, elements, nSignals, stateOffset, subs };
}

export type StepResult = { newState: Uint8Array; outputs: Uint8Array; signals: Uint8Array };

/** One tick on unpacked bit arrays. state may be shorter than nState (missing bits read as 0). */
export function stepBits(c: Circuit, state: ArrayLike<number>, inputs: ArrayLike<number>): StepResult {
  const { nIn, nOut, nState } = c.info;
  const s = new Uint8Array(c.nSignals);
  const next = new Uint8Array(nState);
  s[1] = 1;
  for (let i = 0; i < nIn; i++) s[2 + i] = inputs[i] ? 1 : 0;
  const els = c.elements;
  for (let i = 0; i < els.length; i++) {
    const e = els[i]!;
    if (e.op === OP_NAND) s[e.out] = s[e.a]! & s[e.b]! ? 0 : 1;
    else if (e.op === OP_LATCH) s[e.out] = state[c.stateOffset[i]!] ? 1 : 0;
    else {
      const sub = c.subs[i]!;
      const off = c.stateOffset[i]!;
      const subIn = e.ins.map((w) => s[w]!);
      const subState = Array.from({ length: sub.info.nState }, (_, k) => (state[off + k] ? 1 : 0));
      const r = stepBits(sub, subState, subIn);
      next.set(r.newState, off);
      for (let k = 0; k < e.nOut; k++) s[e.out + k] = r.outputs[k]!;
    }
  }
  for (let i = 0; i < els.length; i++) {
    const e = els[i]!;
    if (e.op === OP_LATCH) next[c.stateOffset[i]!] = s[e.d]!;
  }
  return { newState: next, outputs: s.slice(c.nSignals - nOut), signals: s };
}

/** Byte-level API mirroring the processor: step(id, state, inputs) -> (newState, outputs). */
export function step(c: Circuit, state: Uint8Array, inputs: Uint8Array): { newState: Uint8Array; outputs: Uint8Array } {
  const r = stepBits(c, unpackBits(state, c.info.nState), unpackBits(inputs, c.info.nIn));
  return { newState: packBits(r.newState), outputs: packBits(r.outputs) };
}

/** Byte-level eval for combinational circuits (the chain reverts for circuits with state). */
export function evaluate(c: Circuit, inputs: Uint8Array): Uint8Array {
  if (c.info.nState > 0) throw new Error("has latch: use step");
  return step(c, new Uint8Array(0), inputs).outputs;
}

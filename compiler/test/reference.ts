/**
 * The reference circuits in circuits/lib/ and an independent behavioural model of each, written from the
 * spec comments in the .v files (not from Yosys output). A model maps (regs before the tick, inputs) to
 * (outputs this tick, regs after the tick).
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { lfsr16Ref } from "../../sim/src/spikes.js";
import type { PortValues, RtlStream, RtlTrace } from "../src/rtl.js";
import type { Source } from "../src/synth.js";

export type Model = { init: PortValues; tick: (regs: PortValues, inp: PortValues) => { out: PortValues; next: PortValues } };

export type Reference = { top: string; file: string; model: Model };

const M8 = 0xffn;

export const REFERENCES: Reference[] = [
  {
    top: "counter",
    file: "counter.v",
    model: {
      init: { cnt: 0n },
      tick: ({ cnt }, { en }) => ({ out: { q: cnt! }, next: { cnt: en ? (cnt! + 1n) & 0xfn : cnt! } }),
    },
  },
  {
    top: "lfsr16",
    file: "lfsr16.v",
    model: {
      init: { s: 0n },
      tick: ({ s }, { load, seed }) => ({ out: { state: s! }, next: { s: load ? seed! : BigInt(lfsr16Ref(Number(s!))) } }),
    },
  },
  {
    top: "score",
    file: "score.v",
    model: {
      init: { s: 0n, b: 0n },
      tick: ({ s, b }, { clr, add, delta, target }) => {
        const sum = s! + delta!;
        const sat = sum > M8 ? M8 : sum;
        return {
          out: { score: s!, best: b!, win: s! >= target! ? 1n : 0n },
          next: { s: clr ? 0n : add ? sat : s!, b: s! > b! ? s! : b! },
        };
      },
    },
  },
];

export function sourceOf(r: Reference): Source[] {
  const path = fileURLToPath(new URL(`../../circuits/lib/${r.file}`, import.meta.url));
  return [{ name: r.file, text: readFileSync(path, "utf8") }];
}

export function runModel(m: Model, stream: RtlStream): RtlTrace {
  let regs = { ...m.init };
  const outputs: PortValues[] = [];
  const regTrace: PortValues[] = [];
  for (const inp of stream.inputs) {
    const r = m.tick(regs, inp);
    outputs.push(r.out);
    regTrace.push(regs);
    regs = r.next;
  }
  return { outputs, regs: regTrace, finalRegs: regs };
}

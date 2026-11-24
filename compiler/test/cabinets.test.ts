/**
 * CAB-1 launch cabinets (circuits/carry, circuits/bitrain): compile, IO layout, parity and gameplay sanity.
 *   - netlist (sim/) == behavioural model (circuits/<cab>/model.ts): 1000 streams x 270 ticks, every output and
 *     every register, every tick
 *   - netlist == RTL reference (Yosys sat -seq on the pre-synthesis Verilog): CAB_RTL_STREAMS streams (default 2)
 *     x 270 ticks. sat -seq costs ~5 s (carry) / ~13 s (bitrain) per 270-tick stream, so the larger RTL run is
 *     scripts/cabinet-parity.ts (reports: reports/cab-parity-<cabinet>.json)
 *   - gameplay: OVER when lives run out, freeze after OVER, scoring, RESET+SEED determinism, Moore outputs
 */
import { beforeAll, describe, expect, it } from "vitest";
import { buildCircuit, stepBits, type Circuit } from "../../sim/src/circuit.js";
import { encodeNetlist, type Element } from "../../sim/src/netlist.js";
import { compileVerilog, type CompileResult } from "../src/synth.js";
import { rtlSimulate, type PortValues, type RtlStream } from "../src/rtl.js";
import { diffTraces, packInputs, rng, unpackOutputs } from "../src/harness.js";
import {
  CAB1_INPUTS,
  CAB1_OUTPUTS,
  CABINETS,
  cabSource,
  cabStreams,
  coverage,
  regMap,
  regsOf,
  runCabModel,
  runCabNetlist,
  toPortInputs,
  type CabInputs,
  type Cabinet,
  type RegMap,
} from "./cabinets.js";
import { carryLfsrStep, carryNext, carryZero } from "../../circuits/carry/model.js";
import { bitrainLfsrStep } from "../../circuits/bitrain/model.js";

const RTL_STREAMS = Number(process.env.CAB_RTL_STREAMS ?? 2);
const MODEL_STREAMS = 1000;
const TICKS = 270;

const idle: Omit<CabInputs, "reset" | "seed"> = { left: false, right: false, a: false, b: false };
const tick = (o: Partial<CabInputs> = {}): PortValues => toPortInputs({ ...idle, reset: false, seed: 0, ...o });

/** Run a port-level stream on the netlist from `state`; returns outputs per tick and the final state. */
function play(circ: Circuit, c: CompileResult, inputs: PortValues[], state: Uint8Array = new Uint8Array(c.nState)) {
  const outs: PortValues[] = [];
  const states: Uint8Array[] = [];
  for (const v of inputs) {
    const r = stepBits(circ, state, packInputs(c, v));
    states.push(state);
    outs.push(unpackOutputs(c, r.outputs));
    state = r.newState;
  }
  return { outs, states, final: state };
}

const same = (a: ArrayLike<number>, b: ArrayLike<number>) => a.length === b.length && Array.from(a).every((x, i) => x === b[i]);

for (const cab of CABINETS as Cabinet[]) {
  describe(cab.top, () => {
    let c: CompileResult;
    let circ: Circuit;
    let map: RegMap[];
    let streams: RtlStream[];
    beforeAll(async () => {
      c = await compileVerilog(cabSource(cab), cab.top);
      circ = buildCircuit(c.netlist, c.nIn, c.nOut);
      map = regMap(c, cab.regs);
      streams = cabStreams(cab, MODEL_STREAMS, TICKS, 0xcab1 + cab.top.length);
    }, 120_000);

    it("compiles to NAND/NOT/DFF only with the CAB-1 v0 IO layout (nIn 21, nOut 86)", () => {
      const types = new Set(Object.values(c.yosysJson.modules[cab.top]!.cells).map((x) => x.type));
      for (const t of types) expect(["$_NAND_", "$_NOT_", "$_DFF_P_"]).toContain(t);
      expect(c.warnings).toEqual([]);
      expect(c.nNand).toBeLessThanOrEqual(cab.budget.nand);
      expect(c.nLatch).toBeLessThanOrEqual(cab.budget.latch);
      expect([c.nIn, c.nOut]).toEqual([21, 86]);
      expect(c.ioMap.clock).toBe("clk");
      let first = 0;
      expect(c.ioMap.inputs.map((p) => [p.name, p.width, p.first])).toEqual(CAB1_INPUTS.map((p) => [p.name, p.width, (first += p.width) - p.width]));
      first = 0;
      expect(c.ioMap.outputs.map((p) => [p.name, p.width, p.first])).toEqual(CAB1_OUTPUTS.map((p) => [p.name, p.width, (first += p.width) - p.width]));
      const nSig = 2 + c.nIn + c.elements.length;
      expect(c.ioMap.outputBits.map((b) => b.signal)).toEqual(Array.from({ length: 86 }, (_, j) => nSig - 86 + j));
      expect(c.elements.some((e) => e.op === 2)).toBe(false); // no REF
      // every state bit belongs to exactly one named register
      expect(map.flatMap((r) => r.bits.filter((b) => "state" in b)).length).toBe(c.nState);
      console.log(
        `${cab.top}: ${c.nNand} NAND + ${c.nLatch} LATCH = ${c.gateCount} gates, ${c.bytes} bytes ` +
          `(budget ${cab.budget.nand} NAND / ${cab.budget.latch} LATCH; tail ${JSON.stringify(c.tail)})`,
      );
    });

    it(`netlist == behavioural model on ${MODEL_STREAMS} streams x ${TICKS} ticks (all outputs and registers, every tick)`, () => {
      const cov: ReturnType<typeof coverage>[] = [];
      const mm = streams.flatMap((s, i) => {
        const model = runCabModel(cab, s);
        cov.push(coverage(model, s));
        return diffTraces(model, runCabNetlist(c, map, s, circ), i, 3);
      });
      expect(mm).toEqual([]);
      const maxScore = Math.max(...cov.map((x) => x.maxScore));
      const overs = cov.filter((x) => x.reachedOver).length;
      const sfx = new Set(cov.flatMap((x) => x.sfx));
      console.log(`${cab.top}: coverage max score ${maxScore}, ${overs}/${MODEL_STREAMS} streams reach OVER, sfx codes ${[...sfx].sort().join(",")}`);
      expect(maxScore).toBeGreaterThanOrEqual(cab.top === "carry" ? 12 : 30); // the top speed level is exercised
      expect(overs).toBeGreaterThan(100);
      expect([...sfx].sort()).toEqual(["0", "1", "2"]);
    }, 300_000);

    it(`netlist == RTL reference (sat -seq) on ${RTL_STREAMS} streams x ${TICKS} ticks; model == RTL too`, async () => {
      const sub = streams.slice(0, RTL_STREAMS);
      const gold = await rtlSimulate(cabSource(cab), cab.top, { inputs: c.ioMap.inputs, outputs: c.ioMap.outputs, regs: cab.regs }, sub);
      expect(sub.flatMap((s, i) => diffTraces(gold[i]!, runCabNetlist(c, map, s, circ), i, 3))).toEqual([]);
      expect(sub.flatMap((s, i) => diffTraces(gold[i]!, runCabModel(cab, s), i, 3))).toEqual([]);
    }, 600_000);

    it("freeze: on every tick whose outputs show OVER=1 and RESET=0, newState == state (all 1000 streams)", () => {
      let checked = 0;
      streams.forEach((s, i) => {
        const tr = runCabNetlist(c, map, s, circ);
        tr.rows.forEach((row, t) => {
          if (!tr.outputs[t]!.over || s.inputs[t]!.reset) return;
          checked++;
          if (!same(row.newState, row.state)) expect.fail(`stream ${i} tick ${t}: state changed while OVER`);
        });
      });
      console.log(`${cab.top}: freeze checked on ${checked} over-ticks`);
      expect(checked).toBeGreaterThan(10_000);
    }, 120_000);

    it("Moore outputs: for 2000 reachable states, outputs do not depend on the tick's inputs", () => {
      const r = rng(7);
      let n = 0;
      for (const s of streams.slice(0, 40)) {
        const tr = runCabNetlist(c, map, s, circ);
        for (const row of tr.rows.slice(0, 50)) {
          const base = stepBits(circ, row.state, new Uint8Array(21)).outputs;
          const inp = Uint8Array.from({ length: 21 }, () => (r() < 0.5 ? 1 : 0));
          expect(same(stepBits(circ, row.state, inp).outputs, base)).toBe(true);
          n++;
        }
      }
      expect(n).toBe(2000);
    });

    it("RESET + SEED is deterministic from any state (200 random state vectors, 100 ticks after RESET)", () => {
      const r = rng(11);
      for (let k = 0; k < 200; k++) {
        const seed = Math.floor(r() * 65536);
        const s = streams[k]!.inputs.slice(0, 100).map((v, t) => (t === 0 ? tick({ reset: true, seed }) : { ...v, reset: 0n }));
        const ref = play(circ, c, s);
        const junk = Uint8Array.from({ length: c.nState }, () => (r() < 0.5 ? 1 : 0));
        const got = play(circ, c, s, junk);
        // tick 0 shows the junk state; from tick 1 on everything equals the run from the zero state
        for (let t = 1; t < s.length; t++) expect(got.outs[t]).toEqual(ref.outs[t]);
        expect(same(got.final, ref.final)).toBe(true);
      }
    });

    it("SEED is read only on RESET ticks; different seeds give different games", () => {
      const s = streams[2]!; // a bot stream
      const zeroed = { inputs: s.inputs.map((v) => (v.reset ? v : { ...v, seed: 0n })) };
      expect(play(circ, c, zeroed.inputs).outs).toEqual(play(circ, c, s.inputs).outs);
      const frames = new Set<string>();
      for (const seed of [1, 2, 3, 0x1234, 0xbeef]) {
        let m = cab.model.zero();
        const inp: PortValues[] = [];
        for (let t = 0; t < 270; t++) {
          const i: CabInputs = { ...(t === 0 ? idle : cab.model.bot(m)), reset: t === 0, seed };
          inp.push(toPortInputs(i));
          m = cab.model.step(m, i).next;
        }
        frames.add(play(circ, c, inp).outs.map((o) => o.frame!.toString(16)).join());
      }
      expect(frames.size).toBe(5);
    });

    it("negative control: a stuck output and a stuck latch are caught by the model", () => {
      const mutant = (i: number, patch: Partial<{ a: number; b: number; d: number }>) => {
        const els = c.elements.map((e) => ({ ...e }));
        Object.assign(els[i]!, patch);
        return { ...c, netlist: encodeNetlist(els as Element[]), elements: els as Element[] };
      };
      const scoreBit0 = c.elements.length - 86 + 64; // SCORE[0] tail cell
      const l0 = c.elements[0]! as { d: number };
      for (const bad of [mutant(scoreBit0, { a: 1, b: 1 }), mutant(0, { d: l0.d === 1 ? 0 : 1 })]) {
        const bc = buildCircuit(bad.netlist, bad.nIn, bad.nOut);
        const mm = streams.slice(0, 50).flatMap((s, i) => diffTraces(runCabModel(cab, s), runCabNetlist(bad, map, s, bc), i, 1));
        expect(mm.length).toBeGreaterThan(0);
      }
    });
  });
}

describe("gameplay (netlist on sim/)", () => {
  const compiled = new Map<string, { c: CompileResult; circ: Circuit; map: RegMap[] }>();
  beforeAll(async () => {
    for (const cab of CABINETS) {
      const c = await compileVerilog(cabSource(cab), cab.top);
      compiled.set(cab.top, { c, circ: buildCircuit(c.netlist, c.nIn, c.nOut), map: regMap(c, cab.regs) });
    }
  }, 120_000);

  it("LFSR periods: CARRY x^9+x^5+1 = 511, BIT RAIN x^16+x^14+x^13+x^11+1 = 65535", () => {
    const period = (f: (x: number) => number) => {
      let x = f(1);
      let n = 1;
      while (x !== 1) (x = f(x)), n++;
      return n;
    };
    expect(period(carryLfsrStep)).toBe(511);
    expect(period(bitrainLfsrStep)).toBe(65535);
  });

  it("CARRY: three misses end the game; LIVES 3,2,1,0; SFX 2 per miss; OVER one tick after LIVES = 0", () => {
    const { c, circ } = compiled.get("carry")!;
    // The pulse moves onto the gate on tick 1 and leaves it on tick 5 (4 ticks per step), so wait until tick 6.
    const inp = [tick({ reset: true, seed: 0x00a5 }), ...Array.from({ length: 5 }, () => tick()), tick({ a: true }), tick(), tick({ a: true }), tick(), tick({ a: true }), tick(), tick({ a: true }), tick()];
    const { outs } = play(circ, c, inp);
    // outputs of tick t show the state after tick t-1: the miss on tick 6 shows on tick 7
    expect(outs.slice(6).map((o) => Number(o.lives))).toEqual([3, 2, 2, 1, 1, 0, 0, 0]);
    expect(outs.slice(6).map((o) => Number(o.sfx))).toEqual([0, 2, 0, 2, 0, 2, 0, 0]);
    expect(outs.slice(6).map((o) => Number(o.over))).toEqual([0, 0, 0, 0, 0, 0, 1, 1]);
    expect(outs.every((o) => o.score === 0n)).toBe(true);
  });

  it("CARRY: holding A is one press (rising edge), not a press every tick", () => {
    const { c, circ } = compiled.get("carry")!;
    const inp = [tick({ reset: true, seed: 0x00a5 }), ...Array.from({ length: 60 }, () => tick({ a: true }))];
    const { outs } = play(circ, c, inp);
    const last = outs[outs.length - 1]!;
    expect(last.lives).toBe(2n); // the press on tick 1 (pulse at position 15) misses; holding costs nothing more
    expect(last.score).toBe(0n);
  });

  it("CARRY: scripted perfect play for 270 ticks (press A exactly when the pulse is on the gate)", () => {
    const { c, circ, map } = compiled.get("carry")!;
    const results: string[] = [];
    for (const seed of [0x0001, 0x00a5, 0x1234, 0xbeef]) {
      let s = carryZero();
      const inp: PortValues[] = [];
      for (let t = 0; t < 270; t++) {
        const i: CabInputs = { ...idle, reset: t === 0, seed, a: t > 0 && s.pos === 0 && s.released };
        inp.push(toPortInputs(i));
        s = carryNext(s, i);
      }
      const { outs, final } = play(circ, c, inp);
      const last = unpackOutputs(c, stepBits(circ, final, new Uint8Array(21)).outputs); // outputs of tick 270
      for (let t = 2; t < outs.length; t++) {
        const d = outs[t]!.score! - outs[t - 1]!.score!;
        expect(outs[t]!.sfx).toBe(d === 1n ? 1n : 0n); // every +1 shows SFX 1 on the same tick, and nothing else does
        expect(d === 0n || d === 1n).toBe(true);
      }
      expect(last.lives).toBe(3n);
      expect(last.over).toBe(0n);
      expect(Number(last.score)).toBeGreaterThanOrEqual(15);
      expect(regsOf(map, final).s).toBe(last.score);
      results.push(`seed 0x${seed.toString(16).padStart(4, "0")}: score ${last.score}`);
    }
    console.log(`carry perfect play, 270 ticks: ${results.join("; ")}`);
  });

  it("BIT RAIN: walking into glitches ends the game one life at a time; the bot scores", () => {
    const { c, circ } = compiled.get("bitrain")!;
    const cab = CABINETS.find((x) => x.top === "bitrain")!;
    const round = (pick: (s: any) => Omit<CabInputs, "reset" | "seed">, ticks: number) => {
      let s = cab.model.zero();
      const inp: PortValues[] = [];
      for (let t = 0; t < ticks; t++) {
        const i: CabInputs = { ...(t === 0 ? idle : pick(s)), reset: t === 0, seed: 0x2468 };
        inp.push(toPortInputs(i));
        s = cab.model.step(s, i).next;
      }
      return play(circ, c, inp).outs;
    };
    const outs = round(cab.model.antibot, 600);
    const overAt = outs.findIndex((o) => o.over === 1n);
    expect(overAt).toBeGreaterThan(0);
    const lives = outs.slice(1).map((o) => Number(o.lives));
    expect(lives.filter((x, t) => t > 0 && x !== lives[t - 1])).toEqual([2, 1, 0]);
    expect(outs[overAt - 1]!.lives).toBe(0n); // OVER follows LIVES = 0 by one tick
    expect(outs[overAt - 2]!.lives).toBe(1n);
    expect(outs.slice(1).filter((o) => o.sfx === 2n).length).toBe(3);
    const bo = round(cab.model.bot, 270);
    for (let t = 2; t < bo.length; t++) {
      const d = bo[t]!.score! - bo[t - 1]!.score!;
      expect(d === 0n || d === 1n).toBe(true);
      expect(bo[t]!.sfx === 1n).toBe(d === 1n);
    }
    console.log(`bitrain: antibot OVER at tick ${overAt}; bot score after 270 ticks ${bo[bo.length - 1]!.score}, lives ${bo[bo.length - 1]!.lives} (seed 0x2468)`);
    expect(Number(bo[bo.length - 1]!.score)).toBeGreaterThanOrEqual(10);
  });

  it("start screen (outputs of tick 1) and power-on view (outputs of tick 0 from the zero state)", () => {
    const start = (top: string) => {
      const x = compiled.get(top)!;
      return play(x.circ, x.c, [tick({ reset: true, seed: 7 }), tick()]).outs;
    };
    const rows = (frame: bigint) => Array.from({ length: 8 }, (_, r) => Array.from({ length: 8 }, (_, k) => ((frame >> BigInt(r * 8 + k)) & 1n ? "#" : ".")).join(""));
    const ca = start("carry");
    expect(rows(ca[1]!.frame!)).toEqual(["........", "##......", "#######.", "......#.", ".#....#.", ".######.", "........", "........"]); // pulse (dark) at position 15 = (3,1)
    const br = start("bitrain");
    expect(rows(br[1]!.frame!).slice(1)).toEqual([...Array(6).fill("########"), "###.####"]); // empty field, player (dark) in lane 3
    for (const o of [ca, br]) {
      expect([o[1]!.score, o[1]!.lives, o[1]!.over, o[1]!.sfx]).toEqual([0n, 3n, 0n, 0n]);
      expect([o[0]!.score, o[0]!.lives, o[0]!.over]).toEqual([0n, 3n, 0n]); // power-on: not OVER
    }
    expect([ca[0]!.sfx, br[0]!.sfx]).toEqual([3n, 0n]); // CARRY stores SFX inverted, so its power-on view shows 3
  });
});

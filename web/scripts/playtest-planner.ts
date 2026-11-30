/**
 * BIT RAIN: does skill pay, and are deaths avoidable? A planner that looks `depth` ticks ahead on the real chip
 * (every button sequence, 3^depth), keeping lives first and score second. A person sees the falling rows, so this is
 * "a player who reads the field perfectly a short way ahead", not a person.
 *   tsx scripts/playtest-planner.ts [seeds=200] [depth=4] [rngSeed=1]
 */
import { stepBits, type Circuit } from "@coin-op/sim";
import bitRainJson from "../src/cabinets/bit-rain.json";
import { BTN, decodeOutputs, encodeInputs } from "../src/engine/cab1";
import { circuitFor, normalizeCabinet } from "../src/engine/cabinet";
import { Machine } from "../src/engine/machine";

const N = Number(process.argv[2] ?? 200);
const DEPTH = Number(process.argv[3] ?? 4);
const RNG_SEED = Number(process.argv[4] ?? 1);
const def = normalizeCabinet(bitRainJson, "bit-rain");
const c: Circuit = circuitFor(def);
const ACTS = [0, BTN.LEFT, BTN.RIGHT];
const INPUTS = ACTS.map((b) => encodeInputs(b, false));

function best(state: Uint8Array, d: number): number {
  let top = -Infinity;
  for (const inp of INPUTS) {
    const r = stepBits(c, state, inp);
    const o = decodeOutputs(r.outputs);
    const v = o.over ? -1e6 + o.score : d <= 1 ? o.lives * 1000 + o.score : best(r.newState, d - 1);
    if (v > top) top = v;
  }
  return top;
}

function mulberry32(a: number) {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = mulberry32(RNG_SEED);
const seeds = Array.from({ length: N }, () => Math.floor(rng() * 65536));
const runs: { seed: number; score: number; over: boolean; ticks: number; livesLost: number }[] = [];
for (const seed of seeds) {
  const m = new Machine(c, def.maxTicks, seed);
  while (!m.finished) {
    let bi = 0, bv = -Infinity;
    ACTS.forEach((_, i) => {
      const r = stepBits(c, m.state, INPUTS[i]!);
      const o = decodeOutputs(r.outputs);
      const v = o.over ? -1e6 + o.score : DEPTH <= 1 ? o.lives * 1000 + o.score : best(r.newState, DEPTH - 1);
      if (v > bv) (bv = v), (bi = i);
    });
    m.tick(ACTS[bi]!);
  }
  runs.push({ seed, score: m.score, over: m.out.over, ticks: m.log.length, livesLost: 3 - m.out.lives });
}
const s = runs.map((r) => r.score).sort((a, b) => a - b);
const q = (f: number) => s[Math.min(s.length - 1, Math.floor(f * s.length))];
const lost = [0, 1, 2, 3].map((k) => runs.filter((r) => r.livesLost === k).length);
console.log(JSON.stringify({ player: `planner depth ${DEPTH}`, rngSeed: RNG_SEED, runs: N, mean: +(s.reduce((a, b) => a + b, 0) / N).toFixed(1),
  p10: q(0.1), median: q(0.5), p90: q(0.9), max: s[N - 1], gameOverPct: +((100 * runs.filter((r) => r.over).length) / N).toFixed(1),
  runsByLivesLost: { none: lost[0], one: lost[1], two: lost[2], three: lost[3] },
  worstSeeds: [...runs].sort((a, b) => a.score - b.score).slice(0, 5) }));

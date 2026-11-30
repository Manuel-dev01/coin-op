/**
 * Automated playtest on the real chips (bit-exact simulator, the same Machine the browser uses). Seeded and
 * reproducible:  tsx scripts/playtest.ts [bitRainSeeds=1000] [rngSeed=1]
 *
 * Players are models, not people. What each one is:
 * - BIT RAIN "human" tiers: the landing's frame bot (it reads the 8x8 screen like a person) seeing the screen
 *   `delay` ticks late (1 tick = 167 ms), and pressing a random button instead with probability `err`.
 * - CARRY "human" tiers: aim at the middle of the next scoring window (found by simulating ahead), with timing
 *   error round(N(0, sigma)) ticks. sigma 0.3 tick = 50 ms.
 * - Cheap strategies a player could try without skill (idle, hold one side, mash a rhythm).
 * CARRY uses all 512 distinct games (SEED[8:0]); BIT RAIN uses random seeds.
 */
import { stepBits, type Circuit } from "@coin-op/sim";
import bitRainJson from "../src/cabinets/bit-rain.json";
import carryJson from "../src/cabinets/carry.json";
import { bitRainBot } from "../src/engine/bots";
import { BTN, decodeOutputs, encodeInputs, type Buttons } from "../src/engine/cab1";
import { circuitFor, normalizeCabinet } from "../src/engine/cabinet";
import { Machine } from "../src/engine/machine";

const N_BR = Number(process.argv[2] ?? 1000);
const RNG_SEED = Number(process.argv[3] ?? 1);
const MAX = 270;
const EARLY = 60; // 10 s at 6 Hz

function mulberry32(a: number) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());

type Run = { score: number; over: boolean; ticks: number };
type Player = (m: Machine, r: () => number) => Buttons;

function play(c: Circuit, seed: number, p: Player, r: () => number): Run {
  const m = new Machine(c, MAX, seed);
  while (!m.finished) m.tick(p(m, r));
  return { score: m.score, over: m.out.over, ticks: m.log.length };
}

const q = (xs: number[], f: number) => xs[Math.min(xs.length - 1, Math.floor(f * xs.length))]!;
function summarize(name: string, runs: Run[]) {
  const s = runs.map((x) => x.score).sort((a, b) => a - b);
  const mean = s.reduce((a, b) => a + b, 0) / s.length;
  const over = runs.filter((x) => x.over).length / runs.length;
  const early = runs.filter((x) => x.over && x.ticks <= EARLY).length / runs.length;
  const secs = runs.reduce((a, x) => a + x.ticks, 0) / runs.length / 6;
  return { player: name, runs: runs.length, mean: +mean.toFixed(1), p10: q(s, 0.1), median: q(s, 0.5), p90: q(s, 0.9), max: s[s.length - 1],
    zeroPct: +((100 * s.filter((x) => x === 0).length) / s.length).toFixed(1), gameOverPct: +(100 * over).toFixed(1),
    deadIn10sPct: +(100 * early).toFixed(1), avgSeconds: +secs.toFixed(1) };
}

// ---------------------------------------------------------------- BIT RAIN
const br = normalizeCabinet(bitRainJson, "bit-rain");
const brc = circuitFor(br);
function brHuman(delay: number, err: number): Player {
  const frames: Uint8Array[] = [];
  return (m, r) => {
    if (m.log.length === 0) frames.length = 0;
    frames.push(m.out.frame);
    const seen = frames[Math.max(0, frames.length - 1 - delay)]!;
    if (r() < err) return [0, BTN.LEFT, BTN.RIGHT][Math.floor(r() * 3)]!;
    return bitRainBot(seen, true, r);
  };
}
const brPlayers: [string, Player][] = [
  ["bot: sees instantly, 2% slips", brHuman(0, 0.02)],
  ["good: 167 ms late, 5% slips", brHuman(1, 0.05)],
  ["casual: 167 ms late, 15% slips", brHuman(1, 0.15)],
  ["novice: 333 ms late, 25% slips", brHuman(2, 0.25)],
  ["cheap: idle", () => 0],
  ["cheap: hold LEFT", () => BTN.LEFT],
  ["cheap: hold RIGHT", () => BTN.RIGHT],
  ["cheap: sweep L/R every 7 ticks", (m) => (Math.floor(m.log.length / 7) % 2 ? BTN.RIGHT : BTN.LEFT)],
  ["cheap: random buttons", (_m, r) => [0, BTN.LEFT, BTN.RIGHT][Math.floor(r() * 3)]!],
];

// ---------------------------------------------------------------- CARRY
const ca = normalizeCabinet(carryJson, "carry");
const cac = circuitFor(ca);
const scoreAfterPress = (c: Circuit, state: Uint8Array, press: boolean) => {
  const s1 = stepBits(c, state, encodeInputs(press ? BTN.A : 0, false));
  const s2 = stepBits(c, s1.newState, encodeInputs(0, false));
  return decodeOutputs(s2.outputs).score;
};
/** Ticks from now (0 = this tick) at which pressing A scores, assuming no press before; first window only. */
function nextWindow(c: Circuit, state0: Uint8Array, lastPressed: boolean): number[] {
  const win: number[] = [];
  let st = state0;
  for (let k = 0; k < 24; k++) {
    if (!(k === 0 && lastPressed) && scoreAfterPress(c, st, true) > scoreAfterPress(c, st, false)) win.push(k);
    else if (win.length) break;
    st = stepBits(c, st, encodeInputs(0, false)).newState;
  }
  return win;
}
function caHuman(sigma: number): Player {
  let target = -1; // absolute gameplay tick index at which to press
  return (m, r) => {
    const t = m.log.length;
    if (t === 0) target = -1;
    const last = t > 0 && !!(m.log[t - 1]! & BTN.A);
    if (target < t) {
      const w = nextWindow(cac, m.state, last);
      if (!w.length) return 0;
      const mid = w[Math.floor((w.length - 1) / 2)]!;
      target = t + Math.max(0, mid + Math.round(gauss(r) * sigma));
    }
    if (t === target && !last) {
      target = -1;
      return BTN.A;
    }
    return 0;
  };
}
const caPlayers: [string, Player][] = [
  ["bot: perfect timing", caHuman(0)],
  ["sharp: ±50 ms (sigma 0.3 tick)", caHuman(0.3)],
  ["good: ±83 ms (sigma 0.5 tick)", caHuman(0.5)],
  ["casual: ±133 ms (sigma 0.8 tick)", caHuman(0.8)],
  ["novice: ±200 ms (sigma 1.2 ticks)", caHuman(1.2)],
  ["cheap: idle", () => 0],
  ...[2, 3, 4, 5, 6, 8].map((n): [string, Player] => [`cheap: tap A every ${n} ticks`, (m) => (m.log.length % n === 0 ? BTN.A : 0)]),
  ["cheap: random taps (1 in 4 ticks)", (_m, r) => (r() < 0.25 ? BTN.A : 0)],
];

// ---------------------------------------------------------------- run
const rng = mulberry32(RNG_SEED);
const brSeeds = Array.from({ length: N_BR }, () => Math.floor(rng() * 65536));
const caSeeds = Array.from({ length: 512 }, (_, i) => i);
const out: Record<string, unknown> = { rngSeed: RNG_SEED, maxTicks: MAX, bitRain: [], carry: [] };
for (const [name, p] of brPlayers) {
  const r = mulberry32(RNG_SEED * 7919 + name.length);
  (out.bitRain as unknown[]).push(summarize(name, brSeeds.map((s) => play(brc, s, p, r))));
  console.error("bit rain", name, "done");
}
for (const [name, p] of caPlayers) {
  const r = mulberry32(RNG_SEED * 104729 + name.length);
  (out.carry as unknown[]).push(summarize(name, caSeeds.map((s) => play(cac, s, p, r))));
  console.error("carry", name, "done");
}
// Weak seeds a tournament could draw (Cab1.seedFor is a uniform u16): CARRY SEED[8:0] = 0, BIT RAIN SEED = 1.
const weak = {
  carrySeed0_perfect: play(cac, 0, caHuman(0), mulberry32(1)),
  carrySeed0_chance: "1/512 per tournament",
  bitRainSeed1_bot: play(brc, 1, brHuman(0, 0), mulberry32(1)),
  bitRainSeed1_chance: "1/65536 per tournament",
};
out.weakSeeds = weak;
console.log(JSON.stringify(out, null, 2));

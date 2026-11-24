/** Test helper: the two real chips (contracts/test/fixtures/cab-*.json), honest runs, and one forgery per verdict. */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildCircuit, hexToBytes, packBits, stepBits, type Circuit } from "@coin-op/sim";
import { decodeOutputs, encodeInputs } from "@coin-op/engine/cab1";
import { buildRun, type Run } from "@coin-op/engine/claim";
import { packInputLog, unpackInputLog } from "@coin-op/engine/replay";
import { bytesToHex, keccak256, type Hex } from "viem";

/** Walks up to the repository, so copies of this file (scripts/mutants.ts) find the fixtures too. */
function fixtures(dir = dirname(fileURLToPath(import.meta.url))): string {
  const d = join(dir, "contracts", "test", "fixtures");
  if (existsSync(d)) return d;
  if (dirname(dir) === dir) throw new Error("contracts/test/fixtures not found");
  return fixtures(dirname(dir));
}
const fixture = (f: string) => JSON.parse(readFileSync(join(fixtures(), f), "utf8"));

export const CHIPS = ["carry", "bitrain"] as const;
export type Chip = (typeof CHIPS)[number];
export type FixtureRound = { seed: number; nTicks: number; replay: Hex };

const load = (f: string) => {
  const j = fixture(f);
  return { json: j, netlist: j.netlist as Hex, circuit: buildCircuit(hexToBytes(j.netlist), 21, 86), rounds: j.rounds as FixtureRound[] };
};
export const chips: Record<Chip, ReturnType<typeof load>> = { carry: load("cab-carry.json"), bitrain: load("cab-bitrain.json") };
export const tap = () => fixture("mock-cab1-tap.json");

/** Small deterministic PRNG (mulberry32). */
export function rng(a: number): () => number {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randomLog(seed: number, n: number): number[] {
  const r = rng(seed);
  const p = 0.03 + 0.3 * r(); // how busy this player is
  const quits = r() < 0.6 ? 20 + Math.floor(r() * 200) : n; // some stop touching the buttons, and die
  return Array.from({ length: n }, (_, t) => t >= quits ? 0 : (r() < p ? 1 : 0) | (r() < p ? 2 : 0) | (r() < p ? 4 : 0) | (r() < 0.05 ? 8 : 0));
}

/** Best of `tries` random games: a real, honest run with some score. `dies`: it must end by OVER, with room on both sides. */
export function honestRun(c: Circuit, maxTicks: number, seed: number, opts: { tries?: number; from?: number; dies?: boolean } = {}): Run {
  let best: Run | null = null;
  for (let i = 0, found = 0; i < (opts.tries ?? 1500) && found < 40; i++) {
    const run = buildRun(c, maxTicks, seed, randomLog((opts.from ?? 0) * 100_003 + i, maxTicks));
    if (opts.dies && (run.nTicks < 35 || run.nTicks > maxTicks - 10 || run.score === 0)) continue;
    found++;
    if (!best || run.score > best.score) best = run;
  }
  if (!best) throw new Error("no suitable random game found");
  return best;
}

/** Execute exactly `nTicks` gameplay ticks, past OVER if need be, and claim whatever comes out. */
export function asExecuted(c: Circuit, seed: number, log: readonly number[], nTicks: number): Run {
  let state: Uint8Array = new Uint8Array(c.info.nState);
  const checkpoints: Hex[] = [];
  let score = 0;
  for (let t = 0; t <= nTicks; t++) {
    const r = stepBits(c, state, t === 0 ? encodeInputs(0, true, seed) : encodeInputs(log[t - 1] ?? 0, false));
    state = r.newState;
    score = decodeOutputs(r.outputs).score;
    if ((t + 1) % 30 === 0 || t === nTicks) checkpoints.push(keccak256(packBits(state)));
  }
  return { score, nTicks, inputsPacked: bytesToHex(packInputLog(Array.from({ length: nTicks }, (_, i) => log[i] ?? 0))), checkpoints };
}

export const logOf = (r: Run) => unpackInputLog(hexToBytes(r.inputsPacked), r.nTicks);

export type Forgery = "BadCheckpoint" | "EarlyOver" | "NotOver" | "WrongScore";

/** A fabricated claim that must be refuted with exactly this verdict. `run` must be honest and end by OVER. */
export function forge(c: Circuit, seed: number, run: Run, kind: Forgery): Run {
  const log = logOf(run);
  if (kind === "WrongScore") return { ...run, score: run.score + 500 };
  if (kind === "EarlyOver") return asExecuted(c, seed, log, run.nTicks + 7);
  if (kind === "NotOver") return asExecuted(c, seed, log, run.nTicks - 5);
  // The usual fabrication: from chunk 1 on, hashes of states the circuit never had, and any score.
  return { ...run, score: 60_000, checkpoints: run.checkpoints.map((h, i) => (i === 0 ? h : keccak256(h))) };
}

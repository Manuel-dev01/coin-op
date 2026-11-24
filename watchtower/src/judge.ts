/**
 * The simulator-side judge: ReplayVerifier.judgeChunk for every chunk of a claim, on the bit-exact simulator.
 * Pure: no network. Ticks after OVER are executed like on-chain (the contract always runs the whole chunk), so this
 * cannot be web/src/engine/machine.ts, which stops at OVER. `selfCheck` compares the two where both apply.
 */
import { hexToBytes, packBits, stepBits, type Circuit } from "@coin-op/sim";
import { CAB1, decodeOutputs, encodeInputs } from "@coin-op/engine/cab1";
import { buildRun, CHUNK_TICKS } from "@coin-op/engine/claim";
import { unpackInputLog } from "@coin-op/engine/replay";
import { bytesToHex, encodeAbiParameters, keccak256, type Hex } from "viem";
import type { Verdict } from "./abi";

export { CHUNK_TICKS };

export type Claimed = { score: number; nTicks: number; inputsPacked: Hex; checkpoints: readonly Hex[] };
export type RoundParams = { seed: number; maxTicks: number; nState: number };

export type Judgement = {
  verdict: Verdict;
  /** first chunk whose recomputation disagrees with the claim (bad claims only) */
  badChunk: number | null;
  /** canonical state at the start of `badChunk`: what challenge() needs */
  stateAtChunkStart: Hex | null;
  chunks: number;
  /** SCORE at tick nTicks; null if the replay was not run that far */
  score: number | null;
  /** canonical state at the start of each chunk that was run, then the state after the last one */
  states: Hex[];
};

export class MalformedClaim extends Error {}

export const chunkCount = (nTicks: number) => Math.ceil((nTicks + 1) / CHUNK_TICKS);

/** [from, n) of chunk j, as ReplayVerifier._runRoundChunk */
export function chunkRange(nTicks: number, j: number): { from: number; n: number } {
  const from = j * CHUNK_TICKS;
  return { from, n: Math.min(CHUNK_TICKS, nTicks + 1 - from) };
}

/** TournamentHub's Claim.commitment */
export const commitmentOf = (inputsPacked: Hex, checkpoints: readonly Hex[]): Hex =>
  keccak256(encodeAbiParameters([{ type: "bytes" }, { type: "bytes32[]" }], [inputsPacked, checkpoints]));

/** Cab1.zeroState: the implicit start of chunk 0 */
export const zeroState = (nState: number): Hex => bytesToHex(new Uint8Array(Math.ceil(nState / 8)));

/** Shape rules the hub enforces at reveal and the verifier again at challenge. A claim that breaks them cannot be judged. */
export function checkShape(c: Claimed, r: RoundParams): number[] {
  if (!Number.isInteger(c.nTicks) || c.nTicks < 1 || c.nTicks > r.maxTicks) throw new MalformedClaim(`nTicks ${c.nTicks} not in [1, ${r.maxTicks}]`);
  const bytes = hexToBytes(c.inputsPacked);
  const len = Math.ceil(c.nTicks / 2);
  if (bytes.length !== len) throw new MalformedClaim(`replay has ${bytes.length} bytes, ${c.nTicks} ticks need ${len}`);
  if (c.nTicks & 1 && bytes[len - 1]! >> 4) throw new MalformedClaim("non-zero padding nibble in the replay");
  if (c.checkpoints.length !== chunkCount(c.nTicks)) throw new MalformedClaim(`${c.checkpoints.length} checkpoints, expected ${chunkCount(c.nTicks)}`);
  return unpackInputLog(bytes, c.nTicks);
}

/** Judge a claim. Stops at the first bad chunk, like a challenger would. */
export function judgeSim(circuit: Circuit, c: Claimed, r: RoundParams): Judgement {
  if (circuit.info.nIn !== CAB1.nIn || circuit.info.nOut !== CAB1.nOut || circuit.info.nState !== r.nState)
    throw new MalformedClaim(`circuit is ${circuit.info.nIn}/${circuit.info.nOut}/${circuit.info.nState}, the round says nState ${r.nState}`);
  const log = checkShape(c, r);
  const chunks = chunkCount(c.nTicks);
  let state: Uint8Array = new Uint8Array(r.nState);
  const states: Hex[] = [bytesToHex(packBits(state))];
  const bad = (verdict: Verdict, j: number, score: number | null): Judgement => ({
    verdict, badChunk: j, stateAtChunkStart: states[j]!, chunks, score, states,
  });
  for (let j = 0; j < chunks; j++) {
    const { from, n } = chunkRange(c.nTicks, j);
    let overTick = 0;
    let out = decodeOutputs(new Uint8Array(CAB1.nOut));
    for (let t = from; t < from + n; t++) {
      const step = stepBits(circuit, state, t === 0 ? encodeInputs(0, true, r.seed) : encodeInputs(log[t - 1]!, false));
      state = step.newState;
      out = decodeOutputs(step.outputs);
      if (!overTick && t >= 1 && out.over) overTick = t;
    }
    const packed = packBits(state);
    states.push(bytesToHex(packed));
    const last = j === chunks - 1;
    const score = last ? out.score : null;
    if (keccak256(packed) !== c.checkpoints[j]!.toLowerCase()) return bad("BadCheckpoint", j, score);
    if (overTick && overTick < c.nTicks) return bad("EarlyOver", j, score);
    if (last) {
      if (c.nTicks < r.maxTicks && !out.over) return bad("NotOver", j, score);
      if (out.score !== c.score) return bad("WrongScore", j, score);
    }
  }
  return { verdict: "Holds", badChunk: null, stateAtChunkStart: null, chunks, score: c.score, states };
}

/**
 * Second opinion from the web engine (web/src/engine/claim.ts buildRun, the code that builds players' claims).
 * Returns a description of the difference, or null when it agrees with `judged`.
 */
export function selfCheck(circuit: Circuit, c: Claimed, r: RoundParams, judged: Verdict): string | null {
  let equal = false;
  try {
    const run = buildRun(circuit, r.maxTicks, r.seed, checkShape(c, r));
    equal =
      run.score === c.score &&
      run.nTicks === c.nTicks &&
      run.inputsPacked.toLowerCase() === c.inputsPacked.toLowerCase() &&
      run.checkpoints.length === c.checkpoints.length &&
      run.checkpoints.every((h, i) => h === c.checkpoints[i]!.toLowerCase());
  } catch {
    equal = false; // the round does not finish within nTicks: not a claim the web engine would build
  }
  if (equal === (judged === "Holds")) return null;
  return equal ? `the web engine rebuilds exactly this claim, but the judge says ${judged}` : "the judge says Holds, but the web engine builds a different claim";
}

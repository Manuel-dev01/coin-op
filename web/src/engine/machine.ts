/**
 * One CAB-1 round on the reference simulator. Used both for live play and for replays, so a recorded run and
 * its re-execution share every line of code. Rules (docs/SPEC.md §4):
 *   tick 0 = RESET with SEED; then up to maxTicks gameplay ticks with 4 button bits each;
 *   score = SCORE at the first gameplay tick whose OVER = 1, else SCORE at gameplay tick maxTicks.
 * Same conventions as contracts/src/Cab1.sol (inputsAt, FIRST_SCORED_TICK); keep them in sync.
 */
import { stepBits, type Circuit } from "@coin-op/sim";
import { decodeOutputs, encodeInputs, type Buttons, type Cab1Out } from "./cab1";

export type TickRecord = {
  /** 0 = reset tick */
  tick: number;
  stateBefore: Uint8Array;
  inputs: Uint8Array;
  out: Cab1Out;
};

export class Machine {
  readonly seed: number;
  /** gameplay button nibbles, one per gameplay tick (tick 1..n); the reset tick is not in the log */
  readonly log: Buttons[] = [];
  state: Uint8Array<ArrayBufferLike>;
  out: Cab1Out;
  /** number of ticks executed including the reset tick */
  ticks = 0;
  finished = false;
  /** last tick's full signal vector (for the die shot) */
  signals: Uint8Array;
  /** per-tick records (only when keepHistory) */
  readonly history: TickRecord[] = [];
  private lastSignals: Uint8Array = new Uint8Array(0);

  constructor(readonly circuit: Circuit, readonly maxTicks: number, seed: number, private readonly keepHistory = false) {
    this.seed = seed & 0xffff;
    this.state = new Uint8Array(circuit.info.nState);
    const r = this.exec(encodeInputs(0, true, this.seed));
    this.out = r;
    this.signals = this.lastSignals;
    // The RESET tick's OVER/SCORE are never scored (contracts/src/Cab1.sol FIRST_SCORED_TICK = 1).
  }

  private exec(inputs: Uint8Array): Cab1Out {
    const before = this.state;
    const r = stepBits(this.circuit, before, inputs);
    this.state = r.newState;
    this.lastSignals = r.signals;
    const out = decodeOutputs(r.outputs);
    if (this.keepHistory) this.history.push({ tick: this.ticks, stateBefore: before, inputs, out });
    this.ticks++;
    return out;
  }

  /** Run one gameplay tick. No-op (returns the final outputs) once the round has finished. */
  tick(buttons: Buttons): Cab1Out {
    if (this.finished) return this.out;
    const b = buttons & 0xf;
    this.log.push(b);
    this.out = this.exec(encodeInputs(b, false));
    this.signals = this.lastSignals;
    if (this.out.over || this.log.length >= this.maxTicks) this.finished = true;
    return this.out;
  }

  get score(): number {
    return this.out.score;
  }
}

export type RunResult = { score: number; over: boolean; ticks: number; finalState: Uint8Array; history: TickRecord[] };

/** Deterministically re-run (seed, input log). Inputs after the round ended are ignored, as the verifier must. */
export function runReplay(circuit: Circuit, maxTicks: number, seed: number, log: ArrayLike<number>, keepHistory = true): RunResult {
  const m = new Machine(circuit, maxTicks, seed, keepHistory);
  for (let i = 0; i < log.length && !m.finished; i++) m.tick(log[i]!);
  return { score: m.score, over: m.out.over, ticks: m.log.length, finalState: m.state, history: m.history };
}

/** Full signal vector of one recorded tick (cheap: one stepBits). Drives the die shot. */
export function signalsAt(circuit: Circuit, rec: TickRecord): Uint8Array {
  return stepBits(circuit, rec.stateBefore, rec.inputs).signals;
}

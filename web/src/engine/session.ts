/**
 * PlaySession: framework-free controller for one cabinet screen. Owns the Machine (simulator), the input
 * latch, the fixed-timestep loop and the SFX synth. The UI subscribes to tick snapshots and supplies a draw
 * callback for each animation frame.
 */
import type { Circuit } from "@coin-op/sim";
import type { Cab1Out } from "./cab1";
import type { CabinetDef } from "./cabinet";
import { InputLatch } from "./input";
import { startLoop, type LoopHandle } from "./loop";
import { Machine } from "./machine";
import { packInputLog, replayToFragment } from "./replay";
import { Sfx } from "./sfx";

export type Phase = "ready" | "playing" | "over";

export type Snapshot = {
  phase: Phase;
  seed: number;
  /** gameplay ticks executed so far */
  tick: number;
  out: Cab1Out;
  /** true if the round ended because maxTicks was reached rather than OVER */
  timeUp: boolean;
  log: readonly number[];
};

export function randomSeed(): number {
  const a = new Uint16Array(1);
  crypto.getRandomValues(a);
  return a[0]!;
}

export function parseSeed(s: string | null | undefined): number | null {
  if (s == null || s === "") return null;
  const v = /^0x/i.test(s) ? parseInt(s, 16) : Number(s);
  return Number.isInteger(v) && v >= 0 && v <= 0xffff ? v : null;
}

export class PlaySession {
  readonly latch = new InputLatch();
  readonly sfx = new Sfx();
  private machine: Machine;
  private loop: LoopHandle | null = null;
  private phase: Phase = "ready";
  private listeners = new Set<(s: Snapshot) => void>();
  /** called every animation frame while playing, and once per state change */
  onDraw: ((out: Cab1Out, alpha: number) => void) | null = null;

  constructor(readonly def: CabinetDef, readonly circuit: Circuit, seed: number) {
    this.machine = new Machine(circuit, def.maxTicks, seed);
  }

  snapshot(): Snapshot {
    const m = this.machine;
    return { phase: this.phase, seed: m.seed, tick: m.log.length, out: m.out, timeUp: m.finished && !m.out.over, log: m.log };
  }

  subscribe(fn: (s: Snapshot) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit() {
    const s = this.snapshot();
    for (const fn of this.listeners) fn(s);
    this.onDraw?.(s.out, 0);
  }

  /** Reset the chip with `seed` (tick 0) and wait for start(). */
  load(seed: number) {
    this.stopLoop();
    this.machine = new Machine(this.circuit, this.def.maxTicks, seed);
    this.phase = "ready";
    this.latch.clear();
    this.emit();
  }

  start() {
    if (this.phase === "over") this.load(this.machine.seed);
    this.sfx.unlock();
    this.phase = "playing";
    this.latch.clear();
    this.emit();
    this.loop = startLoop({
      hz: this.def.tickHz,
      onTick: () => {
        const out = this.machine.tick(this.latch.sample());
        if (out.sfx) this.sfx.play(out.sfx);
        if (this.machine.finished) {
          this.phase = "over";
          this.loop = null;
          this.emit();
          return false;
        }
        this.emit();
      },
      onFrame: (alpha) => this.onDraw?.(this.machine.out, alpha),
    });
  }

  private stopLoop() {
    this.loop?.stop();
    this.loop = null;
  }

  dispose() {
    this.stopLoop();
    this.listeners.clear();
    this.onDraw = null;
  }

  get seed() {
    return this.machine.seed;
  }
  get packedLog(): Uint8Array {
    return packInputLog(this.machine.log);
  }
  get replayFragment(): string {
    return replayToFragment({ seed: this.machine.seed, log: [...this.machine.log] });
  }
}

/**
 * Tiny WebAudio synth driven by the chip's 3-bit SFX output. Code 0 = silence; 1..7 map to fixed blips.
 * The meaning of each code is the cabinet's choice; the synth only guarantees distinct, short sounds.
 * The AudioContext is created lazily on the first user gesture (required by mobile browsers incl. in-app ones).
 */
type Voice = { f0: number; f1: number; dur: number; type: OscillatorType; gain: number };

export const SFX_VOICES: Record<number, Voice> = {
  1: { f0: 880, f1: 1320, dur: 0.09, type: "square", gain: 0.12 }, // up-blip
  2: { f0: 330, f1: 110, dur: 0.22, type: "sawtooth", gain: 0.12 }, // down-sweep
  3: { f0: 440, f1: 55, dur: 0.6, type: "square", gain: 0.14 }, // long fall
  4: { f0: 220, f1: 220, dur: 0.04, type: "triangle", gain: 0.1 }, // tick
  5: { f0: 660, f1: 990, dur: 0.15, type: "triangle", gain: 0.12 },
  6: { f0: 523, f1: 1046, dur: 0.3, type: "square", gain: 0.1 },
  7: { f0: 1200, f1: 600, dur: 0.12, type: "sawtooth", gain: 0.08 },
};

export class Sfx {
  private ctx: AudioContext | null = null;
  muted = false;

  /** Call from a user-gesture handler (pointerdown/keydown). Safe to call repeatedly. */
  unlock() {
    try {
      if (!this.ctx) {
        const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AC) return;
        this.ctx = new AC();
      }
      if (this.ctx.state === "suspended") void this.ctx.resume();
    } catch {
      this.ctx = null;
    }
  }

  play(code: number) {
    const v = SFX_VOICES[code & 7];
    const ctx = this.ctx;
    if (!v || !ctx || this.muted || ctx.state !== "running") return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = v.type;
    osc.frequency.setValueAtTime(v.f0, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(1, v.f1), t + v.dur);
    g.gain.setValueAtTime(v.gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + v.dur);
    osc.connect(g).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + v.dur + 0.02);
  }
}

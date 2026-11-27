/**
 * Autoplay for the landing and the attract screens. A bot only presses buttons; every frame, score and SFX bit comes
 * from the real chip. BIT RAIN's bot reads the frame (what a person sees); CARRY's looks one tick ahead with stepBits.
 */
import { stepBits, type Circuit } from "@coin-op/sim";
import { BTN, decodeOutputs, encodeInputs, type Buttons } from "./cab1";
import type { Machine } from "./machine";

/** Where objects are: BIT RAIN is reverse video, so an object is an unlit cell. */
const obj = (frame: ArrayLike<number>, invert: boolean, x: number, y: number) => (frame[y * 8 + x] ? 1 : 0) !== (invert ? 1 : 0);

/** The player's lane (row 7), or 3. */
export function bitRainPlayer(frame: ArrayLike<number>, invert = true): number {
  for (let x = 0; x < 8; x++) if (obj(frame, invert, x, 7)) return x;
  return 3;
}

/** Steer under the lowest single bit; step out from under a glitch pair (lanes 2p, 2p+1) that is about to land. */
export function bitRainBot(frame: ArrayLike<number>, invert = true, rnd: () => number = Math.random): Buttons {
  const px = bitRainPlayer(frame, invert);
  const dir = (d: number) => (d < 0 ? BTN.LEFT : d > 0 ? BTN.RIGHT : 0);
  for (let y = 6; y >= 1; y--) {
    const lanes = [0, 1, 2, 3, 4, 5, 6, 7].filter((x) => obj(frame, invert, x, y));
    if (!lanes.length) continue;
    const pair = lanes.length >= 2 && lanes[0]! % 2 === 0 && lanes[1] === lanes[0]! + 1;
    if (pair) {
      if (y >= 4 && (px === lanes[0] || px === lanes[1])) return dir(px < 4 ? 1 : -1);
      continue;
    }
    if (rnd() < 0.12) return 0;
    return dir(Math.sign(lanes[0]! - px));
  }
  return 0;
}

/** Press A when that scores on the next tick (SCORE is registered), never twice in a row (A is edge-triggered). */
export function lookaheadBot(m: Machine, circuit: Circuit, button: Buttons = BTN.A): Buttons {
  if (m.log.length && m.log[m.log.length - 1]! & button) return 0;
  const after = (b: Buttons) => {
    const s1 = stepBits(circuit, m.state, encodeInputs(b, false));
    const s2 = stepBits(circuit, s1.newState, encodeInputs(0, false));
    return decodeOutputs(s2.outputs).score;
  };
  return after(button) > after(0) ? button : 0;
}

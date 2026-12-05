/**
 * Button latch between real-time input and ticks. A press that starts and ends between two ticks still counts
 * for the next tick (taps shorter than 1/tickHz are not lost); a held button counts on every tick.
 */
import { BTN, type ButtonName, type Buttons } from "./cab1";

export class InputLatch {
  private held = 0;
  private pressed = 0;
  down(b: ButtonName) {
    this.held |= BTN[b];
    this.pressed |= BTN[b];
  }
  up(b: ButtonName) {
    this.held &= ~BTN[b];
  }
  /** Buttons for the tick being executed now; clears the tap memory. */
  sample(): Buttons {
    const v = this.held | this.pressed;
    this.pressed = 0;
    return v & 0xf;
  }
  clear() {
    this.held = this.pressed = 0;
  }
}

export const KEYMAP: Record<string, ButtonName> = {
  ArrowLeft: "LEFT",
  KeyA: "LEFT",
  ArrowRight: "RIGHT",
  KeyD: "RIGHT",
  KeyZ: "A",
  Space: "A",
  KeyX: "B",
};

/** Typing in a field, or using a sheet shown over the game (TapeSend address, backups), is not game input. */
const EDITABLE = "input,textarea,select,[contenteditable=''],[contenteditable='true'],[role=dialog]";
export const typingTarget = (t: EventTarget | null): boolean =>
  typeof (t as Element | null)?.closest === "function" && (t as Element).closest(EDITABLE) !== null;

/** Wire keyboard events to a latch. Returns an unsubscribe function. */
export function bindKeyboard(latch: InputLatch, target: Window = window): () => void {
  const kd = (e: KeyboardEvent) => {
    const b = KEYMAP[e.code];
    if (!b || typingTarget(e.target)) return;
    e.preventDefault();
    if (!e.repeat) latch.down(b);
  };
  const ku = (e: KeyboardEvent) => {
    const b = KEYMAP[e.code];
    if (b) latch.up(b);
  };
  const blur = () => latch.clear();
  target.addEventListener("keydown", kd);
  target.addEventListener("keyup", ku);
  target.addEventListener("blur", blur);
  return () => {
    target.removeEventListener("keydown", kd);
    target.removeEventListener("keyup", ku);
    target.removeEventListener("blur", blur);
  };
}

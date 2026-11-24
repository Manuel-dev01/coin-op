import { useState, type PointerEvent } from "react";
import type { ButtonName } from "../../engine/cab1";
import type { CabinetDef } from "../../engine/cabinet";
import type { InputLatch } from "../../engine/input";
import { pick, useI18n } from "../../lib/i18n";

const PADS: Array<{ b: ButtonName; glyph: string; key: "left" | "right" | "a" | "b" }> = [
  { b: "LEFT", glyph: "◀", key: "left" },
  { b: "RIGHT", glyph: "▶", key: "right" },
  { b: "B", glyph: "B", key: "b" },
  { b: "A", glyph: "A", key: "a" },
];

/** On-screen LEFT/RIGHT/A/B. Pointer events cover touch, pen and mouse; capture keeps a press on its pad. */
export function TouchControls({ latch, def, onGesture }: { latch: InputLatch; def: CabinetDef; onGesture?: () => void }) {
  const { lang } = useI18n();
  const [held, setHeld] = useState(0);
  const down = (i: number, b: ButtonName) => (e: PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    onGesture?.();
    latch.down(b);
    setHeld((h) => h | (1 << i));
  };
  const up = (i: number, b: ButtonName) => (e: PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    latch.up(b);
    setHeld((h) => h & ~(1 << i));
  };
  const pad = (i: number) => {
    const p = PADS[i]!;
    const label = pick(lang, def.controls[p.key]);
    return (
      <div key={p.b}>
        <button
          type="button"
          className={"pad" + (i > 1 ? " round" : "") + (!label ? " unused" : p.b === "A" ? " lead" : "") + (held & (1 << i) ? " held" : "")}
          aria-label={p.b}
          onPointerDown={down(i, p.b)}
          onPointerUp={up(i, p.b)}
          onPointerCancel={up(i, p.b)}
          onLostPointerCapture={up(i, p.b)}
          onContextMenu={(e) => e.preventDefault()}
        >
          {p.glyph}
        </button>
        {label && <span className="pad-label">{label}</span>}
      </div>
    );
  };
  return (
    <div className="controls">
      <div className="group">{[0, 1].map(pad)}</div>
      <div className="group">{[2, 3].map(pad)}</div>
    </div>
  );
}

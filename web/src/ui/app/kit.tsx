/**
 * Shared pieces of the App 1-3 designs (designs/COIN-OP App *.dc.html, Design System): cabinet themes, the 8x8 DOM
 * grid the designs use for every small screen, and autoplay driven by the real chip.
 */
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, type CSSProperties } from "react";
import { bitRainBot, lookaheadBot } from "../../engine/bots";
import { circuitFor, type CabinetDef } from "../../engine/cabinet";
import { Machine } from "../../engine/machine";
import { reducedMotion } from "../../lib/dom";
import { S } from "../landing/css";

export type Theme = {
  col: string; ink: string; deep: string; glow: string; card: string; cardBd: string; bezel: string; bezelBd: string; tag: string; marquee: string;
};
const AMBER: Theme = {
  col: "#ffb547", ink: "#1d1408", deep: "#b97a1c", glow: "rgba(255,181,71,.7)", card: "#1a1712", cardBd: "#2e2921", bezel: "#070605", bezelBd: "#2a2419", tag: "#5a4520", marquee: "#1c160d",
};
const CYAN: Theme = {
  col: "#73d7f0", ink: "#08191e", deep: "#3a8fa3", glow: "rgba(115,215,240,.7)", card: "#141819", cardBd: "#1f2a2d", bezel: "#050708", bezelBd: "#1d2a2e", tag: "#1f4650", marquee: "#0b1a1e",
};
/** BIT RAIN amber, CARRY cyan (Design System 01). Any other cabinet gets amber. */
export const themeOf = (def: CabinetDef | undefined): Theme => (def?.palette.glow.toLowerCase() === "#73d7f0" ? CYAN : AMBER);

export const primaryBtn = (t: Theme, h = 56) =>
  ({ ...S("border-radius:14px;display:flex;align-items:center;justify-content:center;font-weight:600;font-size:17px;border:0;cursor:pointer;text-decoration:none"), height: h, background: t.col, color: t.ink, boxShadow: `inset 0 -4px 0 ${t.deep}` }) as CSSProperties;
export const secondaryBtn = (t: Theme, h = 48) =>
  ({ ...S("border-radius:12px;display:flex;align-items:center;justify-content:center;font-weight:600;font-size:14px;background:transparent;cursor:pointer;text-decoration:none"), height: h, border: `1.5px solid ${t.col}`, color: t.col }) as CSSProperties;
export const quietBtn = (h = 48) =>
  ({ ...S("border-radius:12px;background:#1a1712;display:flex;align-items:center;justify-content:center;font-weight:500;font-size:14px;border:0;color:#f3ecdf;cursor:pointer;text-decoration:none"), height: h }) as CSSProperties;
export const disabledBtn = (h = 54) =>
  ({ ...S("border-radius:14px;background:#2a2419;color:#938a7a;display:flex;flex-direction:column;align-items:center;justify-content:center;font-weight:600;font-size:15px;border:0"), height: h }) as CSSProperties;
export const LABEL = S("font:600 11px 'IBM Plex Mono',monospace;letter-spacing:.08em;color:#a89f8f");
export const SMALL_MONO = S("font:500 10px 'IBM Plex Mono',monospace;color:#938a7a");
export const sampleTag = (t: Theme) => ({ ...S("font:600 10px 'IBM Plex Mono',monospace;border-radius:3px;padding:2px 5px;white-space:nowrap"), color: t.col, border: `1px solid ${t.tag}` }) as CSSProperties;

/** Lit = what glows: for reverse-video chips that is an unlit output bit. */
export const glows = (def: CabinetDef, frame: ArrayLike<number>, i: number) => !!frame[i] !== !!def.palette.invert;

export type GridHandle = { draw: (frame: ArrayLike<number>, ghost?: ArrayLike<number> | null) => void; readonly el: HTMLDivElement | null };
type GridProps = { def: CabinetDef; cell?: string; gap?: number; radius?: string; off?: number; glow?: boolean; fade?: boolean; label?: string; style?: CSSProperties };

/** The designs' 8x8 screen: 64 cells whose opacity follows the chip's frame. Updated without React renders. */
export const Grid8 = forwardRef<GridHandle, GridProps>(function Grid8({ def, cell, gap = 2, radius = "2px", off = 0.07, glow = true, fade = false, label, style }, ref) {
  const box = useRef<HTMLDivElement>(null);
  const t = themeOf(def);
  const rm = useMemo(() => reducedMotion(), []);
  const cells = useRef<HTMLDivElement[]>([]);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.innerHTML = "";
    cells.current = Array.from({ length: 64 }, () => {
      const d = document.createElement("div");
      d.style.cssText = `${cell ? `width:${cell};height:${cell}` : "padding-top:100%"};border-radius:${radius};background:${t.col};box-shadow:${glow && !rm ? `0 0 8px ${t.glow}` : "none"};opacity:${off};${fade && !rm ? "transition:opacity .18s" : ""}`;
      el.appendChild(d);
      return d;
    });
  }, [cell, radius, t, glow, off, fade, rm]);
  useImperativeHandle(ref, () => ({
    get el() {
      return box.current;
    },
    draw(frame, ghost) {
      const c = cells.current;
      if (!ghost) {
        for (let i = 0; i < 64; i++) {
          const o = glows(def, frame, i) ? "1" : String(off);
          const d = c[i];
          if (!d) continue;
          if (d.dataset.g) unGhost(d);
          if (d.style.opacity !== o) d.style.opacity = o;
        }
        return;
      }
      // App 2 · 15: the ghost's lit pixels that are not lit in your frame are outlines, so they read without colour.
      for (let i = 0; i < 64; i++) {
        const d = c[i];
        if (!d) continue;
        const me = glows(def, frame, i);
        const g = !me && glows(def, ghost, i);
        if (g) {
          if (!d.dataset.g) {
            d.dataset.g = "1";
            d.style.background = "transparent";
            d.style.boxShadow = "inset 0 0 0 2px #f3ecdf";
          }
          if (d.style.opacity !== "0.75") d.style.opacity = "0.75";
        } else {
          if (d.dataset.g) unGhost(d);
          const o = me ? "1" : String(off);
          if (d.style.opacity !== o) d.style.opacity = o;
        }
      }
    },
  }));
  const unGhost = (d: HTMLDivElement) => {
    delete d.dataset.g;
    d.style.background = t.col;
    d.style.boxShadow = glow && !rm ? `0 0 8px ${t.glow}` : "none";
  };
  return <div ref={box} role="img" aria-label={label ?? def.name.en} style={{ display: "grid", gridTemplateColumns: `repeat(8,${cell ?? "1fr"})`, gap, ...style }} />;
});

/** Buttons a bot would press now: BIT RAIN steers from the frame, other cabinets press A when it scores. */
export function botButtons(def: CabinetDef, m: Machine) {
  return def.id === "bit-rain" ? bitRainBot(m.out.frame, !!def.palette.invert) : lookaheadBot(m, circuitFor(def));
}

/** A cabinet's attract loop on its real chip. Stops when the grid is off-screen or the tab is hidden; one still frame with reduced motion. */
export function useAttract(def: CabinetDef, grid: React.RefObject<GridHandle>, seed = 0x1234) {
  useEffect(() => {
    const c = circuitFor(def);
    let m = new Machine(c, def.maxTicks, seed);
    const show = () => grid.current?.draw(m.out.frame);
    if (reducedMotion()) {
      for (let i = 0; i < 24; i++) m.tick(botButtons(def, m));
      show();
      return;
    }
    let visible = true;
    const node = grid.current?.el;
    const io = typeof IntersectionObserver !== "undefined" && node ? new IntersectionObserver(([e]) => (visible = !!e?.isIntersecting)) : null;
    if (io && node) io.observe(node);
    show();
    const id = window.setInterval(() => {
      if (!visible || document.hidden) return;
      if (m.finished) m = new Machine(c, def.maxTicks, (Math.random() * 65536) | 0);
      m.tick(botButtons(def, m));
      show();
    }, 1000 / def.tickHz);
    return () => {
      clearInterval(id);
      io?.disconnect();
    };
  }, [def, grid, seed]);
}

/** Facts from the bundled netlist and config, never typed in. */
export function factsOf(def: CabinetDef) {
  const info = circuitFor(def).info;
  return { nand: info.gateCount - info.nState, latch: info.nState, gates: info.gateCount, secs: Math.round(def.maxTicks / def.tickHz), hz: def.tickHz, id: def.onchain?.circuitId ?? null };
}

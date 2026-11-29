/**
 * The landing's scroll scene, ported from designs/COIN-OP Landing v2.dc.html (componentDidMount / tick / frame /
 * drawDie / drawTrace / layout), with the mock-up's stand-ins replaced by the real chips:
 *  - the 8x8 screen, the wafer dies and the cabinet cards show real CAB-1 frames from `Machine` (BIT RAIN #4, CARRY #3);
 *  - the die under the loupe is the real netlist, one cell per gate (NAND square, LATCH round), lit by stepBits signals;
 *  - the trace shows real pins: IN.LEFT/IN.RIGHT, the SFX bits, OVER, SCORE, LIVES;
 *  - when nobody steers, a bot presses the buttons, and the HUD says AUTOPLAY.
 * No React here: everything moves through refs, at 6 ticks/s plus one style pass per animation frame.
 */
import type { Circuit } from "@coin-op/sim";
import { BTN } from "../../engine/cab1";
import { bitRainBot, bitRainPlayer, lookaheadBot } from "../../engine/bots";
import { circuitFor, type CabinetDef } from "../../engine/cabinet";
import { Machine } from "../../engine/machine";
import { OP_LATCH } from "@coin-op/sim";
import { fill, type LandingText } from "../../lib/i18n.landing";

export const REF_NAMES = [
  "bgRef", "stickyRef", "stageRef", "dieCv", "surf", "rcpt", "rcScore", "bez", "scr", "scan", "trCv", "wStage", "wDisc",
  "wDies", "ring", "ringRead", "hud", "hScore", "hTime", "hMode", "h0", "h1", "h2", "h3", "h4", "trLabel", "st0", "st1",
  "st2", "st3", "st4", "stTxt", "wInfoT", "wInfoB", "r0", "r1", "r2", "r3", "r4", "cabARef", "cabBRef", "lowerA", "lowerB",
] as const;
export type RefName = (typeof REF_NAMES)[number];
export type Refs = Partial<Record<RefName, HTMLElement | null>>;

type Rect = { x: number; y: number; w: number; h: number };
type Hist = { l: number; r: number; s0: number; s1: number; s2: number; over: number; score: number; lives: number; user: boolean };

const AMBER = "#ffb547";
const CYAN = "#73d7f0";
const ss = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const rndSeed = () => (Math.random() * 65536) | 0;
/** Lit = what glows: for reverse-video chips that is an unlit output bit. */
export const glowing = (def: CabinetDef, frame: ArrayLike<number>, i: number) => !!frame[i] !== !!def.palette.invert;

export function layout(W: number, H: number): { k: Rect[]; tr: Rect; wf: { cx: number; cy: number; size: number } } {
  const desk = W >= 860;
  if (desk) {
    const vx = W * 0.42, vr = W - 50, vcx = (vx + vr) / 2;
    const s1 = Math.min(H * 0.64, (vr - vx) * 0.8), s2 = Math.min(H * 0.34, W * 0.16), s3 = Math.min(H * 0.38, W * 0.24);
    return {
      k: [
        { x: 14, y: 14, w: W - 28, h: H - 28 },
        { x: vcx - s1 / 2, y: H / 2 - s1 / 2 + 10, w: s1, h: s1 },
        { x: vx, y: H / 2 - s2 / 2, w: s2, h: s2 },
        { x: vcx - s3 / 2, y: H * 0.34 - s3 / 2, w: s3, h: s3 },
        { x: vcx - 10, y: H / 2 + 10 - 10, w: 20, h: 20 },
      ],
      tr: { x: vx + s2 + 24, y: H * 0.2, w: vr - (vx + s2 + 24), h: H * 0.6 },
      wf: { cx: vcx, cy: H / 2 + 10, size: Math.min(H * 0.98, (vr - vx) * 1.05) },
    };
  }
  const top = 64, bot = H * 0.56, vcy = (top + bot) / 2;
  const s1 = Math.min(W - 48, bot - top - 16), s2 = Math.min(W * 0.3, (bot - top) * 0.34), s3 = Math.min(W * 0.46, (bot - top) * 0.5);
  return {
    k: [
      { x: 10, y: 10, w: W - 20, h: H - 20 },
      { x: W / 2 - s1 / 2, y: vcy - s1 / 2, w: s1, h: s1 },
      { x: 20, y: top + 6, w: s2, h: s2 },
      { x: W / 2 - s3 / 2, y: top + 8, w: s3, h: s3 },
      { x: W / 2 - 8, y: vcy - 8, w: 16, h: 16 },
    ],
    tr: { x: 20, y: top + s2 + 16, w: W - 40, h: bot - (top + s2 + 16) },
    wf: { cx: W / 2, cy: vcy, size: Math.min(W * 1.05, (bot - top) * 1.1) },
  };
}

// ------------------------------------------------------------------ drawing (also used by the reduced-motion page)

export type DieGeom = { cols: number; rows: number; cs: number; gx: number; gy: number };
export function dieGeom(n: number, r: Rect): DieGeom {
  const cols = Math.ceil(Math.sqrt(n * (r.w / Math.max(1, r.h))));
  const rows = Math.ceil(n / cols);
  const cs = Math.min(r.w / cols, r.h / rows);
  return { cols, rows, cs, gx: r.x + (r.w - cols * cs) / 2, gy: r.y + (r.h - rows * cs) / 2 };
}

/** One cell per real gate. `level[i]` 0..1 = brightness of element i. */
export function paintDie(ctx: CanvasRenderingContext2D, W: number, H: number, c: Circuit, g: DieGeom, level: ArrayLike<number>, color = "255,181,71") {
  ctx.fillStyle = "#070605";
  ctx.fillRect(0, 0, W, H);
  const els = c.elements;
  const sq = g.cs * 0.6, rad = g.cs * 0.24;
  for (let i = 0; i < els.length; i++) {
    const x = g.gx + (i % g.cols) * g.cs, y = g.gy + Math.floor(i / g.cols) * g.cs;
    ctx.fillStyle = `rgba(${color},${(0.07 + (level[i] ?? 0) * 0.93).toFixed(2)})`;
    if (els[i]!.op === OP_LATCH) {
      ctx.beginPath();
      ctx.arc(x + g.cs / 2, y + g.cs / 2, rad, 0, 6.283);
      ctx.fill();
    } else ctx.fillRect(x + (g.cs - sq) / 2, y + (g.cs - sq) / 2, sq, sq);
  }
}

const CHANNELS: [string, keyof Hist, string, boolean?][] = [
  ["OVER", "over", "#5c5446"], ["IN.LEFT", "l", AMBER], ["IN.RIGHT", "r", AMBER], ["SFX.0", "s0", "#7ee2a8"],
  ["SFX.1", "s1", "#ff8a6b"], ["SFX.2", "s2", CYAN], ["SCORE", "score", "#f3ecdf", true], ["LIVES", "lives", "#f3ecdf", true],
];

export function paintTrace(ctx: CanvasRenderingContext2D, W: number, H: number, hist: Hist[], tick: number, maxTicks: number, glow: boolean) {
  ctx.fillStyle = "#0b0907";
  ctx.fillRect(0, 0, W, H);
  const lw = W < 420 ? 64 : 96, top = 30, rh = (H - top - 10) / CHANNELS.length, n = W < 420 ? 70 : 150, dx = (W - lw - 12) / n;
  const h = hist.slice(-n), off = n - h.length;
  ctx.font = "500 10px 'Coinop Mono', monospace";
  ctx.fillStyle = "#938a7a";
  ctx.fillText(`TICK ${String(tick).padStart(3, "0")} / ${maxTicks}`, 14, 18);
  h.forEach((s, i) => {
    if (s.user) {
      ctx.fillStyle = "rgba(255,181,71,.06)";
      ctx.fillRect(lw + (off + i) * dx, top, dx + 0.5, H - top - 10);
    }
  });
  CHANNELS.forEach(([name, key, color, bus], k) => {
    const y0 = top + k * rh, hi = y0 + 5, lo = y0 + rh - 6;
    ctx.fillStyle = "#a89f8f";
    ctx.fillText(name, 14, (hi + lo) / 2 + 3);
    ctx.strokeStyle = "#1f1b15";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(lw, y0 + rh - 0.5);
    ctx.lineTo(W, y0 + rh - 0.5);
    ctx.stroke();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.6;
    if (!bus) {
      ctx.beginPath();
      h.forEach((s, i) => {
        const x = lw + (off + i) * dx, y = s[key] ? hi : lo;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
        ctx.lineTo(x + dx, y);
      });
      ctx.stroke();
      if (glow) {
        ctx.globalAlpha = 0.18;
        ctx.lineWidth = 5;
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
    } else {
      let st = 0;
      for (let i = 1; i <= h.length; i++)
        if (i === h.length || h[i]![key] !== h[st]![key]) {
          const x0 = lw + (off + st) * dx, x1 = lw + (off + i) * dx, m = (hi + lo) / 2, e = 3;
          ctx.beginPath();
          ctx.moveTo(x0, m);
          ctx.lineTo(x0 + e, hi);
          ctx.lineTo(x1 - e, hi);
          ctx.lineTo(x1, m);
          ctx.lineTo(x1 - e, lo);
          ctx.lineTo(x0 + e, lo);
          ctx.closePath();
          ctx.stroke();
          if (x1 - x0 > 22) {
            ctx.fillStyle = color;
            ctx.fillText(Number(h[st]![key]).toString(16).toUpperCase().padStart(2, "0"), x0 + 6, m + 3);
          }
          st = i;
        }
    }
  });
}

export function histOf(m: Machine, buttons: number, user: boolean): Hist {
  const o = m.out;
  return { l: buttons & BTN.LEFT ? 1 : 0, r: buttons & BTN.RIGHT ? 1 : 0, s0: o.sfx & 1, s1: (o.sfx >> 1) & 1, s2: (o.sfx >> 2) & 1, over: o.over ? 1 : 0, score: o.score, lives: o.lives, user };
}

/** Wafer: 11x11 dies on a 680 px disc (design values). BIT RAIN at 5,5 and CARRY at 5,6; the rest are open dies. */
export function buildWafer(dies: HTMLElement, onInfo: (kind: "br" | "ca" | "open", rc: string) => void) {
  dies.innerHTML = "";
  const N = 11, pitch = 56, size = 50, off = (680 - N * pitch) / 2 + 3;
  const cells: { br: HTMLElement[]; ca: HTMLElement[] } = { br: [], ca: [] };
  for (let r = 0; r < N; r++)
    for (let c = 0; c < N; c++) {
      const x = off + c * pitch, y = off + r * pitch, cx = x + size / 2 - 340, cy = y + size / 2 - 340;
      if (Math.hypot(Math.abs(cx) + size / 2, Math.abs(cy) + size / 2) > 330) continue;
      const kind = r === 5 && c === 5 ? "br" : r === 5 && c === 6 ? "ca" : "open";
      const d = document.createElement("div");
      d.style.cssText =
        `position:absolute;left:${x}px;top:${y}px;width:${size}px;height:${size}px;box-sizing:border-box;transition:transform .25s cubic-bezier(.2,.8,.2,1);` +
        (kind === "br"
          ? "background:#0b0907;border:1px solid #ffb547;box-shadow:0 0 18px rgba(255,181,71,.4);padding:2px;display:grid;grid-template-columns:repeat(8,1fr);gap:1px"
          : kind === "ca"
            ? "background:#06090a;border:1px solid #73d7f0;box-shadow:0 0 18px rgba(115,215,240,.35);padding:2px;display:grid;grid-template-columns:repeat(8,1fr);gap:1px"
            : "border:1px solid #3a3328;background:#211c15;background-image:repeating-linear-gradient(90deg,rgba(255,181,71,.06) 0 1px,transparent 1px 5px),repeating-linear-gradient(0deg,rgba(255,181,71,.05) 0 1px,transparent 1px 7px)");
      if (kind !== "open") {
        for (let i = 0; i < 64; i++) {
          const q = document.createElement("div");
          q.style.cssText = `background:${kind === "br" ? AMBER : CYAN};border-radius:.5px;opacity:.08`;
          d.appendChild(q);
          cells[kind].push(q);
        }
      }
      const rc = `${String(r).padStart(2, "0")}-${String(c).padStart(2, "0")}`;
      const show = () => {
        d.style.transform = "translateZ(28px)";
        onInfo(kind, rc);
      };
      d.onmouseenter = show;
      d.onclick = show;
      d.onmouseleave = () => (d.style.transform = "");
      dies.appendChild(d);
    }
  return cells;
}

/** 64 cells into a grid container (cabinet cards, the hero screen). Square without aspect-ratio for old webviews. */
export function grid(el: HTMLElement | null | undefined, css: (i: number) => string, label?: (i: number) => string): HTMLElement[] {
  if (!el) return [];
  el.innerHTML = "";
  const a: HTMLElement[] = [];
  for (let i = 0; i < 64; i++) {
    const d = document.createElement("div");
    d.style.cssText = css(i);
    if (label) {
      const s = document.createElement("span");
      s.textContent = label(i);
      s.style.cssText = "position:absolute;left:8%;top:6%;font:500 10px 'Coinop Mono',monospace;color:#1d1408;opacity:var(--lab,.55)";
      d.appendChild(s);
    }
    el.appendChild(d);
    a.push(d);
  }
  return a;
}

// ------------------------------------------------------------------ the scene

export class LandingScene {
  private R: Refs;
  private readonly brC: Circuit;
  private readonly caC: Circuit;
  private run: Machine;
  private cab: Machine;
  private carry: Machine;
  private hist: Hist[] = [];
  private S: HTMLElement[] = [];
  private cA: HTMLElement[] = [];
  private cB: HTMLElement[] = [];
  private wBR: HTMLElement[] = [];
  private wCA: HTMLElement[] = [];
  private act: Float32Array;
  private level: Float32Array;
  private prevSig: Uint8Array | null = null;
  private iv = 0;
  private raf = 0;
  private p = 0;
  private L = 0;
  private Tr = 0;
  private sr: Rect = { x: 0, y: 0, w: 1, h: 1 };
  private lx = 0;
  private ly = 0;
  private wAng = 0;
  private wM = 0;
  private wT = 0;
  private col: number | null = null;
  private mx: number | null = null;
  private my: number | null = null;
  private tx2: number | null = null;
  private ty2: number | null = null;
  private lastInfo: ["br" | "ca" | "open", string] = ["br", ""];
  private rcH = 0;
  private visLower = { a: false, b: false };
  private io: IntersectionObserver | null = null;
  private onScroll = () => this.frame();
  private stepKey = "";
  private frameKey = "";
  private lab = "";

  constructor(refs: Refs, private readonly br: CabinetDef, private readonly ca: CabinetDef, private text: LandingText, private readonly rm: boolean) {
    this.R = refs;
    this.brC = circuitFor(br);
    this.caC = circuitFor(ca);
    this.run = new Machine(this.brC, br.maxTicks, rndSeed());
    this.cab = new Machine(this.brC, br.maxTicks, rndSeed());
    this.carry = new Machine(this.caC, ca.maxTicks, rndSeed());
    this.act = new Float32Array(this.brC.elements.length);
    this.level = new Float32Array(this.brC.elements.length);
  }

  setText(t: LandingText) {
    this.text = t;
    this.stepKey = "";
    this.info(...this.lastInfo);
  }

  mount() {
    const R = this.R;
    const glowBR = this.rm ? "none" : "0 0 8px rgba(255,181,71,.75)";
    const glowCA = this.rm ? "none" : "0 0 8px rgba(115,215,240,.75)";
    this.S = grid(R.scr, () => `position:relative;border-radius:14%;background:${AMBER};box-shadow:${this.rm ? "none" : "0 0 34px rgba(255,181,71,.55)"};opacity:.06;transition:${this.rm ? "none" : "opacity .18s"}`, (i) => "Q" + String(i).padStart(2, "0"));
    this.cA = grid(R.cabARef, () => `padding-top:100%;border-radius:3px;background:${AMBER};box-shadow:${glowBR};opacity:.07`);
    this.cB = grid(R.cabBRef, () => `padding-top:100%;border-radius:3px;background:${CYAN};box-shadow:${glowCA};opacity:.07`);
    if (R.wDies) {
      const w = buildWafer(R.wDies, (k, rc) => this.info(k, rc));
      this.wBR = w.br;
      this.wCA = w.ca;
    }
    this.info("br", "");
    if (this.rm) {
      // The hero has a StaticScene; draw the two lower cabinet cards once too.
      this.visLower = { a: true, b: true };
      this.tick();
      return;
    }
    if (typeof IntersectionObserver !== "undefined") {
      this.io = new IntersectionObserver((es) => {
        for (const e of es) {
          if (e.target === R.lowerA) this.visLower.a = e.isIntersecting;
          if (e.target === R.lowerB) this.visLower.b = e.isIntersecting;
        }
      });
      if (R.lowerA) this.io.observe(R.lowerA);
      if (R.lowerB) this.io.observe(R.lowerB);
    } else this.visLower = { a: true, b: true };
    addEventListener("scroll", this.onScroll, { passive: true });
    this.tick();
    this.iv = window.setInterval(() => !document.hidden && this.tick(), 1000 / this.br.tickHz);
    const loop = () => {
      this.frame();
      this.raf = requestAnimationFrame(loop);
    };
    loop();
  }

  unmount() {
    clearInterval(this.iv);
    cancelAnimationFrame(this.raf);
    removeEventListener("scroll", this.onScroll);
    this.io?.disconnect();
  }

  // pointer input on the stage (design: stMove / stLeave / stTouch)
  move(x: number, y: number, w: number) {
    this.mx = x;
    this.my = y;
    this.col = Math.max(0, Math.min(7, Math.floor((x / w) * 8)));
    this.wT = (x / w) * 2 - 1;
  }
  touch(x: number, y: number, w: number) {
    this.col = Math.max(0, Math.min(7, Math.floor((x / w) * 8)));
    this.tx2 = x;
    this.ty2 = y;
    this.wT = (x / w) * 2 - 1; // drag turns the wafer too
  }
  leave() {
    this.mx = this.my = null;
    this.col = null;
    this.tx2 = null;
    this.wT = 0;
  }

  private info(kind: "br" | "ca" | "open", rc: string) {
    this.lastInfo = [kind, rc];
    const t = this.text, R = this.R;
    const facts = (d: CabinetDef, c: Circuit) => ({ nand: c.info.gateCount - c.info.nState, latch: c.info.nState, id: d.onchain?.circuitId ?? "—" });
    const v: [string, string, string] =
      kind === "br" ? ["BIT RAIN", fill(t.wBR, facts(this.br, this.brC)), AMBER]
      : kind === "ca" ? ["CARRY", fill(t.wCA, facts(this.ca, this.caC)), CYAN]
      : [`${t.wOPt} ${rc}`, t.wOP, "#a89f8f"];
    if (R.wInfoT) {
      R.wInfoT.textContent = v[0];
      R.wInfoT.style.color = v[2];
    }
    if (R.wInfoB) R.wInfoB.textContent = v[1];
  }

  private tick() {
    const R = this.R, t = this.text;
    // hero machine: the visitor steers while the screen is full-size, else the bot
    if (this.run.finished) this.run = new Machine(this.brC, this.br.maxTicks, rndSeed());
    const R0 = this.run;
    const hero = this.p < 0.08 && this.col !== null;
    const frame = R0.out.frame;
    const px = bitRainPlayer(frame, !!this.br.palette.invert);
    const b = hero ? (this.col! < px ? BTN.LEFT : this.col! > px ? BTN.RIGHT : 0) : bitRainBot(frame, !!this.br.palette.invert);
    R0.tick(b);
    this.hist.push(histOf(R0, b, hero));
    if (this.hist.length > 150) this.hist.shift();
    const f = R0.out.frame;
    for (let i = 0; i < 64; i++) {
      const o = glowing(this.br, f, i) ? "1" : "0.06";
      if (this.S[i] && this.S[i]!.style.opacity !== o) this.S[i]!.style.opacity = o;
    }
    // gates: brightness = output value, plus a flash that halves every tick when it toggles (design's decay)
    const sig = R0.signals, els = this.brC.elements;
    for (let i = 0; i < els.length; i++) {
      const s = sig[els[i]!.out] ?? 0;
      if (this.prevSig && this.prevSig[i] !== s) this.act[i] = 1;
      else this.act[i] = this.act[i]! * 0.5;
      this.level[i] = Math.max(s ? 0.42 : 0, this.act[i]!);
    }
    this.prevSig = Uint8Array.from(els, (e) => sig[e.out] ?? 0);
    const secs = Math.max(0, Math.ceil((this.br.maxTicks - R0.log.length) / this.br.tickHz));
    if (R.hScore) R.hScore.textContent = String(R0.out.score).padStart(3, "0");
    if (R.hTime) R.hTime.textContent = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
    if (R.hMode) R.hMode.textContent = hero ? t.you : t.autoplay;
    if (R.rcScore) R.rcScore.textContent = String(R0.out.score).padStart(3, "0");
    this.wBR.forEach((q, i) => (q.style.opacity = glowing(this.br, f, i) ? "1" : "0.1"));
    if (this.L > 0.01) this.drawDie();
    if (this.Tr > 0.01) this.drawTrace();
    if (R.trLabel) R.trLabel.textContent = this.hist.some((h) => h.user) ? t.trYou : t.trAttract;

    // CARRY (wafer die and its cabinet card) and the BIT RAIN card, only while someone can see them
    const waferOn = this.p > 0.74 && this.p < 1;
    if (waferOn || this.visLower.b) {
      if (this.carry.finished) this.carry = new Machine(this.caC, this.ca.maxTicks, rndSeed());
      this.carry.tick(lookaheadBot(this.carry, this.caC));
      const cf = this.carry.out.frame;
      this.wCA.forEach((q, i) => (q.style.opacity = glowing(this.ca, cf, i) ? "1" : "0.1"));
      this.cB.forEach((q, i) => (q.style.opacity = glowing(this.ca, cf, i) ? "1" : "0.07"));
    }
    if (this.visLower.a) {
      if (this.cab.finished) this.cab = new Machine(this.brC, this.br.maxTicks, rndSeed());
      this.cab.tick(bitRainBot(this.cab.out.frame, !!this.br.palette.invert));
      const af = this.cab.out.frame;
      this.cA.forEach((q, i) => (q.style.opacity = glowing(this.br, af, i) ? "1" : "0.07"));
    }
  }

  private dieGeomNow(): DieGeom {
    return dieGeom(this.brC.elements.length, this.sr);
  }

  private drawDie() {
    const cv = this.R.dieCv as HTMLCanvasElement | null | undefined;
    if (!cv) return;
    const W = cv.clientWidth, H = cv.clientHeight;
    if (!W) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    if (cv.width !== Math.round(W * dpr)) {
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
    }
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const g = this.dieGeomNow();
    paintDie(ctx, W, H, this.brC, g, this.level);
    const rr = this.R.ringRead;
    if (rr) {
      const k = Math.floor((this.lx - g.gx) / g.cs), r = Math.floor((this.ly - g.gy) / g.cs), i = r * g.cols + k;
      const tick = `TICK ${String(this.run.log.length).padStart(3, "0")}`;
      const e = k >= 0 && k < g.cols && r >= 0 && i < this.brC.elements.length ? this.brC.elements[i] : undefined;
      rr.textContent = e ? `GATE ${String(i).padStart(3, "0")} · ${e.op === OP_LATCH ? "LATCH" : "NAND"} = ${this.prevSig?.[i] ?? 0} · ${tick}` : tick;
    }
  }

  private drawTrace() {
    const cv = this.R.trCv as HTMLCanvasElement | null | undefined;
    if (!cv) return;
    const W = cv.clientWidth, H = cv.clientHeight;
    if (W < 40) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) {
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
    }
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    paintTrace(ctx, W, H, this.hist, this.run.log.length, this.br.maxTicks, !this.rm);
  }

  private frame() {
    const R = this.R, st = R.stickyRef, stage = R.stageRef;
    if (!st || !stage) return;
    const rect = st.getBoundingClientRect();
    if (R.bgRef) R.bgRef.style.transform = `translateY(${-scrollY * 0.12}px)`;
    const W = stage.clientWidth, H = stage.clientHeight;
    if (rect.bottom <= 0 || rect.top >= innerHeight) {
      this.p = rect.bottom <= 0 ? 1 : 0;
      return; // the scene is off-screen: nothing to move
    }
    const total = st.offsetHeight - H;
    const p = Math.max(0, Math.min(1, -rect.top / total));
    this.p = p;
    // Nothing moves between scroll steps except the loupe and the turning wafer: skip the style pass then.
    const frameKey = `${p}:${W}:${H}`;
    if (frameKey === this.frameKey && !(ss(0.15, 0.19, p) > 0.01 && ss(0.28, 0.31, p) < 0.99) && ss(0.76, 0.83, p) <= 0.01) return;
    this.frameKey = frameKey;
    const s = (a: number, b: number) => ss(a, b, p);
    const Lo = layout(W, H), desk = W >= 860;
    const segs = [[0.05, 0.15], [0.3, 0.35], [0.53, 0.58], [0.74, 0.81]] as const;
    let r = Lo.k[0]!;
    segs.forEach((sg, i) => {
      const t = s(sg[0], sg[1]);
      if (t > 0) {
        const A = r, B = Lo.k[i + 1]!;
        r = { x: A.x + (B.x - A.x) * t, y: A.y + (B.y - A.y) * t, w: A.w + (B.w - A.w) * t, h: A.h + (B.h - A.h) * t };
      }
    });
    this.sr = r;
    const sc = R.scr!;
    Object.assign(sc.style, { left: r.x + "px", top: r.y + "px", width: r.w + "px", height: r.h + "px", right: "auto", bottom: "auto", gap: Math.max(1, Math.min(r.w, r.h) * 0.012) + "px" });
    const lab = String(0.55 * (1 - s(0.04, 0.1)));
    if (lab !== this.lab) {
      this.lab = lab; // a custom property restyles all 64 labels, so only when it changes
      sc.style.setProperty("--lab", lab);
    }
    const fade = 1 - s(0.77, 0.82);
    sc.style.opacity = String(fade);
    const bo = s(0.06, 0.14) * fade, pad = Math.max(6, r.w * 0.05);
    const bz = R.bez!;
    Object.assign(bz.style, { opacity: String(bo), left: r.x - pad + "px", top: r.y - pad + "px", width: r.w + pad * 2 + "px", height: r.h + pad * 2 + "px", borderRadius: Math.max(6, pad * 1.3) + "px" });
    R.scan!.style.opacity = String(1 - s(0.05, 0.12));
    // loupe
    const L = s(0.15, 0.19) * (1 - s(0.28, 0.31));
    this.L = L;
    R.dieCv!.style.opacity = L > 0.01 ? "1" : "0";
    const now = performance.now() / 1000;
    let tx = this.mx, ty = this.my;
    if (tx == null || !desk) {
      tx = r.x + r.w / 2 + Math.sin(now * 0.6) * r.w * 0.32;
      ty = r.y + r.h / 2 + Math.sin(now * 0.9) * r.h * 0.3;
    }
    if (!desk && this.tx2 != null) {
      tx = this.tx2;
      ty = this.ty2!;
    }
    const f = this.rm ? 1 : 0.18;
    this.lx += (tx - this.lx) * f;
    this.ly += (ty! - this.ly) * f;
    const rad = (desk ? 120 : 90) * L;
    const sf = R.surf!;
    const m = L > 0.01 ? `radial-gradient(circle ${rad}px at ${this.lx}px ${this.ly}px, transparent 98%, #000 100%)` : "none";
    sf.style.webkitMaskImage = m;
    sf.style.maskImage = m;
    const rg = R.ring!;
    Object.assign(rg.style, { opacity: String(L), width: rad * 2 + "px", height: rad * 2 + "px", margin: `${-rad}px 0 0 ${-rad}px`, transform: `translate(${this.lx}px,${this.ly}px)` });
    if (L > 0.01 && this.rm) this.drawDie();
    // traces
    const Tr = s(0.33, 0.37) * (1 - s(0.52, 0.56));
    this.Tr = Tr;
    const tc = R.trCv!;
    Object.assign(tc.style, { opacity: String(Tr), left: Lo.tr.x + "px", top: Lo.tr.y + "px", width: Lo.tr.w + "px", height: Lo.tr.h + "px", transform: `translateX(${(1 - Tr) * 30}px)` });
    // receipt
    const Bk = s(0.62, 0.69) * (1 - s(0.74, 0.78));
    const rcp = R.rcpt!, rw = Math.max(180, Math.min(240, r.w * 0.85));
    if (rcp.style.width !== rw + "px" || !this.rcH) {
      rcp.style.width = rw + "px";
      this.rcH = rcp.offsetHeight || 220;
    }
    Object.assign(rcp.style, { left: r.x + r.w / 2 - rw / 2 + "px", top: r.y + r.h - this.rcH + Bk * (this.rcH + pad + 10) + "px", opacity: Bk > 0.001 ? "1" : "0" });
    const k = Math.min(4, Math.floor(ss(0.57, 0.7, p) * 5.01));
    const t = this.text;
    const key = `${k}:${t.s1}`;
    if (key !== this.stepKey) {
      this.stepKey = key;
      const names = [t.s1, t.s2, t.s3, t.s4, t.s5];
      [R.st0, R.st1, R.st2, R.st3, R.st4].forEach((el, i) => {
        if (!el) return;
        const done = i < k || (k === 4 && i === 4), cur = i === k && k < 4;
        el.innerHTML = `<div style="height:4px;border-radius:2px;background:${done ? "#7ee2a8" : cur ? AMBER : "#3a3328"}"></div><div style="font:600 11px var(--mono);margin-top:6px;color:${done ? "#f3ecdf" : cur ? AMBER : "#938a7a"}">${done ? "✓" : cur ? "◉" : "○"} ${names[i]}</div>`;
      });
      if (R.stTxt) R.stTxt.textContent = t.stLines[k]!;
    }
    // wafer
    const Wf = s(0.76, 0.83), ws = R.wStage!, scale = (Lo.wf.size / 680) * (0.55 + 0.45 * Wf);
    ws.style.opacity = String(Wf);
    ws.style.pointerEvents = Wf > 0.6 ? "auto" : "none";
    ws.style.transform = `translate(${Lo.wf.cx - 340}px,${Lo.wf.cy - 340}px) scale(${scale})`;
    if (!this.rm) this.wAng += 0.04;
    this.wM += (this.wT - this.wM) * 0.06;
    R.wDisc!.style.transform = `rotateX(${58 - (1 - Wf) * 40}deg) rotateY(${this.wM * 8}deg) rotateZ(${this.wAng + this.wM * 18}deg)`;
    // panels
    const ops = [1 - s(0.05, 0.1), s(0.14, 0.18) * (1 - s(0.28, 0.31)), s(0.33, 0.37) * (1 - s(0.52, 0.55)), s(0.57, 0.6) * (1 - s(0.72, 0.75)), s(0.79, 0.83)];
    [R.h0, R.h1, R.h2, R.h3, R.h4].forEach((el, i) => {
      if (!el) return;
      const o = ops[i]!;
      el.style.opacity = String(o);
      el.style.transform = `translateY(${(1 - o) * 18}px)`;
      el.style.pointerEvents = o > 0.5 && i > 0 ? "auto" : "none";
      if (i === 0) for (const c of el.querySelectorAll<HTMLElement>("[data-pe]")) c.style.pointerEvents = o > 0.5 ? "auto" : "none";
    });
    if (R.hud) R.hud.style.opacity = String(ops[0]);
    const act = ops.indexOf(Math.max(...ops));
    [R.r0, R.r1, R.r2, R.r3, R.r4].forEach((el, i) => el && (el.style.background = i === act ? AMBER : "transparent"));
  }
}

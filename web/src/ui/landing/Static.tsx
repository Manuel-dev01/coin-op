/**
 * Reduced motion: the five panels of the scroll scene as a still page. Every picture is the real chip at one moment of
 * an autoplay run (no animation, no scroll-driven movement), drawn once.
 */
import { useEffect, useMemo, useRef } from "react";
import { bitRainBot } from "../../engine/bots";
import { circuitFor, type CabinetDef } from "../../engine/cabinet";
import { Machine } from "../../engine/machine";
import { fill, type LandingText } from "../../lib/i18n.landing";
import { S } from "./css";
import { buildWafer, dieGeom, glowing, histOf, paintDie, paintTrace } from "./scene";

const N_TICKS = 90;

function useRun(def: CabinetDef) {
  return useMemo(() => {
    const c = circuitFor(def);
    const m = new Machine(c, def.maxTicks, 0x2b1d);
    const hist = [];
    for (let i = 0; i < N_TICKS && !m.finished; i++) {
      const b = bitRainBot(m.out.frame, !!def.palette.invert, () => 0.5);
      m.tick(b);
      hist.push(histOf(m, b, false));
    }
    const level = Float32Array.from(c.elements, (e) => (m.signals[e.out] ? 0.6 : 0));
    return { c, m, hist, level };
  }, [def]);
}

function Canvas({ draw, ratio, label }: { draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void; ratio: number; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const w = cv.clientWidth || 320, h = Math.round(w * ratio), dpr = Math.min(devicePixelRatio || 1, 2);
    cv.width = w * dpr;
    cv.height = h * dpr;
    cv.style.height = `${h}px`;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    draw(ctx, w, h);
  });
  return <canvas ref={ref} role="img" aria-label={label} style={S("display:block;width:100%;border-radius:16px;box-shadow:inset 0 0 0 1px #2a2419")} />;
}

export function StaticScene({ br, ca, t, desk }: { br: CabinetDef; ca: CabinetDef; t: LandingText; desk: boolean }) {
  const run = useRun(br);
  const wafer = useRef<HTMLDivElement>(null);
  const info = useRef<[HTMLDivElement | null, HTMLDivElement | null]>([null, null]);
  const brC = run.c, caC = useMemo(() => circuitFor(ca), [ca]);
  const facts = (d: CabinetDef, c: typeof brC) => ({ nand: c.info.gateCount - c.info.nState, latch: c.info.nState, id: d.onchain?.circuitId ?? "—" });
  useEffect(() => {
    if (!wafer.current) return;
    const cells = buildWafer(wafer.current, (k, rc) => {
      const [a, b] = info.current;
      if (!a || !b) return;
      a.textContent = k === "br" ? "BIT RAIN" : k === "ca" ? "CARRY" : `${t.wOPt} ${rc}`;
      b.textContent = k === "br" ? fill(t.wBR, facts(br, brC)) : k === "ca" ? fill(t.wCA, facts(ca, caC)) : t.wOP;
    });
    const f = run.m.out.frame;
    cells.br.forEach((q, i) => (q.style.opacity = glowing(br, f, i) ? "1" : "0.1"));
    const cm = new Machine(caC, ca.maxTicks, 7);
    for (let i = 0; i < 9; i++) cm.tick(0);
    cells.ca.forEach((q, i) => (q.style.opacity = glowing(ca, cm.out.frame, i) ? "1" : "0.1"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t]);

  const frame = run.m.out.frame;
  const block = S("position:relative;z-index:1;max-width:1240px;margin:0 auto;padding:clamp(72px,9vw,120px) clamp(16px,5vw,72px) 32px;display:grid;gap:32px;align-items:center");
  const cols = desk ? { gridTemplateColumns: "minmax(0,1fr) minmax(0,1.2fr)" } : {};
  const text = (k: string, title: string, body: string) => (
    <div style={S("display:flex;flex-direction:column;gap:14px")}>
      <div style={S("font:500 12px 'IBM Plex Mono',monospace;letter-spacing:.12em;color:#ffb547")}>{k}</div>
      <h2 style={S("margin:0;font:600 clamp(26px,3.4vw,52px)/1.05 'IBM Plex Sans','Noto Sans SC',sans-serif;letter-spacing:-.02em")}>{title}</h2>
      <p style={S("margin:0;font-size:clamp(14px,1.2vw,17px);line-height:1.6;color:#cfc6b6;max-width:480px")}>{body}</p>
    </div>
  );
  return (
    <div style={S("position:relative;z-index:1;background:#0b0a08")}>
      <section style={{ ...block, ...cols }}>
        <div style={S("display:flex;flex-direction:column;gap:12px")}>
          <h1 style={S("margin:0;font:600 clamp(42px,7vw,128px)/.92 'IBM Plex Sans','Noto Sans SC',sans-serif;letter-spacing:-.04em")}>{t.heroA}<br />{t.heroB}</h1>
          <div style={S("font:500 clamp(16px,1.8vw,26px) 'Noto Sans SC',sans-serif")}>{t.heroZh}</div>
          <div style={S("display:flex;gap:8px;flex-wrap:wrap;margin-top:12px")}>
            <a href="#/cabinet/bit-rain" style={S("height:52px;padding:0 20px;border-radius:14px;background:#ffb547;color:#1d1408;display:flex;align-items:center;font-weight:600;box-shadow:inset 0 -4px 0 #b97a1c")}>{t.playCta}</a>
            <a href="#/proof" style={S("height:52px;padding:0 16px;border-radius:14px;background:#100e0b;border:1.5px solid #3a3328;color:#f3ecdf;display:flex;align-items:center;font-weight:500")}>{t.verifyCta} ↗</a>
          </div>
        </div>
        <div role="img" aria-label="BIT RAIN" style={S("background:#070605;border-radius:24px;padding:18px;box-shadow:inset 0 0 0 2px #2a2419;display:grid;grid-template-columns:repeat(8,1fr);gap:6px")}>
          {Array.from({ length: 64 }, (_, i) => <div key={i} style={{ ...S("padding-top:100%;border-radius:14%;background:#ffb547"), opacity: glowing(br, frame, i) ? 1 : 0.06 }} />)}
        </div>
      </section>
      <section style={{ ...block, ...cols }}>
        {text(t.c1k, t.c1t, t.c1b)}
        <div style={S("display:flex;flex-direction:column;gap:8px")}>
          <Canvas ratio={1} label={t.c1t} draw={(ctx, w, h) => paintDie(ctx, w, h, brC, dieGeom(brC.elements.length, { x: 12, y: 12, w: w - 24, h: h - 24 }), run.level)} />
          <div style={S("font:500 12px 'IBM Plex Mono','Noto Sans SC',monospace;color:#a89f8f")}>{fill(t.c1real, facts(br, brC))}</div>
        </div>
      </section>
      <section style={{ ...block, ...cols }}>
        {text(t.c2k, t.c2t, t.c2b)}
        <div style={S("display:flex;flex-direction:column;gap:8px")}>
          <Canvas ratio={0.6} label={t.trAttract} draw={(ctx, w, h) => paintTrace(ctx, w, h, run.hist, run.m.log.length, br.maxTicks, false)} />
          <div style={S("font:600 11px 'IBM Plex Mono','Noto Sans SC',monospace;color:#ffb547")}>{t.trAttract}</div>
        </div>
      </section>
      <section style={{ ...block, ...cols }}>
        {text(t.c3k, t.c3t, t.c3b)}
        <ol style={S("margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:10px")}>
          {[t.s1, t.s2, t.s3, t.s4, t.s5].map((n, i) => (
            <li key={n} style={S("display:grid;grid-template-columns:110px 1fr;gap:12px;font-size:15px;line-height:1.5")}>
              <span style={S("font:600 11px 'IBM Plex Mono','Noto Sans SC',monospace;color:#ffb547;padding-top:3px")}>○ {n}</span>
              <span>{t.stLines[i]}</span>
            </li>
          ))}
        </ol>
      </section>
      <section style={{ ...block, ...cols }}>
        <div style={S("display:flex;flex-direction:column;gap:14px")}>
          {text(t.c4k, t.c4t, t.c4b)}
          <div style={S("background:#100e0b;border:1px solid #3a3328;border-radius:12px;padding:12px 14px;display:flex;flex-direction:column;gap:4px;max-width:420px")}>
            <div ref={(el) => void (info.current[0] = el)} style={S("font:400 17px 'Silkscreen',monospace;color:#ffb547")}>BIT RAIN</div>
            <div ref={(el) => void (info.current[1] = el)} style={S("font-size:13px;line-height:1.45;color:#cfc6b6")}>{fill(t.wBR, facts(br, brC))}</div>
          </div>
        </div>
        <div style={S("overflow:hidden;display:flex;justify-content:center")}>
          <div style={{ ...S("width:680px;height:680px;flex:none;transform-origin:50% 0"), transform: `scale(${desk ? 0.8 : 0.5})`, marginBottom: desk ? -136 : -340 }}>
            <div style={S("width:680px;height:680px;border-radius:50%;position:relative;background:radial-gradient(circle at 38% 32%,#2e271c,#17130e 62%,#0f0c09);box-shadow:0 0 0 2px #4a3f2e,0 0 0 5px #15110c")}>
              <div ref={wafer} style={S("position:absolute;inset:0")} />
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

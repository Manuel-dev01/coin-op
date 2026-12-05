/**
 * Replay viewer with the die shot: App 2 · 17 (mobile) and App 3 · D2 (desktop). A replay is re-executed here, in the
 * browser, on the bundled chip; nothing about it is "verified on chain" unless the Proof page checks the chip.
 * The die is the real netlist placed by logic depth (engine/dieshot.ts). Tap a cell to inspect that gate.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { BTN } from "../../engine/cab1";
import type { CabinetDef } from "../../engine/cabinet";
import { cellAt, drawDieShot, layoutDie, litCount, type DieLayout } from "../../engine/dieshot";
import { replayFromFragment, type Replay } from "../../engine/replay";
import { dieThemeFromCss, fitCanvas, reducedMotion } from "../../lib/dom";
import { useReplayPlayer } from "../../lib/hooks";
import { pick, useI18n } from "../../lib/i18n";
import { href } from "../../lib/router";
import { cabinets } from "../../cabinets";
import { S } from "../landing/css";
import { Grid8, primaryBtn, themeOf, type GridHandle } from "../app/kit";
import { ComingSoon, LangPill, useDesk } from "../app/Shell";

const btnNames = (v: number) => (Object.keys(BTN) as Array<keyof typeof BTN>).filter((k) => v & BTN[k]).map((k) => ({ LEFT: "◀", RIGHT: "▶", A: "A", B: "B" })[k]).join("") || "·";

export function ReplayPage({ def, fragment }: { def: CabinetDef | undefined; fragment: string | undefined }) {
  const { t, lang } = useI18n();
  const parsed = useMemo((): { ok: true; r: Replay } | { ok: false; err: string } | null => {
    if (!fragment) return null;
    try {
      return { ok: true, r: replayFromFragment(fragment) };
    } catch (e) {
      return { ok: false, err: (e as Error).message };
    }
  }, [fragment]);
  if (!def || !parsed || !parsed.ok)
    return (
      <div style={S("padding:16px;display:flex;flex-direction:column;gap:14px;max-width:640px;margin:0 auto;width:100%;box-sizing:border-box")}>
        <h1 style={S("margin:0;font-weight:600;font-size:24px")}>{t("replay.title")}</h1>
        <ComingSoon
          title={parsed && !parsed.ok ? t("replay.bad", { err: parsed.err }) : t("replay.noneTitle")}
          body={t("replay.none")}
          cta={<div style={S("display:flex;gap:8px;flex-wrap:wrap")}>{cabinets.filter((c) => !c.demo).map((c) => <a key={c.id} href={href("cabinet", c.id)} style={{ ...primaryBtn(themeOf(c), 44), padding: "0 16px", fontSize: 14 }}>▶ {pick(lang, c.name)}</a>)}</div>}
        />
      </div>
    );
  return <Player def={def} replay={parsed.r} />;
}

function DieCanvas({ L, signals, sel, onSel, label }: { L: DieLayout; signals: ArrayLike<number>; sel: number; onSel: (i: number) => void; label: string }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const paint = () => {
    const c = cv.current, ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    const portrait = c.getBoundingClientRect().width < 520;
    const { w, h } = fitCanvas(c, portrait ? 0.8 : 0.62);
    drawDieShot(ctx, L, signals, dieThemeFromCss(), w, h);
    const cell = L.cells[sel];
    if (cell) {
      const pad = Math.max(6, Math.min(w, h) * 0.03);
      ctx.strokeStyle = "#f3ecdf";
      ctx.lineWidth = Math.max(1.5, w / 400);
      ctx.beginPath();
      ctx.arc(pad + cell.x * (w - 2 * pad), pad + cell.y * (h - 2 * pad), Math.max(8, w / 60), 0, 6.283);
      ctx.stroke();
    }
  };
  useEffect(paint);
  useEffect(() => {
    const c = cv.current;
    if (!c || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => paint());
    ro.observe(c);
    return () => ro.disconnect();
  });
  return (
    <canvas
      ref={cv}
      role="img"
      aria-label={label}
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        const pad = Math.max(6, Math.min(r.width, r.height) * 0.03);
        onSel(cellAt(L, (e.clientX - r.left - pad) / (r.width - 2 * pad), (e.clientY - r.top - pad) / (r.height - 2 * pad), 0.04));
      }}
      style={S("display:block;width:100%;height:auto;cursor:crosshair")}
    />
  );
}

function Player({ def, replay }: { def: CabinetDef; replay: Replay }) {
  const { t, lang } = useI18n();
  const desk = useDesk();
  const th = themeOf(def);
  const [speed, setSpeed] = useState(1);
  const p = useReplayPlayer(def, replay, speed);
  const L = useMemo(() => layoutDie(p.circuit), [p.circuit]);
  const [sel, setSel] = useState(-1);
  const grid = useRef<GridHandle>(null);
  const out = p.rec.out;
  useEffect(() => grid.current?.draw(out.frame), [out, desk]);
  const inputs = p.t === 0 ? "RESET" : btnNames(replay.log[p.t - 1] ?? 0);
  const { lit, total } = litCount(L, p.signals);
  const rm = reducedMotion();
  const cell = L.cells[sel];
  const kind = cell ? (cell.kind === "latch" ? "LATCH" : cell.kind === "nand" ? "NAND" : cell.kind.toUpperCase()) : "";
  const marks = useMemo(() => replay.log.slice(0, p.last).map((b, i) => (b ? i : -1)).filter((i) => i >= 0), [replay, p.last]);

  const scrubber = (
    <div style={S("position:relative;height:30px;min-height:30px;flex:1 1 auto")}>
      <div aria-hidden="true" style={S("position:absolute;left:0;right:0;top:0;height:10px")}>
        {marks.map((i) => <span key={i} style={{ position: "absolute", left: `${((i + 1) / Math.max(1, p.last)) * 100}%`, top: 0, width: 2, height: 10, background: th.col, opacity: 0.55 }} />)}
      </div>
      <input type="range" aria-label={t("cab.tick")} min={0} max={p.last} value={p.t}
        onChange={(e) => (p.setPlaying(false), p.setT(Number(e.currentTarget.value)))}
        className="rp-scrub" style={{ ...S("position:absolute;left:0;right:0;top:12px;width:100%;margin:0;height:18px"), accentColor: th.col }} />
    </div>
  );
  const controls = (
    <div style={S("display:flex;gap:8px")}>
      <button type="button" aria-label={t("replay.prev")} disabled={p.t <= 0} onClick={() => (p.setPlaying(false), p.setT(p.t - 1))} style={{ ...S("cursor:pointer;width:48px;height:48px;border-radius:12px;background:#1a1712;border:0;color:#f3ecdf;font-size:14px"), opacity: p.t <= 0 ? 0.4 : 1 }}>◀❚</button>
      <button type="button" aria-label={p.playing ? t("replay.pause") : t("replay.play")} onClick={() => p.setPlaying(!p.playing)} style={{ ...S("cursor:pointer;width:56px;height:48px;border-radius:12px;border:0;font-weight:700;font-size:15px"), background: th.col, color: th.ink }}>{p.playing ? "❚❚" : "▶"}</button>
      <button type="button" aria-label={t("replay.next")} disabled={p.t >= p.last} onClick={() => (p.setPlaying(false), p.setT(p.t + 1))} style={{ ...S("cursor:pointer;width:48px;height:48px;border-radius:12px;background:#1a1712;border:0;color:#f3ecdf;font-size:14px"), opacity: p.t >= p.last ? 0.4 : 1 }}>❚▶</button>
    </div>
  );
  const speedPill = (
    <button type="button" onClick={() => setSpeed((s) => (s === 1 ? 0.25 : 1))} aria-label={t("replay.speed")} style={S("font:600 12px 'IBM Plex Mono',monospace;color:#a89f8f;border:1px solid #3a3328;border-radius:999px;padding:8px 12px;background:none;cursor:pointer;min-height:40px")}>
      <span style={{ color: speed === 1 ? "#f3ecdf" : "#938a7a" }}>1×</span> · <span style={{ color: speed !== 1 ? "#f3ecdf" : "#938a7a" }}>¼×</span>
    </button>
  );
  const inspect = (
    <div style={S("background:#14110c;border:1px solid #2e2921;border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:6px")}>
      <span style={{ ...S("font:600 11px 'IBM Plex Mono',monospace"), color: th.col }}>{t("replay.inspect")}</span>
      {cell ? (
        <span style={S("font:500 12px 'IBM Plex Mono',monospace;color:#cfc6b6;line-height:1.6")}>
          {kind} · {t("replay.signal")} {cell.sig} · = {p.signals[cell.sig] ? 1 : 0}
          {cell.ins.length > 0 && <><br />{t("replay.inputsOf")} {cell.ins.map((s) => `${s}=${p.signals[s] ? 1 : 0}`).join(" · ")}</>}
        </span>
      ) : (
        <span style={S("font-size:13px;line-height:1.5;color:#cfc6b6")}>{t("replay.inspectHint")}</span>
      )}
      <span style={S("font:500 11px 'IBM Plex Mono',monospace;color:#938a7a")}>{t("replay.counts", { nand: L.counts.nand, latch: L.counts.latch })}</span>
    </div>
  );
  const die = (
    <div style={S("position:relative;border:1px solid #2a2419;border-radius:10px;padding:10px;background:radial-gradient(90% 90% at 50% 50%,#17120b,#070605)")}>
      <DieCanvas L={L} signals={p.signals} sel={sel} onSel={setSel} label={t("replay.dieTitle")} />
    </div>
  );
  const status = <span style={S("font:600 11px 'IBM Plex Mono',monospace;color:#7ee2a8")}>✓ {t("replay.rerun")}</span>;

  if (desk)
    return (
      <div style={S("display:flex;flex-direction:column;min-height:calc(100vh - 64px);background:#0b0a08")}>
        <div style={S("display:flex;justify-content:space-between;align-items:center;padding:14px 40px;border-bottom:1px solid #1f1b15")}>
          <span style={S("font-size:14px;color:#a89f8f")}>{t("replay.title")} · <span style={{ color: th.col }}>{pick(lang, def.name)}</span> · {t("replay.seed", { seed: replay.seed })} · {t("replay.score", { score: p.run.score })}</span>
          {status}
        </div>
        <div style={S("flex:1;display:grid;grid-template-columns:320px minmax(0,1fr);gap:24px;padding:24px 40px 0")}>
          <div style={S("display:flex;flex-direction:column;gap:16px")}>
            <div style={{ background: th.bezel, borderRadius: 18, padding: 14, boxShadow: `inset 0 0 0 2px ${th.bezelBd}` }}><Grid8 ref={grid} def={def} gap={4} radius="4px" glow={!rm} /></div>
            <div style={S("display:grid;grid-template-columns:1fr 1fr;gap:1px;background:#2e2921;border:1px solid #2e2921;border-radius:12px;overflow:hidden;font:500 10px 'IBM Plex Mono',monospace;color:#a89f8f")}>
              <div style={S("background:#14110c;padding:10px;display:flex;flex-direction:column;gap:3px")}>{t("cab.score").toUpperCase()}<span style={S("font:400 22px 'Silkscreen',monospace;color:#f3ecdf")}>{String(out.score).padStart(3, "0")}</span></div>
              <div style={S("background:#14110c;padding:10px;display:flex;flex-direction:column;gap:3px")}>{t("cab.tick").toUpperCase()}<span style={S("font:400 22px 'Silkscreen',monospace;color:#f3ecdf")}>{String(p.t).padStart(3, "0")}</span></div>
              <div style={S("background:#14110c;padding:10px;display:flex;flex-direction:column;gap:3px")}>{t("replay.input")}<span style={{ ...S("font:400 18px 'IBM Plex Mono',monospace"), color: th.col }}>{inputs}</span></div>
              <div style={S("background:#14110c;padding:10px;display:flex;flex-direction:column;gap:3px")}>{t("replay.gatesLit")}<span style={S("font:400 18px 'IBM Plex Mono',monospace;color:#f3ecdf")}>{lit}/{total}</span></div>
            </div>
            {inspect}
          </div>
          <div style={S("display:flex;flex-direction:column;gap:8px;min-width:0")}>{die}<span style={S("font:500 10px 'IBM Plex Mono',monospace;color:#938a7a")}>{t("replay.dieCaption")}</span></div>
        </div>
        <div style={S("flex:none;padding:18px 40px 22px;display:flex;align-items:center;gap:16px")}>{controls}{scrubber}{speedPill}</div>
      </div>
    );
  return (
    <div className="play-root" style={S("display:flex;flex-direction:column;background:#0b0a08;padding-bottom:16px;max-width:560px;margin:0 auto;width:100%")}>
      <div style={S("padding:12px 16px 0;display:flex;justify-content:space-between;align-items:center;gap:8px")}><a href={href("cabinet", def.id)} style={S("font-size:14px;color:#a89f8f;text-decoration:none")}>‹ {t("replay.playIt")}</a><span style={S("display:flex;gap:8px;align-items:center")}>{status}<LangPill /></span></div>
      <div style={S("padding:10px 16px 0;display:flex;justify-content:space-between;align-items:baseline")}><span style={{ ...S("font:400 18px 'Silkscreen',monospace"), color: th.col }}>{pick(lang, def.name)}</span><span style={S("font:500 11px 'IBM Plex Mono',monospace;color:#a89f8f")}>{t("replay.seed", { seed: replay.seed })}</span></div>
      <div style={S("display:flex;gap:12px;padding:12px 16px 0;align-items:stretch")}>
        <div style={{ background: th.bezel, borderRadius: 12, padding: 8, boxShadow: `inset 0 0 0 1px ${th.bezelBd}` }}><Grid8 ref={grid} def={def} cell="14px" gap={2} glow={!rm} /></div>
        <div style={S("flex:1;display:flex;flex-direction:column;justify-content:space-between;font:500 11px 'IBM Plex Mono',monospace;color:#a89f8f")}>
          <div style={S("display:flex;justify-content:space-between")}>{t("cab.score").toUpperCase()}<span style={S("color:#f3ecdf")}>{String(out.score).padStart(3, "0")}</span></div>
          <div style={S("display:flex;justify-content:space-between")}>{t("cab.tick").toUpperCase()}<span style={S("color:#f3ecdf")}>{String(p.t).padStart(3, "0")}/{p.last}</span></div>
          <div style={S("display:flex;justify-content:space-between")}>{t("replay.input")}<span style={{ color: th.col }}>{inputs}</span></div>
          <div style={S("display:flex;justify-content:space-between")}>{t("replay.gatesLit")}<span style={S("color:#f3ecdf")}>{lit}/{total}</span></div>
        </div>
      </div>
      <div style={S("margin:14px 16px 0")}>{die}</div>
      <div style={S("margin:8px 16px 0;font:500 10px 'IBM Plex Mono',monospace;color:#938a7a")}>{t("replay.dieCaption")}</div>
      <div style={S("margin:10px 16px 0")}>{inspect}</div>
      <div style={S("margin-top:auto;padding:14px 16px 0;display:flex;flex-direction:column;gap:12px")}>
        {scrubber}
        <div style={S("display:flex;justify-content:space-between;align-items:center")}>{controls}{speedPill}</div>
        <a href={href("proof")} style={S("font-size:13px;color:#cfc6b6;text-align:center;text-decoration:none")}>{t("replay.checkChain")} ↗</a>
      </div>
    </div>
  );
}

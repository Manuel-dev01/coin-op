/**
 * Cabinet detail (App 1 · 02), play (App 1 · 03) and the game-over sheet (App 1 · 04, practice variant).
 * Practice only: nothing is submitted. A run on a live tournament seed is never shareable (engine/leak.ts).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from "react";
import type { ButtonName } from "../../engine/cab1";
import type { CabinetDef } from "../../engine/cabinet";
import { KEYMAP } from "../../engine/input";
import { parseSeed, randomSeed } from "../../engine/session";
import { explorerTx } from "../../config/deployments";
import { deployment } from "../../lib/deployment";
import { usePlaySession } from "../../lib/hooks";
import { pick, useI18n, type MsgKey } from "../../lib/i18n";
import { href, navigate } from "../../lib/router";
import type { GhostRunner } from "../../engine/ghost";
import { GhostShare } from "../components/GhostShare";
import { practiceShareable, useShareGuard } from "../../lib/share";
import { S } from "../landing/css";
import { disabledBtn, factsOf, Grid8, LABEL, primaryBtn, quietBtn, secondaryBtn, themeOf, useAttract, type GridHandle } from "../app/kit";
import { DemoBadge } from "../components/Bits";
import { useSettings } from "../../lib/settings";
import { LangPill } from "../app/Shell";

// ------------------------------------------------------------------ 02 · detail

const RULES: Record<string, [ReactNode, MsgKey][]> = {
  "bit-rain": [
    [<span style={S("font:400 14px 'Silkscreen',monospace;color:#f3ecdf")}>◀ ▶</span>, "rules.br1"],
    [<span style={S("display:flex;gap:2px")}><span style={S("width:12px;height:12px;background:#ffb547")} /></span>, "rules.br2"],
    [<span style={S("display:flex;gap:2px")}><span style={S("width:12px;height:12px;background:#ffb547")} /><span style={S("width:12px;height:12px;background:#ffb547")} /></span>, "rules.br3"],
  ],
  carry: [
    [<span style={S("font:400 14px 'Silkscreen',monospace;color:#f3ecdf")}>A</span>, "rules.ca1"],
    [<span style={S("display:flex;gap:2px")}><span style={S("width:12px;height:12px;background:#73d7f0")} /></span>, "rules.ca2"],
    [<span style={S("display:flex;gap:2px")}><span style={S("width:12px;height:12px;border:2px dashed #73d7f0;box-sizing:border-box")} /></span>, "rules.ca3"],
  ],
};

export function CabinetInfo({ def }: { def: CabinetDef }) {
  const { t, lang } = useI18n();
  const th = themeOf(def);
  const g = useRef<GridHandle>(null);
  useAttract(def, g, 0x2b1d);
  const f = factsOf(def);
  const row = (k: string, v: ReactNode, last = false) => (
    <div style={{ ...S("display:flex;justify-content:space-between;padding:9px 12px;gap:12px"), borderBottom: last ? "none" : "1px solid #2e2921" }}><span style={S("color:#a89f8f")}>{k}</span><span>{v}</span></div>
  );
  return (
    <div className="play-root" style={S("display:flex;flex-direction:column;max-width:520px;margin:0 auto;width:100%")}>
      <div style={S("display:flex;justify-content:space-between;align-items:center;padding:12px 16px;font-size:14px")}>
        <a href={href("arcade")} style={S("color:#a89f8f;text-decoration:none")}>‹ {t("nav.lobbyBack")}</a>
        <span style={S("display:flex;gap:8px;align-items:center")}><DemoBadge def={def} /><LangPill /></span>
      </div>
      <div style={S("flex:1;padding:0 16px;display:flex;flex-direction:column;gap:14px")}>
        <div style={S("text-align:center;display:flex;flex-direction:column;gap:6px")}>
          <h1 style={{ ...S("margin:0;font:400 38px/1 'Silkscreen',monospace"), color: th.col, textShadow: `0 0 12px ${th.glow}` }}>{pick(lang, def.name)}</h1>
          {def.blurb && <div style={S("font-size:13px;color:#a89f8f")}>{pick(lang, def.blurb)}</div>}
        </div>
        <div style={{ alignSelf: "center", background: th.bezel, borderRadius: 16, padding: 12, boxShadow: `inset 0 0 0 2px ${th.bezelBd}` }}>
          <Grid8 ref={g} def={def} cell="22px" gap={3} radius="4px" />
        </div>
        <div style={S("display:flex;flex-direction:column;border:1px solid #2e2921;border-radius:12px;font:500 12px 'IBM Plex Mono',monospace")}>
          {row(t("info.gates"), `${f.nand} NAND`)}
          {row(t("info.memory"), `${f.latch} LATCH`)}
          {row(t("info.round"), t("info.roundV", { secs: f.secs, hz: f.hz }))}
          {row(t("info.circuit"), def.onchain ? (
            def.onchain.tx ? <a href={explorerTx(def.onchain.tx)} target="_blank" rel="noopener noreferrer" style={{ color: th.col, textDecoration: "none" }}>{`#${def.onchain.circuitId} ↗`}</a> : `#${def.onchain.circuitId}`
          ) : <span style={S("color:#938a7a")}>{t("badge.notOnchain")}</span>, true)}
        </div>
        {RULES[def.id] && (
          <div style={S("display:grid;grid-template-columns:repeat(3,1fr);gap:8px;font-size:12px;color:#cfc6b6;line-height:1.35")}>
            {RULES[def.id]!.map(([g2, k]) => (
              <div key={k} style={S("background:#1a1712;border-radius:10px;padding:10px;display:flex;flex-direction:column;gap:4px")}>{g2}{t(k)}</div>
            ))}
          </div>
        )}
      </div>
      <div style={S("flex:none;padding:12px 16px 22px;display:grid;grid-template-columns:1fr 1.3fr;gap:10px;border-top:1px solid #1f1b15;margin-top:14px")}>
        <a href={href("cabinet", def.id)} style={{ ...secondaryBtn(th, 54), flexDirection: "column", fontSize: 15, borderRadius: 14 }}>{t("info.practice")}<span style={S("font:500 10px 'IBM Plex Mono',monospace;color:#a89f8f")}>{t("info.noWallet")}</span></a>
        {deployment() ? (
          <a href={href("tournaments")} style={{ ...primaryBtn(th, 54), fontSize: 15, borderRadius: 14 }}>{t("info.enterT")}</a>
        ) : (
          <div aria-disabled="true" style={disabledBtn(54)}>{t("info.enterT")}<span style={S("font:500 10px 'IBM Plex Mono',monospace;color:#938a7a")}>{t("common.soon")}</span></div>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ 03 · play

function useCell() {
  const calc = () => {
    if (typeof window === "undefined") return 34;
    const w = (innerWidth - 88 - 28) / 8, h = (innerHeight - 400) / 8;
    return Math.max(18, Math.floor(Math.min(innerWidth >= 860 ? 52 : 34, w, h)));
  };
  const [c, set] = useState(calc);
  useEffect(() => {
    const on = () => set(calc());
    addEventListener("resize", on);
    return () => removeEventListener("resize", on);
  }, []);
  return c;
}

const PADS: { b: ButtonName; key: "left" | "right" | "a" | "b"; glyph: string; name: string }[] = [
  { b: "LEFT", key: "left", glyph: "◀", name: "LEFT" },
  { b: "RIGHT", key: "right", glyph: "▶", name: "RIGHT" },
  { b: "B", key: "b", glyph: "B", name: "B" },
  { b: "A", key: "a", glyph: "A", name: "A" },
];

function Pads({ def, haptics, onDown, onUp }: { def: CabinetDef; haptics: boolean; onDown: (b: ButtonName) => void; onUp: (b: ButtonName) => void }) {
  const { lang } = useI18n();
  const th = themeOf(def);
  const [held, setHeld] = useState(0);
  const pad = (i: number) => {
    const p = PADS[i]!;
    const used = !!def.controls[p.key];
    const label = pick(lang, def.controls[p.key]);
    const down = (e: PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      e.currentTarget.setPointerCapture?.(e.pointerId);
      if (haptics && used && navigator.vibrate) navigator.vibrate(10);
      onDown(p.b);
      setHeld((h) => h | (1 << i));
    };
    const up = (e: PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      onUp(p.b);
      setHeld((h) => h & ~(1 << i));
    };
    const on = !!(held & (1 << i));
    const round = i >= 2;
    const big = p.b === "A" ? 72 : round ? 58 : 72;
    const style = round
      ? used
        ? { ...S("border-radius:50%;display:flex;align-items:center;justify-content:center;font:400 24px 'Silkscreen',monospace;border:0"), width: big, height: big, background: th.col, color: th.ink, boxShadow: on ? `inset 0 2px 0 ${th.deep}` : `inset 0 -4px 0 ${th.deep},0 0 22px ${th.glow.replace(".7", ".35")}`, transform: on ? "translateY(2px)" : undefined }
        : { ...S("border-radius:50%;border:1.5px dashed #3a3328;display:flex;align-items:center;justify-content:center;font:400 20px 'Silkscreen',monospace;color:#5c5446;background:none"), width: big, height: big }
      : { ...S("width:72px;height:72px;border-radius:18px;display:flex;flex-direction:column;align-items:center;justify-content:center;font:400 20px 'Silkscreen',monospace;border:0"), background: on ? "#2e271d" : "#221d16", color: on ? th.col : used ? "#f3ecdf" : "#5c5446", boxShadow: on ? "inset 0 2px 0 #0b0a08" : "inset 0 -3px 0 #0b0a08", transform: on ? "translateY(2px)" : undefined };
    return (
      <button key={p.b} type="button" aria-label={label || p.name} onPointerDown={down} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up} onContextMenu={(e) => e.preventDefault()}
        style={{ ...style, cursor: "pointer", userSelect: "none", WebkitUserSelect: "none", touchAction: "none", marginBottom: p.b === "A" ? 12 : 0, WebkitTouchCallout: "none" } as React.CSSProperties}>
        {p.glyph}
        {!round && <span style={{ ...S("font:500 9px 'IBM Plex Mono',monospace"), color: on ? th.col : "#938a7a" }}>{p.name}</span>}
      </button>
    );
  };
  return (
    <div style={S("display:flex;justify-content:space-between;align-items:center;padding:0 22px 28px;touch-action:none;user-select:none")}>
      <div style={S("display:flex;gap:10px")}>{[0, 1].map(pad)}</div>
      <div style={S("display:flex;gap:12px;align-items:flex-end")}>{[2, 3].map(pad)}</div>
    </div>
  );
}

export function CabinetPage({ def, seedParam }: { def: CabinetDef; seedParam: string | null }) {
  const { t } = useI18n();
  const urlSeed = parseSeed(seedParam);
  const seed = useMemo(() => urlSeed ?? randomSeed(), [urlSeed, def.id]);
  return (
    <PlayScreen def={def} seed={seed} tag={t("play.practiceTag")} banner={def.demo ? t("cab.demoWarn") : t("play.practiceBanner")} quit={href("arcade")}
      over={(session, snap) => <GameOver def={def} session={session} snap={snap} />} />
  );
}

type Session = ReturnType<typeof usePlaySession>["session"];
type Snap = ReturnType<typeof usePlaySession>["snap"];

/** App 1 · 03: HUD, bezel screen, pads; `over` renders the sheet when the round ends. Used by practice and tournaments. */
export function PlayScreen({ def, seed, tag, banner, quit, over, onOver, ghost }: {
  def: CabinetDef; seed: number; tag: string; banner: string; quit: string;
  over: (session: Session, snap: Snap) => ReactNode; onOver?: (snap: Snap) => void;
  /** App 2 · 15: a ghost run stepped in lockstep, drawn as outlines; the HUD shows YOU / GHOST / TIME */
  ghost?: GhostRunner;
}) {
  const { t, lang } = useI18n();
  const th = themeOf(def);
  const settings = useSettings();
  const { session, snap } = usePlaySession(def, seed, onOver);
  const grid = useRef<GridHandle>(null);
  const [sound, setSound] = useState(settings.sound);
  const cell = useCell();

  useEffect(() => {
    const paint = (frame: ArrayLike<number>) => grid.current?.draw(frame, ghost ? ghost.outAt(session.snapshot().tick)?.frame ?? null : undefined);
    session.onDraw = (out) => paint(out.frame);
    paint(session.snapshot().out.frame);
    return () => {
      session.onDraw = null;
    };
  }, [session, cell, ghost]);
  useEffect(() => void (session.sfx.muted = !sound), [session, sound]);
  // The first press starts the round (the design has no start button).
  const begin = useCallback(() => {
    if (session.snapshot().phase === "ready") session.start();
  }, [session]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.repeat || !KEYMAP[e.code] || (e.target as HTMLElement | null)?.closest?.("button,a,input,textarea")) return;
      if (session.snapshot().phase === "ready") session.start();
    };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, [session]);

  const renderOver = over;
  const ended = snap.phase === "over";
  const secs = Math.max(0, Math.ceil((def.maxTicks - snap.tick) / def.tickHz));
  const lives = snap.out.lives;
  const msg = snap.phase === "ready" ? t("play.hintStart") : ended ? `${t("cab.over")}` : t("play.hintMove");
  return (
    <div className="play-root" style={{ ...S("display:flex;flex-direction:column;background:radial-gradient(120% 80% at 50% 30%,#1c1811 0%,#100e0b 70%);max-width:520px;margin:0 auto;width:100%;position:relative") }}>
      <div style={S("display:flex;justify-content:space-between;align-items:center;padding:12px 16px 4px")}>
        <a href={quit} style={S("font-size:14px;color:#a89f8f;text-decoration:none;min-height:44px;display:flex;align-items:center")}>✕ {t("play.quit")}</a>
        <div style={S("display:flex;gap:8px;align-items:center")}>
          <button type="button" aria-pressed={sound} aria-label={t("cab.sound")} onClick={() => setSound((s) => !s)} style={{ ...S("width:36px;height:36px;border-radius:10px;background:#1a1712;display:flex;align-items:center;justify-content:center;font-size:15px;border:0;cursor:pointer"), color: sound ? "#f3ecdf" : "#5c5446" }}>{sound ? "♪" : "✕"}</button>
          <span style={{ ...S("font:600 11px 'IBM Plex Mono',monospace;background:#2a2318;border-radius:999px;padding:0 10px;display:flex;align-items:center;height:28px"), color: th.col }}>{tag}</span>
        </div>
      </div>
      <div style={S("margin:6px 16px 0;background:#1a1712;border-radius:10px;padding:8px 12px;font-size:12px;color:#cfc6b6;text-align:center")}>{banner}</div>
      {ghost ? (
        <div style={S("display:grid;grid-template-columns:1fr 1fr 1fr;padding:16px 22px 8px;font:500 11px 'IBM Plex Mono',monospace;color:#a89f8f")}>
          <div style={S("display:flex;flex-direction:column;gap:2px")}><span>{t("gh.you")} <span aria-label={`${t("cab.lives")} ${lives}`} style={{ color: th.col, letterSpacing: 1 }}>{"■".repeat(lives) + "□".repeat(Math.max(0, 3 - lives))}</span></span><span style={{ ...S("font:400 24px 'Silkscreen',monospace"), color: th.col }}>{String(snap.out.score).padStart(3, "0")}</span></div>
          <div style={S("display:flex;flex-direction:column;gap:2px;align-items:center")}>{ghost.outBy(snap.tick) ? `${t("gh.ghost")} · ${t("gh.out")}` : t("gh.ghost")}<span style={S("font:400 24px 'Silkscreen',monospace;color:#a89f8f")}>{String(ghost.scoreAt(snap.tick)).padStart(3, "0")}</span></div>
          <div style={S("display:flex;flex-direction:column;gap:2px;align-items:flex-end")}>{t("cab.time").toUpperCase()}<span style={S("font:400 24px 'Silkscreen',monospace;color:#f3ecdf")}>{Math.floor(secs / 60)}:{String(secs % 60).padStart(2, "0")}</span></div>
        </div>
      ) : (
      <div style={S("display:flex;justify-content:space-between;padding:16px 26px 8px;font:500 11px 'IBM Plex Mono',monospace;color:#a89f8f")}>
        <div style={S("display:flex;flex-direction:column;gap:2px")}>{t("cab.score").toUpperCase()}<span style={S("font:400 24px 'Silkscreen',monospace;color:#f3ecdf")}>{String(snap.out.score).padStart(3, "0")}</span></div>
        <div style={S("display:flex;flex-direction:column;gap:2px;align-items:center")}>{t("cab.lives").toUpperCase()}<span aria-label={String(lives)} style={{ ...S("font:400 24px 'Silkscreen',monospace;letter-spacing:2px"), color: th.col }}>{"■".repeat(lives) + "□".repeat(Math.max(0, 3 - lives))}</span></div>
        <div style={S("display:flex;flex-direction:column;gap:2px;align-items:flex-end")}>{t("cab.time").toUpperCase()}<span style={S("font:400 24px 'Silkscreen',monospace;color:#f3ecdf")}>{Math.floor(secs / 60)}:{String(secs % 60).padStart(2, "0")}</span></div>
      </div>
      )}
      <div style={{ margin: "4px auto 0", padding: 14, borderRadius: 18, background: th.bezel, boxShadow: `inset 0 0 0 2px ${th.bezelBd},inset 0 0 40px ${th.glow.replace(".7", ".06")}`, position: "relative", opacity: ended ? 0.35 : 1 }}>
        <Grid8 ref={grid} def={def} cell={`${cell}px`} gap={4} radius="6px" fade label={pick(lang, def.name)} />
        <div style={S("position:absolute;inset:0;border-radius:18px;background:repeating-linear-gradient(0deg,rgba(0,0,0,.18) 0 1px,transparent 1px 3px);pointer-events:none")} />
      </div>
      {ghost && (
        <div aria-hidden="true" style={S("display:flex;justify-content:center;gap:16px;margin-top:10px;font:500 11px 'IBM Plex Mono',monospace;color:#a89f8f")}>
          <span style={S("display:flex;gap:6px;align-items:center")}><span style={{ width: 10, height: 10, background: th.col, borderRadius: 2 }} />{t("gh.legendYou")}</span>
          <span style={S("display:flex;gap:6px;align-items:center")}><span style={S("width:10px;height:10px;border:1.5px solid #f3ecdf;border-radius:2px;opacity:.7;box-sizing:border-box")} />{t("gh.legendGhost")}</span>
        </div>
      )}
      <div aria-live="polite" style={S("text-align:center;font:500 11px 'IBM Plex Mono',monospace;color:#938a7a;margin-top:10px;min-height:16px")}>{msg}</div>
      <div style={S("margin-top:auto;padding-top:16px")}>
        <Pads def={def} haptics={settings.haptics} onDown={(b) => (begin(), session.sfx.unlock(), session.latch.down(b))} onUp={(b) => session.latch.up(b)} />
      </div>
      {ended && renderOver(session, snap)}
    </div>
  );
}

// ------------------------------------------------------------------ 04 · game over (practice)

function GameOver({ def, session, snap }: { def: CabinetDef; session: Session; snap: Snap }) {
  const { t } = useI18n();
  const th = themeOf(def);
  const [sharing, setSharing] = useState(false);
  const guard = useShareGuard(def.id, snap.seed, true);
  const ok = guard === "allowed" && practiceShareable(def.id, snap.seed);
  const replay = ok ? href("replay", def.id, session.replayFragment) : null;
  const lives = snap.out.lives;
  return (
    <div role="dialog" aria-label={t("cab.over")} style={S("position:fixed;left:0;right:0;bottom:0;z-index:20;display:flex;justify-content:center")}>
      <div className="sheet-max" style={S("width:100%;max-width:520px;overflow-y:auto;background:#221d16;border-radius:24px 24px 0 0;box-shadow:0 -12px 40px rgba(0,0,0,.6),inset 0 1px 0 #3a3328;padding:10px 20px 24px;padding-bottom:max(24px, env(safe-area-inset-bottom));display:flex;flex-direction:column;gap:14px;box-sizing:border-box")}>
        <div style={S("width:36px;height:4px;border-radius:2px;background:#3a3328;align-self:center")} />
        <div style={S("display:flex;justify-content:space-between;align-items:flex-start")}>
          <div style={S("display:flex;flex-direction:column;gap:4px")}>
            <span style={LABEL}>{snap.timeUp ? t("cab.timeUp") : t("cab.over")}</span>
            <span style={{ ...S("font:400 56px/1 'Silkscreen',monospace"), color: th.col, textShadow: `0 0 14px ${th.glow.replace(".7", ".5")}` }}>{String(snap.out.score).padStart(3, "0")}</span>
          </div>
          <div style={S("text-align:right;font:500 11px/1.7 'IBM Plex Mono',monospace;color:#a89f8f")}>
            {t("over.ticks")} {snap.tick}/{def.maxTicks}<br />{t("cab.lives").toUpperCase()} {"■".repeat(lives) + "□".repeat(Math.max(0, 3 - lives))}<br />{t("cab.seed").toUpperCase()} {snap.seed}
          </div>
        </div>
        <div style={S("background:#1a1712;border-radius:12px;padding:12px;font-size:13.5px;line-height:1.5;color:#cfc6b6")}>{t("over.practiceBody")}</div>
        <button type="button" onClick={(e) => (e.currentTarget.blur(), session.start())} style={primaryBtn(th, 56)}>{t("cab.restart")}</button>
        <div style={S("display:grid;grid-template-columns:1fr 1fr;gap:10px")}>
          {replay ? (
            <button type="button" onClick={() => setSharing(true)} style={secondaryBtn(th)}>{t("over.challenge")}</button>
          ) : (
            <div aria-disabled="true" style={{ ...quietBtn(), color: "#938a7a", fontSize: 12, textAlign: "center", padding: "0 8px" }}>{guard === "checking" ? t("cab.shareChecking") : t("over.shareOff")}</div>
          )}
          {replay ? <a href={replay} style={quietBtn()}>{t("cab.watch")}</a> : <div aria-disabled="true" style={{ ...quietBtn(), color: "#938a7a" }}>{t("cab.watch")}</div>}
        </div>
        {guard === "blocked" && <div style={S("font-size:12px;color:#a89f8f;text-align:center;line-height:1.45")}>{t("cab.shareBlocked")}</div>}
        <button type="button" onClick={() => navigate(href("cabinet", def.id) + `?seed=${randomSeed()}`)} style={S("font-size:12px;color:#a89f8f;text-align:center;background:none;border:0;cursor:pointer;min-height:32px")}>{t("cab.newSeed")}</button>
      </div>
      {sharing && replay && <GhostShare def={def} fragment={session.replayFragment} score={snap.out.score} frame={snap.out.frame} onClose={() => setSharing(false)} />}
    </div>
  );
}

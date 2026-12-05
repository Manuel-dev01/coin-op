/**
 * Ghost challenge: App 2 · 14 (friend's landing), 15 (playing against the ghost) and 16 (result).
 * The link is untrusted: the ghost's score shown here is the one the chip produces from the link's seed and inputs.
 * Ghost games are practice. Nothing is submitted and nothing leaves the browser.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { cabinets } from "../../cabinets";
import type { CabinetDef } from "../../engine/cabinet";
import { circuitFor } from "../../engine/cabinet";
import { cleanGhostName, ghostHash, GhostError, GhostRunner, parseGhost, type Ghost } from "../../engine/ghost";
import { Machine } from "../../engine/machine";
import { deployment } from "../../lib/deployment";
import { reducedMotion } from "../../lib/dom";
import { recordGhost, recordGhostAttempt } from "../../lib/ghosts";
import { pick, translate, useI18n, type Lang } from "../../lib/i18n";
import { href, navigate } from "../../lib/router";
import { practiceShareable, useShareGuard } from "../../lib/share";
import { S } from "../landing/css";
import { disabledBtn, Grid8, LABEL, primaryBtn, quietBtn, secondaryBtn, themeOf, type GridHandle } from "../app/kit";
import { ComingSoon, LangPill } from "../app/Shell";
import { DemoBadge } from "../components/Bits";
import { GhostShare } from "../components/GhostShare";
import { PlayScreen } from "./Cabinet";

const other = (l: Lang): Lang => (l === "en" ? "zh" : "en");

export function GhostPage({ cabinetId, fragment, mode, rawName }: { cabinetId: string | undefined; fragment: string | undefined; mode: string | undefined; rawName: string | null }) {
  const { t } = useI18n();
  const def = cabinetId ? cabinets.find((c) => c.id === cabinetId) : undefined;
  const parsed = useMemo((): { ok: true; g: Ghost } | { ok: false; err: string } => {
    if (!def) return { ok: false, err: "" };
    if (!fragment) return { ok: false, err: "" };
    try {
      return { ok: true, g: parseGhost(def, fragment) };
    } catch (e) {
      return { ok: false, err: e instanceof GhostError ? e.message : String(e) };
    }
  }, [def, fragment]);
  const name = cleanGhostName(rawName);
  useEffect(() => {
    if (def && parsed.ok) recordGhost({ dir: "received", cabinet: def.id, fragment: parsed.g.fragment, score: parsed.g.score, ...(name ? { name } : {}) });
  }, [def, parsed, name]);

  if (!def || !parsed.ok) return <Damaged err={!def ? t("gh.unknownCab", { id: cabinetId ?? "—" }) : !fragment ? t("gh.noRun") : parsed.ok ? "" : parsed.err} />;
  return mode === "play" ? <GhostPlay def={def} ghost={parsed.g} name={name} /> : <Landing def={def} ghost={parsed.g} name={name} />;
}

function Damaged({ err }: { err: string }) {
  const { t, lang } = useI18n();
  return (
    <div style={S("padding:16px;display:flex;flex-direction:column;gap:14px;max-width:520px;margin:0 auto;width:100%;box-sizing:border-box")}>
      <div style={LABEL}>◐ {t("gh.kicker")}</div>
      <ComingSoon
        title={t("gh.bad")}
        body={`${err} · ${t("gh.badBody")}`}
        cta={<div style={S("display:flex;gap:8px;flex-wrap:wrap")}>{cabinets.filter((c) => !c.demo).map((c) => <a key={c.id} href={href("cabinet", c.id)} style={{ ...primaryBtn(themeOf(c), 44), padding: "0 16px", fontSize: 14 }}>▶ {pick(lang, c.name)}</a>)}</div>}
      />
    </div>
  );
}

/** Loops the ghost's own run on the small screen; one still frame (its last) with reduced motion. */
function useGhostLoop(def: CabinetDef, ghost: Ghost, grid: React.RefObject<GridHandle>) {
  useEffect(() => {
    const c = circuitFor(def);
    const log = ghost.replay.log;
    let m = new Machine(c, def.maxTicks, ghost.replay.seed);
    if (reducedMotion()) {
      for (const b of log) m.tick(b);
      grid.current?.draw(m.out.frame);
      return;
    }
    let hold = 0;
    grid.current?.draw(m.out.frame);
    const id = window.setInterval(() => {
      if (document.hidden) return;
      if (m.finished) {
        if (++hold < def.tickHz * 2) return;
        hold = 0;
        m = new Machine(c, def.maxTicks, ghost.replay.seed);
      } else m.tick(log[m.log.length]!);
      grid.current?.draw(m.out.frame);
    }, 1000 / def.tickHz);
    return () => clearInterval(id);
  }, [def, ghost, grid]);
}

function Headline({ lang, def, ghost, name, size }: { lang: Lang; def: CabinetDef; ghost: Ghost; name: string | null; size: number }) {
  const th = themeOf(def);
  const who = name ? `“${name}”` : translate(lang, "gh.friend");
  const [a, b = ""] = translate(lang, "gh.head", { who, name: pick(lang, def.name), score: "\u0000" }).split("\u0000");
  return (
    <div lang={lang === "zh" ? "zh-CN" : "en"} style={{ fontWeight: 600, fontSize: size, lineHeight: 1.15 }}>
      {a}<span style={{ fontFamily: "var(--pixel)", fontWeight: 400, color: th.col }}>{ghost.score}</span>{b}
    </div>
  );
}

function Landing({ def, ghost, name }: { def: CabinetDef; ghost: Ghost; name: string | null }) {
  const { t, lang } = useI18n();
  const th = themeOf(def);
  const g = useRef<GridHandle>(null);
  useGhostLoop(def, ghost, g);
  const secs = Math.round(def.maxTicks / def.tickHz);
  const play = ghostHash(def.id, ghost.fragment, name).replace(/(\?|$)/, "/play$1");
  return (
    <div className="play-root" style={S("display:flex;flex-direction:column;max-width:520px;margin:0 auto;width:100%")}>
      <div style={S("display:flex;justify-content:space-between;align-items:center;padding:14px 16px 0")}>
        <a href={href("arcade")} style={S("font:400 18px 'Silkscreen',monospace;color:#ffb547;text-decoration:none")}>COIN-OP</a>
        <span style={S("display:flex;gap:8px;align-items:center")}><DemoBadge def={def} /><LangPill /></span>
      </div>
      <div style={S("flex:1;padding:26px 22px 0;display:flex;flex-direction:column;gap:16px")}>
        <div style={S("font:600 11px 'IBM Plex Mono',monospace;color:#a89f8f;letter-spacing:.08em")}>◐ {translate("en", "gh.kicker")} · <span lang="zh-CN">{translate("zh", "gh.kicker")}</span></div>
        <Headline lang={lang} def={def} ghost={ghost} name={name} size={30} />
        {name && <div style={S("font:500 11px 'IBM Plex Mono',monospace;color:#8a8273;margin-top:-8px")}>{t("gh.nameNote")}</div>}
        <div style={S("font-size:15px;line-height:1.55;color:#cfc6b6")}>{t("gh.body", { secs })}</div>
        <div lang={other(lang) === "zh" ? "zh-CN" : "en"} style={S("font-size:14px;line-height:1.6;color:#a89f8f")}>
          {translate(other(lang), "gh.head", { who: name ? `“${name}”` : translate(other(lang), "gh.friend"), name: pick(other(lang), def.name), score: ghost.score })} {translate(other(lang), "gh.bodyShort", { secs })}
        </div>
        <div style={{ alignSelf: "center", background: th.bezel, borderRadius: 16, padding: 12, boxShadow: `inset 0 0 0 2px ${th.bezelBd}`, marginTop: 6 }}>
          <Grid8 ref={g} def={def} cell="22px" gap={3} radius="4px" label={t("gh.loopLabel")} />
        </div>
        <div style={S("font:500 11px 'IBM Plex Mono',monospace;color:#8a8273;text-align:center;line-height:1.6")}>
          {t("gh.verified", { score: ghost.score, ticks: ghost.nTicks })} · <a href={href("replay", def.id, ghost.fragment)} style={{ color: th.col, textDecoration: "none" }}>{t("gh.replay")}</a>
        </div>
      </div>
      <div style={S("flex:none;padding:12px 16px 22px;display:flex;flex-direction:column;gap:10px")}>
        <a href={play} style={primaryBtn(th, 56)}>▶ {t("gh.play")}</a>
      </div>
    </div>
  );
}

function GhostPlay({ def, ghost, name }: { def: CabinetDef; ghost: Ghost; name: string | null }) {
  const { t } = useI18n();
  const runner = useMemo(() => new GhostRunner(def, ghost), [def, ghost]);
  return (
    <PlayScreen def={def} seed={ghost.replay.seed} tag={t("gh.tag")} banner={`◐ ${t("gh.banner")}`} quit={ghostHash(def.id, ghost.fragment, name)} ghost={runner}
      onOver={(snap) => recordGhostAttempt(def.id, ghost.fragment, snap.out.score)}
      over={(session, snap) => <Result def={def} ghost={ghost} name={name} you={snap.out.score} seed={snap.seed} frame={snap.out.frame} fragment={() => session.replayFragment} rematch={() => session.start()} />} />
  );
}

function Result({ def, ghost, name, you, seed, frame, fragment, rematch }: {
  def: CabinetDef; ghost: Ghost; name: string | null; you: number; seed: number; frame: ArrayLike<number>; fragment: () => string; rematch: () => void;
}) {
  const { t, lang } = useI18n();
  const th = themeOf(def);
  const [share, setShare] = useState<string | null>(null);
  const guard = useShareGuard(def.id, seed, true);
  const canSend = guard === "allowed" && practiceShareable(def.id, seed);
  const verdict = you > ghost.score ? "won" : you === ghost.score ? "tie" : "lost";
  const head = { won: ["gh.won", "#7ee2a8"], tie: ["gh.tie", "#f2d15c"], lost: ["gh.lost", "#ffb547"] } as const;
  const [hk, hc] = head[verdict];
  const pad = (n: number) => String(n).padStart(3, "0");
  const live = !!deployment();
  const send = canSend ? (
    <button type="button" onClick={() => setShare(fragment())} style={verdict === "lost" ? secondaryBtn(th) : primaryBtn(th, 54)}>{verdict === "lost" ? t("gh.sendMine") : t("gh.back")}</button>
  ) : (
    <div aria-disabled="true" style={{ ...quietBtn(verdict === "lost" ? 48 : 54), color: "#938a7a", fontSize: 12, textAlign: "center", padding: "0 8px" }}>{guard === "checking" ? t("cab.shareChecking") : t("over.shareOff")}</div>
  );
  const tour = live ? <a href={href("tournaments")} style={secondaryBtn(th)}>{t("gh.tournament")}</a> : <div aria-disabled="true" style={{ ...disabledBtn(48), fontSize: 13 }}>{t("nav.tournaments")}<span style={S("font:500 10px 'IBM Plex Mono',monospace")}>{t("common.soon")}</span></div>;
  const line = (l: Lang) => translate(l, verdict === "won" ? "gh.after" : verdict === "tie" ? "gh.tieLine" : "gh.lostLine", { you, ghost: ghost.score });
  return (
    <div role="dialog" aria-label={t(hk)} style={S("position:fixed;top:0;left:0;right:0;bottom:0;z-index:20;background:#100e0b;display:flex;justify-content:center;overflow-y:auto")}>
      <div style={S("width:100%;max-width:520px;min-height:100%;display:flex;flex-direction:column")}>
        <div style={S("flex:1;padding:30px 22px 0;display:flex;flex-direction:column;gap:18px")}>
          <div aria-live="polite" style={{ ...S("font:600 11px 'IBM Plex Mono',monospace;letter-spacing:.08em"), color: hc }}>{translate("en", hk)} · <span lang="zh-CN">{translate("zh", hk)}</span></div>
          <div style={S("display:grid;grid-template-columns:1fr 1fr;gap:1px;background:#2e2921;border:1px solid #2e2921;border-radius:14px;overflow:hidden")}>
            <div style={S("background:#1f1a12;padding:16px;display:flex;flex-direction:column;gap:6px")}><span style={S("font:500 10px 'IBM Plex Mono',monospace;color:#a89f8f")}>{t("gh.you")}</span><span style={{ ...S("font:400 44px/1 'Silkscreen',monospace"), color: th.col }}>{pad(you)}</span></div>
            <div style={S("background:#1a1712;padding:16px;display:flex;flex-direction:column;gap:6px;min-width:0")}><span style={S("font:500 10px 'IBM Plex Mono',monospace;color:#a89f8f;overflow:hidden;text-overflow:ellipsis;white-space:nowrap")}>{name ? `“${name}”` : t("gh.ghost")}</span><span style={S("font:400 44px/1 'Silkscreen',monospace;color:#a89f8f")}>{pad(ghost.score)}</span></div>
          </div>
          <div style={S("font-size:15px;line-height:1.55;color:#cfc6b6")}>{line(lang)}</div>
          <div lang={other(lang) === "zh" ? "zh-CN" : "en"} style={S("font-size:14px;line-height:1.6;color:#a89f8f")}>{line(other(lang))}</div>
        </div>
        <div style={S("flex:none;padding:12px 16px 22px;padding-bottom:max(22px, env(safe-area-inset-bottom));display:flex;flex-direction:column;gap:10px")}>
          {verdict === "lost" ? <button type="button" onClick={(e) => (e.currentTarget.blur(), rematch())} style={primaryBtn(th, 54)}>{t("gh.rematch")}</button> : send}
          <div style={S("display:grid;grid-template-columns:1fr 1fr;gap:10px")}>
            {verdict === "lost" ? send : <button type="button" onClick={(e) => (e.currentTarget.blur(), rematch())} style={{ ...quietBtn(), border: "1.5px solid #3a3328", background: "none" }}>{t("gh.rematch")}</button>}
            {tour}
          </div>
          <button type="button" onClick={() => navigate(href("cabinet", def.id))} style={S("font-size:12px;color:#a89f8f;text-align:center;background:none;border:0;cursor:pointer;min-height:32px")}>{t("gh.practiceNew")}</button>
        </div>
      </div>
      {share && <GhostShare def={def} fragment={share} score={you} frame={frame} onClose={() => setShare(null)} />}
    </div>
  );
}

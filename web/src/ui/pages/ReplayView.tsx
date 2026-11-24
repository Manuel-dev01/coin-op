import { useMemo } from "react";
import type { CabinetDef } from "../../engine/cabinet";
import { BTN } from "../../engine/cab1";
import { replayFromFragment, type Replay } from "../../engine/replay";
import { useReplayPlayer } from "../../lib/hooks";
import { pick, useI18n } from "../../lib/i18n";
import { href } from "../../lib/router";
import { cabinets } from "../../cabinets";
import { DemoBadge, phosphor } from "../components/Bits";
import { DieShot } from "../components/DieShot";
import { FrameScreen } from "../components/FrameScreen";

const btnNames = (v: number) =>
  (Object.keys(BTN) as Array<keyof typeof BTN>).filter((k) => v & BTN[k]).join("+") || "—";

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

  if (!def || !parsed) {
    return (
      <>
        <h1>{t("replay.title")}</h1>
        <p className="dim">{t("replay.none")}</p>
        <div className="row">
          {cabinets.map((c) => (
            <a key={c.id} className="btn" href={href("cabinet", c.id)}>{pick(lang, c.name)}</a>
          ))}
        </div>
      </>
    );
  }
  if (!parsed.ok) {
    return (
      <>
        <h1>{t("replay.title")}</h1>
        <p className="error">{t("replay.bad", { err: parsed.err })}</p>
      </>
    );
  }
  return <ReplayPlayer def={def} replay={parsed.r} />;
}

function ReplayPlayer({ def, replay }: { def: CabinetDef; replay: Replay }) {
  const { t, lang } = useI18n();
  const p = useReplayPlayer(def, replay);
  const out = p.rec.out;
  // the reset tick (0) has no buttons; gameplay tick k used log[k-1]
  const btns = p.t === 0 ? "RESET" : btnNames(replay.log[p.t - 1] ?? 0);
  return (
    <>
      <div className="row">
        <h1 className="marquee">{pick(lang, def.name)}</h1>
        <span className="dim">{t("replay.title")}</span>
        <DemoBadge def={def} />
      </div>
      <p className="small dim">
        {t("replay.seed", { seed: replay.seed })} · {t("replay.score", { score: p.run.score })}
      </p>
      <div className="replay-layout" style={phosphor(def)}>
        <div className="player">
          <div className="hud">
            <span><span className="label">{t("cab.score")}</span><span className="pixel">{String(out.score).padStart(3, "0")}</span></span>
            <span><span className="label">{t("cab.lives")}</span><span className="lives" aria-label={String(out.lives)}>{"■".repeat(out.lives) + "□".repeat(Math.max(0, 3 - out.lives))}</span></span>
            <span>{out.over ? t("cab.over") : ""}</span>
          </div>
          <FrameScreen def={def} frame={out.frame} />
          <input
            className="scrub"
            aria-label={t("cab.tick")}
            type="range"
            min={0}
            max={p.last}
            value={p.t}
            onChange={(e) => {
              p.setPlaying(false);
              p.setT(Number(e.currentTarget.value));
            }}
          />
          <div className="row">
            <button className="btn btn-small" type="button" onClick={() => (p.setPlaying(false), p.setT(p.t - 1))}>{t("replay.prev")}</button>
            <button className="btn btn-primary" type="button" onClick={() => p.setPlaying(!p.playing)}>
              {p.playing ? t("replay.pause") : t("replay.play")}
            </button>
            <button className="btn btn-small" type="button" onClick={() => (p.setPlaying(false), p.setT(p.t + 1))}>{t("replay.next")}</button>
          </div>
          <p className="small mono">
            {t("replay.tickOf", { t: p.t, n: p.last })} · {t("replay.inputs", { btns })}
          </p>
        </div>
        <div>
          <h2>{t("replay.dieTitle")}</h2>
          <p className="small dim">{t("replay.dieHelp")}</p>
          <DieShot circuit={p.circuit} signals={p.signals} />
        </div>
      </div>
    </>
  );
}

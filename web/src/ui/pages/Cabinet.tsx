import { useEffect, useMemo, useRef, useState } from "react";
import { bytesToHex } from "@coin-op/sim";
import type { CabinetDef } from "../../engine/cabinet";
import { parseSeed, randomSeed } from "../../engine/session";
import { usePlaySession } from "../../lib/hooks";
import { copyText } from "../../lib/dom";
import { pick, useI18n } from "../../lib/i18n";
import { href, navigate, shareUrl } from "../../lib/router";
import { DemoBadge } from "../components/Bits";
import { FrameScreen, type FrameScreenHandle } from "../components/FrameScreen";
import { TouchControls } from "../components/TouchControls";

export function CabinetPage({ def, seedParam }: { def: CabinetDef; seedParam: string | null }) {
  const { t, lang } = useI18n();
  const urlSeed = parseSeed(seedParam);
  const seed = useMemo(() => urlSeed ?? randomSeed(), [urlSeed, def.id]);
  const { session, snap } = usePlaySession(def, seed);
  const screen = useRef<FrameScreenHandle>(null);
  const [sound, setSound] = useState(true);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    session.onDraw = (out, alpha) => screen.current?.draw(out.frame, alpha);
    session.onDraw(session.snapshot().out, 0);
    return () => {
      session.onDraw = null;
    };
  }, [session]);
  useEffect(() => {
    session.sfx.muted = !sound;
  }, [session, sound]);

  // A starts / restarts the round from the keyboard too.
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (snap.phase !== "playing" && (e.code === "KeyZ" || e.code === "Space" || e.code === "Enter")) {
        e.preventDefault();
        session.start();
      }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [session, snap.phase]);

  const packed = snap.phase === "over" ? session.packedLog : null;
  const replayHash = snap.phase === "over" ? href("replay", def.id, session.replayFragment) : null;
  const newSeed = () => navigate(href("cabinet", def.id) + `?seed=${randomSeed()}`);

  return (
    <div className="player">
      <div className="row">
        <h2 style={{ margin: 0 }}>{pick(lang, def.name)}</h2>
        <DemoBadge def={def} />
      </div>
      {def.demo && <div className="notice small">{t("cab.demoWarn")}</div>}

      <div className="hud">
        <span>{t("cab.score")} <b>{snap.out.score}</b></span>
        <span>{t("cab.lives")} <b>{"♥".repeat(snap.out.lives) || "0"}</b></span>
        <span>{t("cab.tick")} {snap.tick}/{def.maxTicks}</span>
      </div>

      <FrameScreen ref={screen} def={def}>
        {snap.phase !== "playing" && (
          <div className="screen-overlay">
            {snap.phase === "ready" ? (
              <>
                <div className="big">{t("cab.ready")}</div>
                <button className="btn btn-primary" type="button" onClick={() => session.start()}>{t("cab.start")}</button>
              </>
            ) : (
              <>
                <div className="big">{snap.timeUp ? t("cab.timeUp") : t("cab.over")}</div>
                <div>{t("cab.finalScore", { score: snap.out.score })}</div>
                <div className="row">
                  <button className="btn btn-primary" type="button" onClick={() => session.start()}>{t("cab.restart")}</button>
                  {replayHash && <a className="btn" href={replayHash}>{t("cab.watch")}</a>}
                </div>
              </>
            )}
          </div>
        )}
      </FrameScreen>

      <TouchControls latch={session.latch} def={def} onGesture={() => session.sfx.unlock()} />

      <div className="row small dim">
        <span>{t("cab.seed")} <span className="mono">{snap.seed}</span></span>
        <button className="btn btn-small" type="button" onClick={newSeed} disabled={snap.phase === "playing"}>{t("cab.newSeed")}</button>
        <button className="btn btn-small" type="button" onClick={() => setSound((s) => !s)}>
          {t("cab.sound")}: {sound ? t("cab.on") : t("cab.off")}
        </button>
      </div>
      <p className="small dim">{t("cab.practice")} {t("cab.keys")}</p>

      {packed && replayHash && (
        <div className="replay-box card">
          <p className="small">{t("cab.replayBytes", { ticks: snap.tick, bytes: packed.length })}</p>
          <label className="small dim">{t("cab.replayHex")}</label>
          <textarea readOnly value={bytesToHex(packed)} onFocus={(e) => e.currentTarget.select()} />
          <div className="row">
            <button
              className="btn btn-small"
              type="button"
              onClick={async () => {
                setCopied(await copyText(shareUrl(replayHash)));
                setTimeout(() => setCopied(false), 1500);
              }}
            >
              {copied ? t("cab.copied") : t("cab.copy")}
            </button>
            <a className="btn btn-small" href={replayHash}>{t("cab.watch")}</a>
          </div>
        </div>
      )}
    </div>
  );
}

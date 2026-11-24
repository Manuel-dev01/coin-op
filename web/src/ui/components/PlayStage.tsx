import { useEffect, useRef, useState, type ReactNode } from "react";
import type { CabinetDef } from "../../engine/cabinet";
import type { PlaySession, Snapshot } from "../../engine/session";
import { useI18n } from "../../lib/i18n";
import { FrameScreen, type FrameScreenHandle } from "./FrameScreen";
import { TouchControls } from "./TouchControls";
import { phosphor } from "./Bits";

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/** Screen, HUD, overlay and controls for one PlaySession. Used by practice and by tournament play. */
export function PlayStage({ def, session, snap, over }: { def: CabinetDef; session: PlaySession; snap: Snapshot; over?: ReactNode }) {
  const { t } = useI18n();
  const screen = useRef<FrameScreenHandle>(null);
  const [sound, setSound] = useState(true);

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
  // A starts / restarts the round from the keyboard too (not while a button or field has the focus).
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && /^(BUTTON|INPUT|TEXTAREA|A|SUMMARY|LABEL)$/.test(el.tagName)) return;
      if (document.querySelector(".scrim")) return;
      if (snap.phase !== "playing" && (e.code === "KeyZ" || e.code === "Space" || e.code === "Enter")) {
        e.preventDefault();
        session.start();
      }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [session, snap.phase]);

  const start = (e: { currentTarget: HTMLElement }) => {
    e.currentTarget.blur(); // so that Space / Z play instead of pressing this button
    session.start();
  };
  const left = Math.ceil((def.maxTicks - snap.tick) / def.tickHz);
  return (
    <div className="player" style={phosphor(def)}>
      <div className="hud">
        <span><span className="label">{t("cab.score")}</span><span className="pixel">{String(snap.out.score).padStart(3, "0")}</span></span>
        <span><span className="label">{t("cab.lives")}</span><span className="lives" aria-label={String(snap.out.lives)}>{"■".repeat(snap.out.lives) + "□".repeat(Math.max(0, 3 - snap.out.lives))}</span></span>
        <span><span className="label">{t("cab.time")}</span><span className="pixel">{mmss(left)}</span></span>
      </div>
      <FrameScreen ref={screen} def={def}>
        {snap.phase !== "playing" && (
          <div className="screen-overlay">
            {snap.phase === "ready" ? (
              <button className="btn btn-primary" type="button" onClick={start}>▶ {t("cab.start")}</button>
            ) : (
              <>
                <div className="marquee">{snap.timeUp ? t("cab.timeUp") : t("cab.over")}</div>
                <div className="pixel">{String(snap.out.score).padStart(3, "0")}</div>
                <button className="btn btn-primary" type="button" onClick={start}>{t("cab.restart")}</button>
                {over}
              </>
            )}
          </div>
        )}
      </FrameScreen>
      <TouchControls latch={session.latch} def={def} onGesture={() => session.sfx.unlock()} />
      <div className="row small dim">
        <button className="btn btn-small" type="button" aria-pressed={sound} onClick={() => setSound((s) => !s)}>
          ♪ {t("cab.sound")}: {sound ? `✓ ${t("cab.on")}` : `✗ ${t("cab.off")}`}
        </button>
        <span className="keys">{t("cab.keys")}</span>
      </div>
    </div>
  );
}

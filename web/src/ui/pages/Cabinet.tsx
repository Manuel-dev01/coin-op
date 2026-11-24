import { useMemo, useState } from "react";
import { bytesToHex } from "@coin-op/sim";
import type { CabinetDef } from "../../engine/cabinet";
import { parseSeed, randomSeed } from "../../engine/session";
import { usePlaySession } from "../../lib/hooks";
import { copyText } from "../../lib/dom";
import { pick, useI18n } from "../../lib/i18n";
import { href, navigate, shareUrl } from "../../lib/router";
import { practiceShareable, useShareGuard } from "../../lib/share";
import { ChainBadge, DemoBadge, phosphor } from "../components/Bits";
import { PlayStage } from "../components/PlayStage";

export function CabinetPage({ def, seedParam }: { def: CabinetDef; seedParam: string | null }) {
  const { t, lang } = useI18n();
  const urlSeed = parseSeed(seedParam);
  const seed = useMemo(() => urlSeed ?? randomSeed(), [urlSeed, def.id]);
  const { session, snap } = usePlaySession(def, seed);
  const [copied, setCopied] = useState(false);

  // A run on a running tournament's seed is never shareable, not even as practice (engine/leak.ts).
  const over = snap.phase === "over";
  const guard = useShareGuard(def.id, snap.seed, over);
  const shareable = over && guard === "allowed" && practiceShareable(def.id, snap.seed);
  const packed = shareable ? session.packedLog : null;
  const replayHash = shareable ? href("replay", def.id, session.replayFragment) : null;
  const newSeed = () => navigate(href("cabinet", def.id) + `?seed=${randomSeed()}`);

  return (
    <div className="stack" style={phosphor(def)}>
      <a className="small" href={href("arcade")}>‹ {t("nav.play")}</a>
      <div className="row between">
        <h1 className="marquee">{pick(lang, def.name)}</h1>
        <span className="row"><DemoBadge def={def} /><ChainBadge def={def} /></span>
      </div>
      {def.demo && <div className="notice warn-n">{t("cab.demoWarn")}</div>}

      <PlayStage def={def} session={session} snap={snap} over={replayHash && <a className="btn" href={replayHash}>{t("cab.watch")}</a>} />

      <div className="player">
        <div className="stack">
          <div className="row small dim">
            <span>{t("cab.seed")} <span className="mono">{snap.seed}</span></span>
            <button className="btn btn-small" type="button" onClick={newSeed} disabled={snap.phase === "playing"}>{t("cab.newSeed")}</button>
          </div>
          <p className="small dim">{t("cab.practice")}</p>
        </div>

        {over && !replayHash && guard !== "allowed" && (
          <div className="notice">{t(guard === "checking" ? "cab.shareChecking" : guard === "blocked" ? "cab.shareBlocked" : "cab.shareUnknown")}</div>
        )}
        {packed && replayHash && (
          <div className="card">
            <p className="small">{t("cab.replayBytes", { ticks: snap.tick, bytes: packed.length })}</p>
            <label className="label">{t("cab.replayHex")}</label>
            <textarea readOnly value={bytesToHex(packed)} onFocus={(e) => e.currentTarget.select()} />
            <div className="row">
              <button
                className="btn btn-small"
                type="button"
                onClick={async () => {
                  if (!practiceShareable(def.id, snap.seed)) return;
                  setCopied(await copyText(shareUrl(replayHash)));
                  setTimeout(() => setCopied(false), 1500);
                }}
              >
                {copied ? `✓ ${t("cab.copied")}` : t("cab.copy")}
              </button>
              <a className="btn btn-small" href={replayHash}>{t("cab.watch")}</a>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

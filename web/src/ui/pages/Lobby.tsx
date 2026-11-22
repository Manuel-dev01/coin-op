import { cabinetErrors, cabinets } from "../../cabinets";
import { circuitFor } from "../../engine/cabinet";
import { pick, useI18n } from "../../lib/i18n";
import { href } from "../../lib/router";
import { ChainBadge, DemoBadge } from "../components/Bits";

export function Lobby() {
  const { t, lang } = useI18n();
  const anyDemo = cabinets.some((c) => c.demo);
  return (
    <>
      <h1>{t("app.name")}</h1>
      <p className="dim">{t("app.tagline")}</p>

      <h2>{t("lobby.cabinets")}</h2>
      {anyDemo && <div className="notice">{t("lobby.demoNote")}</div>}
      {cabinets.length === 0 && <p className="dim">{t("lobby.empty")}</p>}
      <div className="grid">
        {cabinets.map((def) => {
          const info = circuitFor(def).info;
          return (
            <div className="card cab-card" key={def.id}>
              <h3>
                {pick(lang, def.name)} <DemoBadge def={def} />
              </h3>
              {def.blurb && <p className="small dim">{pick(lang, def.blurb)}</p>}
              <p className="small mono">
                {t("lobby.cells", { nand: info.gateCount - info.nState, latch: info.nState })} ·{" "}
                {t("lobby.tick", { hz: def.tickHz, secs: Math.round(def.maxTicks / def.tickHz) })}
              </p>
              <div className="row">
                <a className="btn btn-primary" href={href("cabinet", def.id)}>{t("lobby.play")}</a>
                <ChainBadge def={def} />
              </div>
            </div>
          );
        })}
      </div>
      {cabinetErrors.length > 0 && (
        <div className="card">
          <p className="error">{t("lobby.errors")}</p>
          <ul className="mono">{cabinetErrors.map((e) => <li key={e}>{e}</li>)}</ul>
        </div>
      )}

      <h2>{t("lobby.tournaments")}</h2>
      <p className="dim">{t("lobby.noTournaments")}</p>
    </>
  );
}

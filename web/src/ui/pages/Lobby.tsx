import { cabinetErrors, cabinets } from "../../cabinets";
import { circuitFor, type CabinetDef } from "../../engine/cabinet";
import { deployment } from "../../lib/app";
import { pick, useI18n } from "../../lib/i18n";
import { href } from "../../lib/router";
import { Attract } from "../components/Attract";
import { ChainBadge, DemoBadge, phosphor } from "../components/Bits";

export function CabinetCard({ def }: { def: CabinetDef }) {
  const { t, lang } = useI18n();
  const info = circuitFor(def).info;
  return (
    <div className="card" style={phosphor(def)}>
      <div className="row between">
        <h3 className="marquee">{pick(lang, def.name)}</h3>
        <span className="row"><DemoBadge def={def} /><ChainBadge def={def} /></span>
      </div>
      <div className="bezel" aria-hidden="true"><Attract def={def} /></div>
      {def.blurb && <p className="small">{pick(lang, def.blurb)}</p>}
      <p className="label">
        {t("lobby.cells", { nand: info.gateCount - info.nState, latch: info.nState })} · {t("lobby.tick", { hz: def.tickHz, secs: Math.round(def.maxTicks / def.tickHz) })}
      </p>
      <a className="btn btn-primary" href={href("cabinet", def.id)}>▶ {t("lobby.play")}</a>
    </div>
  );
}

export function Lobby() {
  const { t } = useI18n();
  const demo = cabinets.filter((c) => c.demo);
  return (
    <>
      <div className="row between">
        <h1>{t("lobby.cabinets")}</h1>
        <span className="small dim">{t("lobby.practiceNote")}</span>
      </div>
      {cabinets.length === 0 && <p className="dim">{t("lobby.empty")}</p>}
      <div className="grid grid-3">
        {cabinets.filter((c) => !c.demo).map((def) => <CabinetCard key={def.id} def={def} />)}
        <div className="card empty">
          <h3>{t("lobby.create")}</h3>
          <p className="small dim">{t("lobby.createBody")}</p>
          <span className="badge badge-dim">{t("common.soon")}</span>
        </div>
      </div>

      <h2>{t("lobby.today")}</h2>
      <a className="card" href={href("tournaments")} style={{ textDecoration: "none", color: "inherit" }}>
        <h3>{deployment() ? t("t.title") : t("t.notLive")}</h3>
        <p className="small dim">{deployment() ? t("t.free") : t("t.notLiveBody")}</p>
        <b style={{ color: "var(--amber)" }}>{t("t.open")}</b>
      </a>

      {demo.length > 0 && (
        <>
          <div className="notice warn-n">{t("lobby.demoNote")}</div>
          <div className="grid grid-3">{demo.map((def) => <CabinetCard key={def.id} def={def} />)}</div>
        </>
      )}
      {cabinetErrors.length > 0 && (
        <div className="card">
          <p className="error">✗ {t("lobby.errors")}</p>
          <ul className="mono">{cabinetErrors.map((e) => <li key={e}>{e}</li>)}</ul>
        </div>
      )}
    </>
  );
}

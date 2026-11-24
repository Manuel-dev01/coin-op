import { cabinets } from "../../cabinets";
import { circuitFor } from "../../engine/cabinet";
import { deployment } from "../../lib/app";
import { pick, useI18n, type MsgKey } from "../../lib/i18n";
import { href } from "../../lib/router";
import { Attract } from "../components/Attract";
import { phosphor } from "../components/Bits";
import { CabinetCard } from "./Lobby";

export function Landing() {
  const { t, lang } = useI18n();
  const real = cabinets.filter((c) => !c.demo);
  const hero = real.find((c) => c.id === "bit-rain") ?? real[0] ?? cabinets[0];
  if (!hero) return <p className="error">{t("lobby.empty")}</p>;
  const gates = circuitFor(hero).info.gateCount;
  const acts = ["c1", "c2", "c3", "c4"] as const;
  return (
    <div style={phosphor(hero)}>
      <section className="hero">
        <div className="stack">
          <h1>{t("land.h1a")}<br />{t("land.h1b")}</h1>
          <p style={{ color: "var(--soft)" }}>{t("land.sub")}</p>
          <a className="btn btn-primary btn-block" href={href("cabinet", hero.id)}>▶ {t("land.play")} · {pick(lang, hero.name)}</a>
          <div className="row between">
            <span className="small dim">{t("land.note")}</span>
            <a className="btn btn-quiet" href={href("proof")}>{t("land.verify")}</a>
          </div>
        </div>
        <div className="stack center">
          <Attract def={hero} />
          <span className="label">{t("land.loop", { name: pick(lang, hero.name) })}</span>
        </div>
      </section>

      <div className="acts">
        {acts.map((k) =>
          k === "c1" && !hero.onchain ? null : (
            <section className="act" key={k}>
              <span className="label">{t(`land.${k}k` as MsgKey)}</span>
              <h2>{t(`land.${k}t` as MsgKey)}</h2>
              <p>{t(`land.${k}b` as MsgKey, { gates, id: hero.onchain?.circuitId ?? "" })}</p>
            </section>
          ),
        )}
      </div>

      <section className="act">
        <h2>{t("land.floor")}</h2>
        <div className="grid">{real.map((d) => <CabinetCard key={d.id} def={d} />)}</div>
      </section>

      <section className="act">
        <h2>{t("land.tourn")}</h2>
        <p>{deployment() ? t("t.free") : t("t.notLiveBody")}</p>
        <div className="row"><a className="btn btn-second" href={href("tournaments")}>{t("nav.tournaments")}</a></div>
        <p className="small dim">{t("land.sponsor")}</p>
      </section>

      <section className="act">
        <h2>{t("land.limits")}</h2>
        <div className="grid">
          {["1", "2", "3", "4"].map((n) => (
            <div className="card" key={n}>
              <h3>{t(`land.l${n}h` as MsgKey)}</h3>
              <p className="small">{t(`land.l${n}b` as MsgKey)}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="act">
        <h2>{t("land.faq")}</h2>
        {["1", "2", "3", "4"].map((n) => (
          <details key={n}>
            <summary>{t(`land.q${n}` as MsgKey)}</summary>
            <p>{t(`land.a${n}` as MsgKey)}</p>
          </details>
        ))}
      </section>
    </div>
  );
}

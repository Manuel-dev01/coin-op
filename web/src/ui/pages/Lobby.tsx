/** Lobby: designs App 1 · 01 (mobile) and App 3 · D1 (desktop). Cabinet cards run their real chips in attract mode. */
import { useRef } from "react";
import { cabinetErrors, cabinets } from "../../cabinets";
import type { CabinetDef } from "../../engine/cabinet";
import { explorerTx } from "../../config/deployments";
import { deployment } from "../../lib/app";
import { pick, useI18n } from "../../lib/i18n";
import { href } from "../../lib/router";
import { S } from "../landing/css";
import { factsOf, Grid8, LABEL, primaryBtn, SMALL_MONO, themeOf, useAttract, type GridHandle } from "../app/kit";
import { useDesk } from "../app/Shell";
import { DemoBadge } from "../components/Bits";

function Screen({ def, cell, pad = 7, gap = 2 }: { def: CabinetDef; cell?: string; pad?: number; gap?: number }) {
  const g = useRef<GridHandle>(null);
  useAttract(def, g);
  const t = themeOf(def);
  return (
    <div style={{ background: t.bezel, borderRadius: 10, padding: pad, boxShadow: `inset 0 0 0 1px ${t.bezelBd}` }}>
      <Grid8 ref={g} def={def} cell={cell} gap={gap} />
    </div>
  );
}

function Facts({ def }: { def: CabinetDef }) {
  const { t } = useI18n();
  const f = factsOf(def);
  const th = themeOf(def);
  return (
    <div style={SMALL_MONO}>
      {t("lobby.cells", { nand: f.nand, latch: f.latch })} · {f.secs} s
      {def.onchain && <> · <a href={def.onchain.tx ? explorerTx(def.onchain.tx) : undefined} target="_blank" rel="noopener noreferrer" style={{ color: th.col, textDecoration: "none" }}>#{def.onchain.circuitId} ↗</a></>}
    </div>
  );
}

/** Tournament banner: honest "coming soon" until the contracts are live (launch scope). */
function TournamentBanner({ desk }: { desk?: boolean }) {
  const { t } = useI18n();
  const live = !!deployment();
  return (
    <a href={href("tournaments")} style={{ ...S("background:linear-gradient(135deg,#2a2113,#1a1712);border:1px solid #3a3328;border-radius:16px;padding:14px;display:flex;flex-direction:column;gap:10px;text-decoration:none;color:#f3ecdf"), padding: desk ? 18 : 14 }}>
      <div style={S("display:flex;justify-content:space-between;font:600 10.5px 'IBM Plex Mono',monospace")}>
        <span style={{ color: live ? "#7ee2a8" : "#a89f8f" }}>{live ? "◉ " + t("t.title").toUpperCase() : "○ " + t("lobby.soonTag")}</span>
      </div>
      <div style={S("font-weight:600;font-size:17px")}>{live ? t("t.free") : t("t.notLive")}</div>
      <div style={S("display:flex;justify-content:space-between;align-items:flex-end;gap:12px")}>
        <span style={S("font-size:13px;color:#cfc6b6;line-height:1.4")}>{live ? "" : t("lobby.soonBody")}</span>
        <span style={S("font-weight:600;color:#ffb547;font-size:14px;white-space:nowrap")}>{live ? `${t("t.open")}` : `${t("nav.tournaments")} ›`}</span>
      </div>
    </a>
  );
}

function Card({ def }: { def: CabinetDef }) {
  const { lang, t } = useI18n();
  const th = themeOf(def);
  return (
    <div style={{ ...S("border-radius:16px;padding:12px;display:flex;gap:14px"), background: th.card, border: `1px solid ${th.cardBd}` }}>
      <div style={S("width:104px;flex:none")}><Screen def={def} /></div>
      <div style={S("display:flex;flex-direction:column;gap:6px;flex:1;min-width:0")}>
        <a href={href("cabinet", def.id, "info")} style={{ ...S("font:400 18px 'Silkscreen',monospace;text-decoration:none"), color: th.col }}>{pick(lang, def.name)}</a>
        {def.blurb && <div style={S("font-size:13px;color:#cfc6b6;line-height:1.35")}>{pick(lang, def.blurb)}</div>}
        <Facts def={def} />
        <DemoBadge def={def} />
        <a href={href("cabinet", def.id)} style={{ ...primaryBtn(th, 40), marginTop: "auto", fontSize: 14, borderRadius: 10, boxShadow: `inset 0 -3px 0 ${th.deep}` }}>▶ {t("lobby.play")}</a>
      </div>
    </div>
  );
}

function CreateSlot() {
  const { t } = useI18n();
  return (
    <a href={href("create")} style={S("border:1.5px dashed #3a3328;border-radius:16px;padding:14px;display:flex;justify-content:space-between;align-items:center;gap:12px;text-decoration:none;color:#f3ecdf")}>
      <div style={S("display:flex;flex-direction:column;gap:3px")}><span style={S("font-weight:600;font-size:14px")}>{t("lobby.create")}</span><span style={S("font-size:12px;color:#a89f8f")}>{t("lobby.createShort")}</span></div>
      <span style={S("color:#ffb547;font-weight:600;font-size:13px;white-space:nowrap")}>{t("nav.create")} ›</span>
    </a>
  );
}

export function Lobby() {
  const { t, lang } = useI18n();
  const desk = useDesk();
  const real = cabinets.filter((c) => !c.demo);
  const demo = cabinets.filter((c) => c.demo);
  const hero = real.find((c) => c.id === "bit-rain") ?? real[0];
  const errors = cabinetErrors.length > 0 && (
    <div style={S("font:500 12px 'IBM Plex Mono',monospace;color:#ff8a6b")}>✗ {t("lobby.errors")} {cabinetErrors.join(" · ")}</div>
  );
  if (!desk || !hero)
    return (
      <div style={S("display:flex;flex-direction:column;gap:14px;padding:4px 16px 0")}>
        <TournamentBanner />
        <div style={LABEL}>{t("lobby.cabinetsLabel")}</div>
        {real.map((d) => <Card key={d.id} def={d} />)}
        <CreateSlot />
        {demo.length > 0 && <div style={LABEL}>{t("lobby.demoLabel")}</div>}
        {demo.map((d) => <Card key={d.id} def={d} />)}
        {errors}
      </div>
    );
  const th = themeOf(hero);
  const others = real.filter((d) => d !== hero);
  const f = factsOf(hero);
  return (
    <div style={S("display:grid;grid-template-columns:minmax(0,1.5fr) minmax(0,1fr);gap:28px;padding:28px 40px;max-width:1360px;margin:0 auto;width:100%;box-sizing:border-box;min-height:calc(100vh - 64px)")}>
      <div style={S("display:flex;flex-direction:column;gap:20px")}>
        <div style={S("flex:1;background:radial-gradient(80% 80% at 30% 50%,#1f1910,#14110c);border:1px solid #2e2921;border-radius:20px;padding:28px;display:grid;grid-template-columns:auto 1fr;gap:32px;align-items:center")}>
          <div style={{ background: th.bezel, borderRadius: 18, padding: 16, boxShadow: `inset 0 0 0 2px ${th.bezelBd},inset 0 0 40px rgba(255,181,71,.06)` }}>
            <HeroGrid def={hero} />
          </div>
          <div style={S("display:flex;flex-direction:column;gap:14px")}>
            <span style={S("font:500 11px 'IBM Plex Mono',monospace;color:#a89f8f;letter-spacing:.1em")}>{t("lobby.cabinetN", { n: "01" })}</span>
            <span style={{ ...S("font:400 48px/1 'Silkscreen',monospace"), color: th.col, textShadow: `0 0 14px ${th.glow}` }}>{pick(lang, hero.name)}</span>
            {hero.blurb && <span style={S("font-size:16px;line-height:1.55;color:#cfc6b6")}>{pick(lang, hero.blurb)}</span>}
            <span style={S("font:500 12px 'IBM Plex Mono',monospace;color:#938a7a")}>
              {t("lobby.cells", { nand: f.nand, latch: f.latch })}
              {hero.onchain?.tx && <> · <a href={explorerTx(hero.onchain.tx)} target="_blank" rel="noopener noreferrer" style={{ color: th.col, textDecoration: "none" }}>{t("lobby.circuit", { id: hero.onchain.circuitId })} ↗</a></>}
            </span>
            <div style={S("display:flex;gap:10px;margin-top:6px;flex-wrap:wrap")}>
              <a href={href("cabinet", hero.id)} style={{ ...primaryBtn(th, 52), fontSize: 16, padding: "0 22px" }}>▶ {t("lobby.playNoWallet")}</a>
              <a href={href("cabinet", hero.id, "info")} style={S("height:52px;padding:0 18px;border-radius:14px;border:1.5px solid #3a3328;display:flex;align-items:center;font-weight:500;color:#f3ecdf;text-decoration:none")}>{t("lobby.rules")}</a>
            </div>
            <span style={S("font:500 11px 'IBM Plex Mono',monospace;color:#938a7a")}>{t("cab.keys")}</span>
          </div>
        </div>
        <div style={S("display:grid;grid-template-columns:repeat(3,1fr);gap:14px")}>
          {others.map((d) => {
            const o = themeOf(d);
            return (
              <a key={d.id} href={href("cabinet", d.id)} style={{ ...S("border-radius:16px;padding:14px;display:flex;gap:12px;align-items:center;text-decoration:none"), background: o.card, border: `1px solid ${o.cardBd}` }}>
                <div style={S("width:72px;flex:none")}><Screen def={d} pad={5} gap={1.5} /></div>
                <div style={S("display:flex;flex-direction:column;gap:4px")}>
                  <span style={{ ...S("font:400 15px 'Silkscreen',monospace"), color: o.col }}>{pick(lang, d.name)}</span>
                  <span style={S("font-size:12px;color:#a89f8f")}>{factsOf(d).gates} {t("lobby.gatesWord")}</span>
                  <span style={{ fontSize: 13, color: o.col, fontWeight: 600 }}>{t("lobby.play")} ›</span>
                </div>
              </a>
            );
          })}
          <CreateSlot />
        </div>
        {errors}
      </div>
      <div style={S("display:flex;flex-direction:column;gap:14px")}>
        <div style={S("display:flex;justify-content:space-between;align-items:baseline")}><span style={S("font-weight:600;font-size:20px")}>{t("nav.tournaments")}</span><a href={href("tournaments")} style={S("font-size:13px;color:#a89f8f;text-decoration:none")}>{t("lobby.all")} ›</a></div>
        <TournamentBanner desk />
        <div style={S("margin-top:auto;font-size:12px;color:#938a7a;line-height:1.5")}>{t("lobby.limitsLine")} <a href={href("about")} style={S("color:#ffb547;text-decoration:none")}>{t("lobby.limitsLink")} ›</a></div>
      </div>
    </div>
  );
}

function HeroGrid({ def }: { def: CabinetDef }) {
  const g = useRef<GridHandle>(null);
  useAttract(def, g);
  return <Grid8 ref={g} def={def} cell="34px" gap={5} radius="5px" />;
}

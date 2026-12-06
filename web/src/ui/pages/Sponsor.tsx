/**
 * Sponsor (App 3 · 22, 23). The payout calculator uses TournamentHub's exact rules (createTournament / finalize). Funding
 * (approve USDT0, then createTournament from the sponsor's wallet) and the report from chain load with the tournament
 * code (SponsorFund.tsx) while the contracts are deployed.
 */
import { lazy, Suspense, useMemo, useState } from "react";
import { cabinets } from "../../cabinets";
import { formatUnits } from "../../lib/format";
import { pick, useI18n } from "../../lib/i18n";
import { href } from "../../lib/router";
import { S } from "../landing/css";
import { deployment } from "../../lib/deployment";
import { disabledBtn, LABEL, themeOf } from "../app/kit";
import { ComingSoon } from "../app/Shell";

const FundPanel = lazy(() => import("./SponsorFund").then((m) => ({ default: m.FundPanel })));
const SponsorReports = lazy(() => import("./SponsorFund").then((m) => ({ default: m.SponsorReports })));

const PRESETS: Record<"top3" | "top10", number[]> = {
  top3: [5000, 2500, 1000],
  top10: [3000, 2000, 1200, 800, 600, 500, 400, 300, 200, 100],
};
const DECIMALS = 6; // USDT0

/** Legs as TournamentHub.finalize schedules them when every rank is filled: amounts round down, the rest goes back to the sponsor. */
export function legs(pool: bigint, prizeBps: number[], creatorBps: number, platformBps: number) {
  const prizes = prizeBps.map((b) => (pool * BigInt(b)) / 10000n);
  const creator = (pool * BigInt(creatorBps)) / 10000n;
  const platform = (pool * BigInt(platformBps)) / 10000n;
  const refund = pool - prizes.reduce((a, b) => a + b, 0n) - creator - platform;
  return { prizes, creator, platform, refund };
}
/** The checks createTournament makes on the split (BadParams otherwise). */
export function splitOk(prizeBps: number[], creatorBps: number, platformBps: number) {
  return prizeBps.length >= 1 && prizeBps.length <= 10 && prizeBps.every((b) => b > 0) && prizeBps.reduce((a, b) => a + b, 0) + creatorBps + platformBps <= 10000;
}

export function SponsorPage({ onConnect = () => {} }: { onConnect?: () => void } = {}) {
  const { t, lang } = useI18n();
  const real = cabinets.filter((c) => !c.demo);
  const [cab, setCab] = useState(real[0]?.id ?? "");
  const [poolText, setPool] = useState("50");
  const [preset, setPreset] = useState<"top3" | "top10">("top3");
  const def = real.find((c) => c.id === cab);
  const th = themeOf(def);
  const pool = useMemo(() => {
    const m = /^(\d{1,9})(?:\.(\d{0,6}))?$/.exec(poolText.trim());
    return m ? BigInt(m[1]!) * 10n ** BigInt(DECIMALS) + BigInt((m[2] ?? "").padEnd(DECIMALS, "0") || "0") : null;
  }, [poolText]);
  const bps = PRESETS[preset];
  const creatorBps = 0, platformBps = 0; // what the funding flow sends (Season 0: everything not won goes back to the sponsor)
  const L = pool !== null && pool > 0n ? legs(pool, bps, creatorBps, platformBps) : null;
  const ok = splitOk(bps, creatorBps, platformBps);
  const u = (v: bigint) => formatUnits(v, DECIMALS);
  return (
    <div style={S("padding:16px;display:flex;flex-direction:column;gap:14px;max-width:560px;margin:0 auto;width:100%;box-sizing:border-box")}>
      <div style={S("display:grid;grid-template-columns:repeat(3,1fr);gap:4px")}>
        {[["✓", t("sp.s1"), "#7ee2a8", "#f3ecdf"], ["◉", t("sp.s2"), "#ffb547", "#ffb547"], ["○", t("sp.s3"), "#3a3328", "#938a7a"]].map(([g, n, bar, c]) => (
          <div key={n} style={S("display:flex;flex-direction:column;gap:6px")}><div style={{ height: 4, borderRadius: 2, background: bar }} /><span style={{ ...S("font:600 10.5px 'IBM Plex Mono',monospace"), color: c }}>{g} {n}</span></div>
        ))}
      </div>
      <h1 style={S("margin:0;font-weight:600;font-size:22px")}>{t("sp.title")}</h1>
      <label style={S("display:flex;justify-content:space-between;align-items:center;background:#1a1712;border-radius:12px;padding:12px;gap:8px")}>
        <span style={{ ...S("font:400 15px 'Silkscreen',monospace"), color: th.col }}>{def ? pick(lang, def.name) : "—"}</span>
        <select value={cab} onChange={(e) => setCab(e.currentTarget.value)} aria-label={t("sp.change")} style={S("background:#100e0b;color:#a89f8f;border:1px solid #3a3328;border-radius:8px;font-size:16px;padding:6px 8px;min-height:36px")}>
          {real.map((c) => <option key={c.id} value={c.id}>{pick(lang, c.name)}</option>)}
        </select>
      </label>
      <label style={S("display:flex;flex-direction:column;gap:6px")}>
        <span style={S("font:600 11px 'IBM Plex Mono',monospace;color:#a89f8f")}>{t("sp.pool")}</span>
        <span style={S("height:52px;border-radius:12px;border:1.5px solid #ffb547;display:flex;align-items:center;justify-content:space-between;padding:0 14px;gap:8px")}>
          <input inputMode="decimal" value={poolText} onChange={(e) => setPool(e.currentTarget.value)} style={S("background:none;border:0;color:#f3ecdf;font:600 20px 'IBM Plex Mono',monospace;width:100%;min-width:0;outline:none")} />
          <span style={S("font:500 11px 'IBM Plex Mono',monospace;color:#a89f8f;white-space:nowrap")}>USDT0</span>
        </span>
      </label>
      <div style={S("display:flex;flex-direction:column;gap:6px")}>
        <span style={S("font:600 11px 'IBM Plex Mono',monospace;color:#a89f8f")}>{t("sp.split")}</span>
        <div role="tablist" style={S("display:grid;grid-template-columns:repeat(2,1fr);background:#1a1712;border-radius:12px;padding:4px;font-size:13px;font-weight:500")}>
          {(["top3", "top10"] as const).map((k) => (
            <button key={k} role="tab" type="button" aria-selected={preset === k} onClick={() => setPreset(k)} style={{ ...S("height:38px;border-radius:9px;border:0;cursor:pointer;font:inherit"), background: preset === k ? "#f3ecdf" : "transparent", color: preset === k ? "#100e0b" : "#a89f8f" }}>{t(k === "top3" ? "sp.top3" : "sp.top10")}</button>
          ))}
        </div>
      </div>
      <div style={S("display:flex;flex-direction:column;border:1px solid #2e2921;border-radius:12px;overflow:hidden;font:500 12px 'IBM Plex Mono',monospace")}>
        {L ? (
          <>
            {L.prizes.map((p, i) => <div key={i} style={S("display:flex;justify-content:space-between;padding:8px 12px;border-bottom:1px solid #2e2921")}><span style={S("color:#a89f8f")}>#{i + 1} · {bps[i]! / 100}%</span><span>{u(p)}</span></div>)}
            <div style={S("display:flex;justify-content:space-between;padding:8px 12px;border-bottom:1px solid #2e2921")}><span style={S("color:#a89f8f")}>{t("sp.creator")} · {creatorBps / 100}%</span><span>{u(L.creator)}</span></div>
            <div style={S("display:flex;justify-content:space-between;padding:8px 12px;border-bottom:1px solid #2e2921")}><span style={S("color:#a89f8f")}>{t("sp.platform")} · {platformBps / 100}%</span><span>{u(L.platform)}</span></div>
            <div style={S("display:flex;justify-content:space-between;padding:8px 12px")}><span style={S("color:#a89f8f")}>{t("sp.refund")}</span><span>{u(L.refund)}</span></div>
          </>
        ) : <div style={S("padding:12px;color:#ff8a6b")}>✗ {t("sp.badPool")}</div>}
      </div>
      <div style={S("font-size:12px;color:#938a7a;line-height:1.5")}>{t("sp.calcNote")}{ok ? "" : ` ✗ ${t("sp.badSplit")}`}</div>
      <div style={S("background:#1a1712;border-radius:12px;padding:12px;font-size:13px;line-height:1.55;color:#cfc6b6")}>{t("sp.fixed")}</div>
      {deployment() ? (
        <Suspense fallback={<div aria-disabled="true" style={disabledBtn(54)}>{t("sp.fund")}</div>}>
          <FundPanel cabinet={cab} pool={pool} prizeBps={bps} onConnect={onConnect} />
        </Suspense>
      ) : (
        <div aria-disabled="true" style={disabledBtn(54)}>{t("sp.fund")}<span style={S("font:500 10px 'IBM Plex Mono',monospace;color:#938a7a")}>{t("common.soon")}</span></div>
      )}
      <span style={LABEL}>{t("sp.reportLabel")}</span>
      {deployment() ? (
        <Suspense fallback={null}><SponsorReports /></Suspense>
      ) : (
        <ComingSoon title={t("sp.reportT")} body={t("sp.reportB")} cta={<a href={href("proof")} style={S("color:#ffb547;font-weight:600;font-size:14px;text-decoration:none")}>{t("nav.proof")} ›</a>} />
      )}
    </div>
  );
}

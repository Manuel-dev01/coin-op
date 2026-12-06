/**
 * Sponsor funding (App 3 · 22) and the sponsor report (App 3 · 23). Loaded with the tournament code (viem), only while
 * the contracts are deployed. Funding: approve USDT0 to the hub, then createTournament, both from the sponsor's wallet.
 * The report shows only what the chain says about finished tournaments.
 */
import { useCallback, useEffect, useState } from "react";
import { cabinets } from "../../cabinets";
import { CHAIN, COIN_BOXES, explorerTx } from "../../config/deployments";
import { WalletError } from "../../engine/wallet";
import { deployment, wallet } from "../../lib/app";
import { cabinetFor, useTournaments } from "../../lib/arena";
import { formatUnits } from "../../lib/format";
import { pick, useI18n, type MsgKey } from "../../lib/i18n";
import { href } from "../../lib/router";
import {
  approveData, createData, DURATIONS, GUARDED_BOND, nextStep, planParams, readSponsorState, tidFromReceipt, USDT0, USDT0_DECIMALS, waitReceipt,
  type DurationKey, type SponsorState,
} from "../../lib/sponsorFlow";
import { useWallet } from "../../lib/wallet";
import { S } from "../landing/css";
import { disabledBtn, LABEL, primaryBtn, secondaryBtn, themeOf } from "../app/kit";
import { ComingSoon } from "../app/Shell";

const u = (v: bigint) => formatUnits(v, USDT0_DECIMALS);
const utc = (ts: bigint) => new Date(Number(ts) * 1000).toISOString().replace("T", " ").slice(0, 16) + " UTC";

type Busy = null | "approve" | "create";
type Err = { key: MsgKey; detail?: string } | null;

export function FundPanel({ cabinet, pool, prizeBps, onConnect }: { cabinet: string; pool: bigint | null; prizeBps: number[]; onConnect: () => void }) {
  const { t } = useI18n();
  const w = useWallet();
  const d = deployment();
  const def = cabinets.find((c) => c.id === cabinet);
  const th = themeOf(def);
  const box = COIN_BOXES.find((b) => b.cabinet === cabinet);
  const [dur, setDur] = useState<DurationKey>("h24");
  const [s, setS] = useState<SponsorState | null>(null);
  const [readErr, setReadErr] = useState(false);
  const [busy, setBusy] = useState<Busy>(null);
  const [tx, setTx] = useState<`0x${string}` | null>(null);
  const [err, setErr] = useState<Err>(null);
  const [done, setDone] = useState<{ tid: bigint; tx: `0x${string}` } | null>(null);

  const load = useCallback(async () => {
    if (!d || !w.account) return setS(null);
    try {
      setS(await readSponsorState(d.hub, w.account));
      setReadErr(false);
    } catch {
      setReadErr(true);
    }
  }, [d, w.account]);
  useEffect(() => {
    void load();
  }, [load]);

  if (!d || !box) return null;
  const step = nextStep(s, w.account, pool);
  const fail = (e: unknown) => {
    if (e instanceof WalletError) setErr({ key: `werr.${e.code}` as MsgKey, detail: e.code === "failed" ? e.message : undefined });
    else setErr({ key: (e as Error)?.message === "reverted" ? "sp.errReverted" : (e as Error)?.message === "timeout" ? "sp.errTimeout" : "sp.errRpc", detail: (e as Error)?.message });
  };

  const approve = async () => {
    if (!w.account || pool === null) return;
    setBusy("approve"), setErr(null), setTx(null);
    try {
      await wallet.ensureChain();
      const h = await wallet.send({ from: w.account, to: USDT0, data: approveData(d.hub, pool) });
      setTx(h);
      await waitReceipt(h);
      await load();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };

  const create = async () => {
    if (!w.account || pool === null) return;
    setBusy("create"), setErr(null), setTx(null);
    try {
      await wallet.ensureChain();
      const fresh = await readSponsorState(d.hub, w.account); // the start time comes from the chain, read just now
      setS(fresh);
      if (nextStep(fresh, w.account, pool) !== "create") return;
      const p = planParams({ cabinetId: BigInt(box.cabinetId), pool, prizeBps, duration: dur, now: fresh.now });
      const h = await wallet.send({ from: w.account, to: d.hub, data: createData(p) });
      setTx(h);
      const r = await waitReceipt(h);
      const tid = tidFromReceipt(d.hub, r);
      if (tid !== null) setDone({ tid, tx: h });
      await load();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };

  if (done) {
    return (
      <div role="status" style={S("background:#12201a;border:1px solid #2f5a45;border-radius:14px;padding:14px;display:flex;flex-direction:column;gap:8px")}>
        <span style={S("font-weight:600;font-size:16px;color:#7ee2a8")}>✓ {t("sp.doneT", { tid: done.tid.toString() })}</span>
        <span style={S("font-size:13px;color:#cfc6b6;line-height:1.5")}>{t("sp.doneB")}</span>
        <div style={S("display:flex;gap:10px;flex-wrap:wrap")}>
          <a href={href("tournament", done.tid.toString())} style={{ ...primaryBtn(th, 44), padding: "0 18px", fontSize: 14, textDecoration: "none" }}>{t("sp.openT")} ›</a>
          <a href={explorerTx(done.tx)} target="_blank" rel="noreferrer" style={{ ...secondaryBtn(th, 44), padding: "0 16px", fontSize: 14, textDecoration: "none" }}>{t("sp.viewTx")} ↗</a>
        </div>
      </div>
    );
  }

  const end = s ? s.now + DURATIONS[dur].secs : null;
  const label: Record<string, string> = {
    connect: t("wallet.connectShort"),
    paused: t("sp.paused"),
    notAllowed: t("sp.notAllowed"),
    noPool: t("sp.badPool"),
    short: t("sp.short", { have: s ? u(s.balance) : "0" }),
    gas: t("sp.gas"),
    approve: t("sp.approve", { pool: pool === null ? "-" : u(pool) }),
    create: t("sp.create"),
  };
  const act = step === "connect" ? onConnect : step === "approve" ? approve : step === "create" ? create : null;

  return (
    <div style={S("display:flex;flex-direction:column;gap:10px")}>
      <span style={LABEL}>{t("sp.duration")}</span>
      <div role="tablist" style={S("display:grid;grid-template-columns:repeat(3,1fr);background:#1a1712;border-radius:12px;padding:4px;font-size:13px;font-weight:500")}>
        {(Object.keys(DURATIONS) as DurationKey[]).map((k) => (
          <button key={k} role="tab" type="button" aria-selected={dur === k} onClick={() => setDur(k)} style={{ ...S("height:38px;border-radius:9px;border:0;cursor:pointer;font:inherit"), background: dur === k ? "#f3ecdf" : "transparent", color: dur === k ? "#100e0b" : "#a89f8f" }}>{t(`sp.dur.${k}` as MsgKey)}</button>
        ))}
      </div>
      <div style={S("display:flex;flex-direction:column;border:1px solid #2e2921;border-radius:12px;overflow:hidden;font:500 12px 'IBM Plex Mono',monospace")}>
        {[
          [t("sp.rCabinet"), def ? `${pick("en", def.name)} · #${box.cabinetId}` : "-"],
          [t("sp.rPool"), pool === null ? "-" : `${u(pool)} USDT0`],
          [t("sp.rEnds"), end === null ? t("sp.rAfterConnect") : utc(end)],
          [t("sp.rReveal"), `${DURATIONS[dur].reveal / 3600} h + 30 min`],
          [t("sp.rBond"), `${formatUnits(GUARDED_BOND, 18)} OKB`],
          [t("sp.rBox"), `${box.address.slice(0, 6)}…${box.address.slice(-4)}`],
        ].map(([k, v]) => (
          <div key={k} style={S("display:flex;justify-content:space-between;gap:10px;padding:8px 12px;border-bottom:1px solid #2e2921")}><span style={S("color:#a89f8f")}>{k}</span><span style={S("text-align:right")}>{v}</span></div>
        ))}
      </div>
      <div style={S("font-size:12px;color:#938a7a;line-height:1.5")}>{t("sp.guarded")}</div>
      {act ? (
        <button type="button" disabled={busy !== null} onClick={() => void act()} style={{ ...primaryBtn(th, 54), opacity: busy ? 0.7 : 1 }}>
          {busy === "approve" ? t("sp.busyApprove") : busy === "create" ? t("sp.busyCreate") : label[step]}
        </button>
      ) : (
        <div aria-disabled="true" style={disabledBtn(54)}>{label[step]}</div>
      )}
      {step === "paused" && <div style={S("font-size:12px;color:#cfc6b6;line-height:1.5")}>{t("sp.pausedB")}</div>}
      {readErr && <div role="alert" style={S("font-size:13px;color:#ff8a6b")}>✗ {t("sp.errRpc")}</div>}
      {tx && <a href={explorerTx(tx)} target="_blank" rel="noreferrer" style={S("font:500 11px 'IBM Plex Mono',monospace;color:#a89f8f")}>{t("sp.viewTx")} ↗ {tx.slice(0, 10)}…</a>}
      {err && <div role="alert" style={S("font-size:13px;color:#ff8a6b;line-height:1.45")}>✗ {t(err.key, { detail: err.detail ?? "" })}</div>}
      <span style={S("font:500 10px 'IBM Plex Mono',monospace;color:#938a7a")}>{t("sp.chainNote", { chain: CHAIN.name })}</span>
    </div>
  );
}

/** Finished tournaments, as the chain reports them. */
export function SponsorReports() {
  const { t, lang } = useI18n();
  const r = useTournaments();
  const done = (r.data?.items ?? []).filter((s) => s.t.finalized);
  if (!done.length)
    return <ComingSoon title={t("sp.reportT")} body={t("sp.reportB")} cta={<a href={href("proof")} style={S("color:#ffb547;font-weight:600;font-size:14px;text-decoration:none")}>{t("nav.proof")} ›</a>} />;
  return (
    <div style={S("display:flex;flex-direction:column;gap:10px")}>
      {done.map((s) => {
        const def = cabinetFor(s.cabinet);
        const dec = s.token.decimals;
        return (
          <a key={s.t.tid.toString()} href={href("tournament", s.t.tid.toString())} style={S("display:flex;flex-direction:column;gap:6px;background:#1a1712;border-radius:12px;padding:12px;color:#f3ecdf;text-decoration:none")}>
            <span style={S("font-weight:600")}>{def ? pick(lang, def.name) : `#${s.t.cabinetId}`} · {t("sp.repPaid", { paid: formatUnits(s.t.paidOut, dec), pool: formatUnits(s.t.pool, dec), sym: s.token.symbol })}</span>
            <span style={S("font:500 12px 'IBM Plex Mono',monospace;color:#a89f8f")}>{t("sp.repCounts", { wallets: String(s.entrants), runs: String(s.commits) })}</span>
            <span style={S("font-size:12px;color:#ffb547")}>{t("sp.repOpen")} ›</span>
          </a>
        );
      })}
    </div>
  );
}


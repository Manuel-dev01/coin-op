/**
 * Creator steps 04 and 05 (App 3 · 24): tape out the checked cabinet and list it, from the creator's own wallet.
 * Loaded on demand with viem, only while the contracts are deployed. Every number shown is read from the chain.
 */
import { useCallback, useEffect, useState } from "react";
import type { Address, Hex } from "viem";
import { CHAIN, explorerTx, PROCESSOR } from "../../config/deployments";
import type { CabinetDef } from "../../engine/cabinet";
import { WalletError } from "../../engine/wallet";
import { deployment, wallet } from "../../lib/app";
import { formatUnits } from "../../lib/format";
import { useI18n, type MsgKey } from "../../lib/i18n";
import { waitReceipt } from "../../lib/sponsorFlow";
import {
  approveBemData, BEM, BEM_DECIMALS, cabinetIdFromLogs, circuitIdFromLogs, listData, mintData, nextListStep, nextTapeStep, planTapeout,
  readListState, readNetlist, readTapeState, recallTapeout, rememberTapeout, sameNetlist, tapeoutData, transferData,
  type Cells, type ListState, type TapeState,
} from "../../lib/tapeoutFlow";
import { useWallet } from "../../lib/wallet";
import { S } from "../landing/css";
import { disabledBtn, LABEL, primaryBtn, secondaryBtn, themeOf } from "../app/kit";

const bem = (v: bigint) => formatUnits(v, BEM_DECIMALS);
const okb = (v: bigint) => formatUnits(v, 18);
type Err = { key: MsgKey; detail?: string } | null;
type Taped = { circuitId: bigint; tx: Hex; match: boolean | null; earlier: boolean };

function errOf(e: unknown): Err {
  if (e instanceof WalletError) return { key: `werr.${e.code}` as MsgKey, detail: e.code === "failed" ? e.message : undefined };
  const m = (e as Error)?.message;
  return { key: m === "reverted" ? "cr.err.reverted" : m === "timeout" ? "cr.err.timeout" : "cr.err.rpc", detail: m };
}

function Rows({ rows }: { rows: [string, string][] }) {
  return (
    <div style={S("display:flex;flex-direction:column;border:1px solid #2e2921;border-radius:12px;overflow:hidden;font:500 12px 'IBM Plex Mono',monospace")}>
      {rows.map(([k, v]) => (
        <div key={k} style={S("display:flex;justify-content:space-between;gap:10px;padding:8px 12px;border-bottom:1px solid #2e2921")}><span style={S("color:#a89f8f")}>{k}</span><span style={S("text-align:right;overflow-wrap:anywhere")}>{v}</span></div>
      ))}
    </div>
  );
}

export function TapeoutPanel({ def, cells, onConnect }: { def: CabinetDef; cells: Cells; onConnect: () => void }) {
  const { t } = useI18n();
  const w = useWallet();
  const th = themeOf(undefined);
  const [s, setS] = useState<TapeState | null>(null);
  const [busy, setBusy] = useState(false);
  const [tx, setTx] = useState<Hex | null>(null);
  const [err, setErr] = useState<Err>(null);
  const [taped, setTaped] = useState<Taped | null>(null);

  const load = useCallback(async () => {
    if (!w.account) return setS(null);
    try {
      setS(await readTapeState(w.account));
    } catch (e) {
      setErr(errOf(e));
    }
  }, [w.account]);
  useEffect(() => {
    setTaped(null), setErr(null), setTx(null);
    void load();
    if (!w.account) return;
    const prev = recallTapeout(w.account, def.netlistHex);
    if (prev) setTaped({ ...prev, match: null, earlier: true });
  }, [load, w.account, def.netlistHex]);

  // Read the stored netlist back and compare it with the file, bit for bit.
  useEffect(() => {
    if (!taped || taped.match !== null) return;
    let live = true;
    readNetlist(taped.circuitId).then((nl) => live && setTaped((p) => (p ? { ...p, match: sameNetlist(nl, def.netlistHex) } : p))).catch(() => {});
    return () => {
      live = false;
    };
  }, [taped, def.netlistHex]);

  const run = async (to: Address, data: Hex, value?: bigint) => {
    if (!w.account) return null;
    setBusy(true), setErr(null), setTx(null);
    try {
      await wallet.ensureChain();
      const h = await wallet.send({ from: w.account, to, data, value });
      setTx(h);
      return { h, r: await waitReceipt(h, 180_000) };
    } catch (e) {
      setErr(errOf(e));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const step = nextTapeStep(s, w.account, cells);
  const plan = s ? planTapeout(cells, s) : null;

  const act = async () => {
    if (step === "connect") return onConnect();
    if (!s || !plan || !w.account) return;
    if (step === "approve") await run(BEM, approveBemData(s.transistors, plan.bemCost));
    else if (step === "mintNand") await run(s.transistors, mintData(0n, plan.mintNand));
    else if (step === "mintLatch") await run(s.transistors, mintData(1n, plan.mintLatch));
    else if (step === "tapeout") {
      const res = await run(PROCESSOR, tapeoutData(def.netlistHex), s.tapeFee);
      if (res) {
        const id = circuitIdFromLogs(res.r.logs, w.account);
        if (id === null) setErr({ key: "cr.t.noId" });
        else {
          rememberTapeout(w.account, def.netlistHex, id, res.h);
          setTaped({ circuitId: id, tx: res.h, match: null, earlier: false });
        }
      }
    }
    await load();
  };

  const label: Record<string, string> = {
    connect: t("wallet.connectShort"),
    shortBem: t("cr.t.shortBem", { need: plan ? bem(plan.bemCost) : "-", have: s ? bem(s.bem) : "0" }),
    gas: t("cr.t.gas"),
    approve: t("cr.t.approve", { bem: plan ? bem(plan.bemCost) : "-" }),
    mintNand: t("cr.t.mintNand", { n: plan ? plan.mintNand.toString() : "-" }),
    mintLatch: t("cr.t.mintLatch", { n: plan ? plan.mintLatch.toString() : "-" }),
    tapeout: t("cr.t.tapeout", { fee: s ? okb(s.tapeFee) : "-" }),
  };
  const clickable = step === "connect" || step === "approve" || step === "mintNand" || step === "mintLatch" || step === "tapeout";

  return (
    <div style={S("display:flex;flex-direction:column;gap:10px;border-top:1px solid #2e2921;padding-top:14px")}>
      <span style={S("font:600 11px 'IBM Plex Mono',monospace;color:#ffb547;letter-spacing:.08em")}>{t("cr.t.kicker")}</span>
      {taped ? (
        <div role="status" style={S("background:#12201a;border:1px solid #2f5a45;border-radius:14px;padding:14px;display:flex;flex-direction:column;gap:8px")}>
          <span style={S("font-weight:600;font-size:16px;color:#7ee2a8")}>✓ {t(taped.earlier ? "cr.t.found" : "cr.t.doneT", { id: taped.circuitId.toString() })}</span>
          {taped.match !== null && (
            <span style={{ ...S("font:500 12px/1.5 'IBM Plex Mono',monospace"), color: taped.match ? "#cfc6b6" : "#ff8a6b" }}>{taped.match ? "✓" : "✗"} {t(taped.match ? "cr.t.match" : "cr.t.mismatch")}</span>
          )}
          <a href={explorerTx(taped.tx)} target="_blank" rel="noreferrer" style={S("font:500 11px 'IBM Plex Mono',monospace;color:#a89f8f")}>{t("sp.viewTx")} ↗ {taped.tx.slice(0, 10)}…</a>
        </div>
      ) : (
        <>
          <Rows
            rows={[
              [t("cr.t.cells"), `${cells.nand} NAND · ${cells.latch} LATCH`],
              [t("cr.t.have"), s ? `${s.haveNand} NAND · ${s.haveLatch} LATCH` : "-"],
              [t("cr.t.mint"), plan ? `${plan.mintNand} NAND · ${plan.mintLatch} LATCH` : "-"],
              [t("cr.t.bem"), plan ? `${bem(plan.bemCost)} BEM` : "-"],
              [t("cr.t.fee"), s ? `${okb(s.tapeFee)} OKB` : "-"],
              [t("cr.t.bal"), s ? `${bem(s.bem)} · ${okb(s.okb)}` : "-"],
            ]}
          />
          <div style={S("font-size:12px;color:#938a7a;line-height:1.5")}>{t("cr.t.note")}</div>
          {clickable ? (
            <button type="button" disabled={busy} onClick={() => void act()} style={{ ...primaryBtn(th, 54), opacity: busy ? 0.7 : 1 }}>{busy ? t("cr.t.busy") : label[step]}</button>
          ) : (
            <div aria-disabled="true" style={disabledBtn(54)}>{label[step]}</div>
          )}
          {step === "shortBem" && <div style={S("font-size:12px;color:#cfc6b6;line-height:1.5;overflow-wrap:anywhere")}>{t("cr.t.shortBemB", { addr: BEM })}</div>}
        </>
      )}
      {tx && !taped && <a href={explorerTx(tx)} target="_blank" rel="noreferrer" style={S("font:500 11px 'IBM Plex Mono',monospace;color:#a89f8f")}>{t("sp.viewTx")} ↗ {tx.slice(0, 10)}…</a>}
      {err && <div role="alert" style={S("font-size:13px;color:#ff8a6b;line-height:1.45")}>✗ {t(err.key, { detail: err.detail ?? "" })}</div>}
      {taped && w.account && <ListPanel def={def} circuitId={taped.circuitId} account={w.account} />}
      <span style={S("font:500 10px 'IBM Plex Mono',monospace;color:#938a7a")}>{CHAIN.name} · {PROCESSOR.slice(0, 6)}…{PROCESSOR.slice(-4)}</span>
    </div>
  );
}

function ListPanel({ def, circuitId, account }: { def: CabinetDef; circuitId: bigint; account: Address }) {
  const { t } = useI18n();
  const d = deployment();
  const th = themeOf(undefined);
  const [s, setS] = useState<ListState | null>(null);
  const [busy, setBusy] = useState(false);
  const [tx, setTx] = useState<Hex | null>(null);
  const [err, setErr] = useState<Err>(null);
  const [listed, setListed] = useState<bigint | null>(null);

  const load = useCallback(async () => {
    if (!d) return;
    try {
      setS(await readListState(d.engine, circuitId, account));
    } catch (e) {
      setErr(errOf(e));
    }
  }, [d, circuitId, account]);
  useEffect(() => {
    void load();
  }, [load]);
  if (!d) return null;

  const step = s ? nextListStep(s, account, d.engine) : null;
  const fee = s ? okb(s.openFee) : "-";
  const run = async (to: Address, data: Hex, value?: bigint) => {
    setBusy(true), setErr(null), setTx(null);
    try {
      await wallet.ensureChain();
      const h = await wallet.send({ from: account, to, data, value });
      setTx(h);
      return await waitReceipt(h, 180_000);
    } catch (e) {
      setErr(errOf(e));
      return null;
    } finally {
      setBusy(false);
    }
  };
  const act = async () => {
    if (!s) return;
    if (step === "transfer") await run(PROCESSOR, transferData(account, d.engine, circuitId));
    else if (step === "list") {
      const r = await run(d.engine, listData(circuitId, { tickHz: def.tickHz, maxTicks: def.maxTicks, creator: account }), s.openFee);
      if (r) setListed(cabinetIdFromLogs(r.logs, d.engine));
    }
    await load();
  };

  const cabinetId = listed ?? (s && s.cabinetId > 0n ? s.cabinetId : null);
  return (
    <div style={S("display:flex;flex-direction:column;gap:10px;margin-top:6px")}>
      <span style={S("font:600 11px 'IBM Plex Mono',monospace;color:#ffb547;letter-spacing:.08em")}>{t("cr.l2.kicker")}</span>
      {cabinetId !== null ? (
        <div role="status" style={S("background:#12201a;border:1px solid #2f5a45;border-radius:14px;padding:14px;display:flex;flex-direction:column;gap:8px")}>
          <span style={S("font-weight:600;font-size:16px;color:#7ee2a8")}>✓ {t("cr.l2.doneT", { id: cabinetId.toString() })}</span>
          <span style={S("font-size:13px;color:#cfc6b6;line-height:1.5")}>{t("cr.l2.doneB")}</span>
        </div>
      ) : (
        <>
          <div style={S("font-size:13px;color:#cfc6b6;line-height:1.55")}>{t("cr.l2.body", { fee })}</div>
          {step === "transfer" || step === "list" ? (
            <button type="button" disabled={busy} onClick={() => void act()} style={step === "list" ? { ...primaryBtn(th, 50), opacity: busy ? 0.7 : 1 } : { ...secondaryBtn(th, 50), opacity: busy ? 0.7 : 1 }}>
              {busy ? t("cr.t.busy") : step === "transfer" ? t("cr.l2.transfer", { id: circuitId.toString() }) : t("cr.l2.list", { fee })}
            </button>
          ) : step === "gas" ? (
            <div aria-disabled="true" style={disabledBtn(50)}>{t("cr.l2.gas", { fee })}</div>
          ) : step === "notOwner" ? (
            <div style={S("font-size:13px;color:#ff8a6b;line-height:1.45")}>{t("cr.l2.notOwner", { id: circuitId.toString() })}</div>
          ) : null}
        </>
      )}
      {tx && <a href={explorerTx(tx)} target="_blank" rel="noreferrer" style={S("font:500 11px 'IBM Plex Mono',monospace;color:#a89f8f")}>{t("sp.viewTx")} ↗ {tx.slice(0, 10)}…</a>}
      {err && <div role="alert" style={S("font-size:13px;color:#ff8a6b;line-height:1.45")}>✗ {t(err.key, { detail: err.detail ?? "" })}</div>}
      <span style={LABEL}>CabinetEngine · {d.engine.slice(0, 6)}…{d.engine.slice(-4)}</span>
    </div>
  );
}

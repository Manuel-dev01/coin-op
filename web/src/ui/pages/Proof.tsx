/**
 * Proof: App 2 · 18 (mobile) and App 3 · D3 (desktop). "Run the check" really runs: the browser reads a circuit from
 * the processor (eth_call, no wallet), rebuilds it, runs random step() calls on chain and locally and compares them.
 * The design's "recent verifications" table has no data source yet, so it is left out.
 */
import { useState, type ReactNode } from "react";
import { CHAIN, CIRCUITS, COIN_BOXES, CONTRACTS, DEPLOYMENT, PROCESSOR, SETUP_TXS, explorerAddress, explorerTx, type Hex } from "../../config/deployments";
import type { VerifyReport } from "../../engine/verify";
import { copyText } from "../../lib/dom";
import { shortAddr } from "../../lib/format";
import { pick, useI18n, type MsgKey } from "../../lib/i18n";
import { S } from "../landing/css";
import { LABEL } from "../app/kit";
import { useDesk } from "../app/Shell";

const STEPS = 8;
const KEYS: Record<string, MsgKey | undefined> = { processor: "proof.kProcessor", transistors: "proof.kTransistors", challengeRelay: "proof.kRelay", factory: "proof.kFactory" };
type Step = { state: "todo" | "cur" | "done" | "fail"; value: string };

function Row({ k, addr, tx, d, desk }: { k: string; addr?: Hex; tx?: Hex; d?: string; desk: boolean }) {
  const [copied, setCopied] = useState(false);
  const v = addr ?? tx;
  const link = addr ? explorerAddress(addr) : tx ? explorerTx(tx) : undefined;
  return (
    <div style={{ ...S("display:grid;gap:8px;align-items:center;padding:0 12px;min-height:44px;border-bottom:1px solid #2e2921;font:500 12px 'IBM Plex Mono',monospace"), gridTemplateColumns: desk ? "200px 1fr 260px 70px" : "118px 1fr auto", fontSize: desk ? 13 : 12 }}>
      <span style={S("color:#a89f8f")}>{k}</span>
      <span style={S("overflow:hidden;text-overflow:ellipsis;white-space:nowrap")} title={v}>{v ? shortAddr(v) : "—"}</span>
      {desk && <span style={S("color:#938a7a;font-family:var(--font);font-size:13px")}>{d}</span>}
      <span style={S("display:flex;gap:10px;justify-content:flex-end")}>
        {v && <button type="button" aria-label="copy" onClick={async () => setCopied(await copyText(v))} style={{ ...S("background:none;border:0;cursor:pointer;font:inherit;min-width:24px;min-height:32px"), color: copied ? "#7ee2a8" : "#ffb547" }}>{copied ? "✓" : "⧉"}</button>}
        {link && <a href={link} target="_blank" rel="noopener noreferrer" style={S("color:#ffb547;text-decoration:none;min-height:32px;display:flex;align-items:center")}>↗</a>}
      </span>
    </div>
  );
}

export function Proof() {
  const { t, lang } = useI18n();
  const desk = useDesk();
  const choices = CIRCUITS.slice().sort((a, b) => b.id - a.id);
  const [cid, setCid] = useState(choices[0]?.id ?? 1);
  const [busy, setBusy] = useState(false);
  const [steps, setSteps] = useState<Step[] | null>(null);
  const [rep, setRep] = useState<VerifyReport | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const target = CIRCUITS.find((c) => c.id === cid)!;

  const run = async () => {
    setBusy(true);
    setErr(null);
    setRep(null);
    const s: Step[] = [{ state: "cur", value: "" }, { state: "todo", value: "" }, { state: "todo", value: "" }, { state: "todo", value: "" }];
    setSteps([...s]);
    const upd = (i: number, v: Partial<Step>) => {
      s[i] = { ...s[i]!, ...v };
      setSteps([...s]);
    };
    try {
      const { verifyCircuitOnchain } = await import("../../engine/verify");
      const r = await verifyCircuitOnchain({
        rpc: CHAIN.rpcs,
        processor: PROCESSOR,
        circuitId: BigInt(cid),
        steps: STEPS,
        delayMs: 250,
        onProgress: (m, partial) => {
          if (m.startsWith("block")) (upd(0, { state: "done", value: m }), upd(1, { state: "cur" }));
          else if (m.startsWith("netlist") && partial) {
            upd(1, { state: "done", value: `${partial.netlistBytes} B · ${partial.netlistHash?.slice(0, 10)}…` });
            upd(2, { state: partial.infoMatch ? "done" : "fail", value: `${partial.simInfo?.gateCount} / ${partial.chainInfo?.gateCount}` });
            upd(3, { state: "cur", value: `0/${STEPS}` });
          } else if (m.startsWith("step")) upd(3, { value: m.replace("step ", "") });
        },
      });
      upd(3, { state: r.allMatch ? "done" : "fail", value: `${r.steps.filter((x) => x.match).length}/${r.steps.length}` });
      setRep(r);
    } catch (e) {
      setErr((e as Error).message?.split("\n")[0] ?? String(e));
      setSteps((x) => x && x.map((st) => (st.state === "cur" ? { ...st, state: "fail" } : st)));
    } finally {
      setBusy(false);
    }
  };

  const names = [t("proof.s1"), t("proof.s2"), t("proof.s3"), t("proof.s4", { n: STEPS })];
  const glyph = { todo: "○", cur: "◉", done: "✓", fail: "✗" };
  const col = { todo: "#5c5446", cur: "#ffb547", done: "#7ee2a8", fail: "#ff8a6b" };
  const last = rep?.steps[rep.steps.length - 1];
  const check: ReactNode = (
    <div style={S("background:#1a1712;border:1px solid #2e2921;border-radius:14px;padding:14px;display:flex;flex-direction:column;gap:12px")}>
      <label style={S("display:flex;justify-content:space-between;align-items:center;gap:8px;font:500 11px 'IBM Plex Mono',monospace;color:#a89f8f")}>
        <span>{t("proof.runToCheck")}</span>
        <select value={cid} disabled={busy} onChange={(e) => (setCid(Number(e.currentTarget.value)), setSteps(null), setRep(null))} style={S("background:#100e0b;color:#f3ecdf;border:1px solid #3a3328;border-radius:8px;font:500 16px 'IBM Plex Mono',monospace;padding:6px 8px;min-height:36px")}>
          {choices.map((c) => <option key={c.id} value={c.id}>{c.name} · #{c.id} · {c.cells.nand + c.cells.latch} {t("lobby.gatesWord")}</option>)}
        </select>
      </label>
      {(steps ?? names.map(() => ({ state: "todo" as const, value: "" }))).map((st, i) => (
        <div key={i} style={S("display:grid;grid-template-columns:22px 1fr auto;gap:10px;align-items:center;font-size:13.5px")}>
          <span style={{ ...S("font:700 13px 'IBM Plex Mono',monospace"), color: col[st.state] }}>{glyph[st.state]}</span>
          <span style={{ color: st.state === "todo" ? "#938a7a" : "#f3ecdf" }}>{names[i]}</span>
          <span style={S("font:500 11px 'IBM Plex Mono',monospace;color:#a89f8f")}>{st.value}</span>
        </div>
      ))}
      {rep && last && (
        <div style={{ ...S("border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:6px"), background: rep.allMatch ? "rgba(126,226,168,.08)" : "rgba(255,138,107,.08)", border: `1px solid ${rep.allMatch ? "#24452f" : "#5a2a20"}` }}>
          <div style={{ ...S("font:600 14px 'IBM Plex Mono',monospace"), color: rep.allMatch ? "#7ee2a8" : "#ff8a6b" }}>{rep.allMatch ? `✓ ${t("proof.match")}` : `✗ ${t("proof.mismatch")}`}</div>
          <div style={S("display:grid;grid-template-columns:1fr 1fr;gap:8px;font:500 11px 'IBM Plex Mono',monospace;color:#a89f8f;word-break:break-all")}>
            <div>{t("proof.browser")}<br /><span style={S("color:#f3ecdf;font-size:12px")}>{last.sim[1].slice(0, 18)}…</span></div>
            <div>{t("proof.chain")}<br /><span style={{ fontSize: 12, color: rep.allMatch ? "#7ee2a8" : "#ff8a6b" }}>{last.chain[1].slice(0, 18)}…</span></div>
          </div>
          <div style={S("font:500 10.5px 'IBM Plex Mono',monospace;color:#938a7a")}>{t("proof.pinned", { block: rep.block.toString(), chain: rep.chainId })}</div>
        </div>
      )}
      {err && <div style={S("font-size:13px;color:#ff8a6b")}>✗ {t("proof.verifyError", { err })}</div>}
      <button type="button" onClick={run} disabled={busy} style={{ ...S("cursor:pointer;height:50px;border-radius:12px;border:0;display:flex;align-items:center;justify-content:center;font-weight:600;font-size:16px"), background: busy ? "#2a2419" : "#ffb547", color: busy ? "#938a7a" : "#1d1408", boxShadow: busy ? "none" : "inset 0 -3px 0 #b97a1c" }}>
        {busy ? t("proof.verifyRunning") : rep ? t("proof.again") : t("proof.verifyRun")}
      </button>
      <div style={S("font-size:12px;line-height:1.5;color:#938a7a")}>{t("proof.how", { n: STEPS + 4, rpc: (rep?.rpc ?? CHAIN.rpc).replace("https://", "") })}</div>
    </div>
  );

  const rows = (
    <div style={S("display:flex;flex-direction:column;border:1px solid #2e2921;border-radius:12px;overflow:hidden")}>
      {CONTRACTS.map((c) => <Row key={c.key} k={KEYS[c.key] ? t(KEYS[c.key]!) : pick(lang, c.label)} addr={c.address} d={pick(lang, c.label)} desk={desk} />)}
      {CIRCUITS.map((c) => <Row key={c.id} k={`#${c.id} ${c.name}`} tx={c.tx} d={`${c.cells.nand} NAND + ${c.cells.latch} LATCH · ${t("proof.block")} ${c.block.toLocaleString("en-US")}`} desk={desk} />)}
      {(["hub", "engine", "verifier"] as const).map((k) => <Row key={k} k={{ hub: "TournamentHub", engine: "CabinetEngine", verifier: "ReplayVerifier" }[k]} addr={DEPLOYMENT[k] ?? undefined} d={DEPLOYMENT[k] ? "" : t("proof.notDeployed")} desk={desk} />)}
      {COIN_BOXES.map((b) => <Row key={b.address} k={t("proof.kBox", { name: b.name })} addr={b.address} d={t("proof.boxD", { id: b.cabinetId, circuit: b.circuitId })} desk={desk} />)}
    </div>
  );
  const setup = (
    <details style={S("border:1px solid #2e2921;border-radius:12px;padding:0 12px")}>
      <summary style={S("cursor:pointer;min-height:44px;display:flex;align-items:center;font:600 11px 'IBM Plex Mono',monospace;letter-spacing:.08em;color:#a89f8f")}>{t("proof.setup")}</summary>
      {SETUP_TXS.map((x) => <Row key={x.tx} k={pick(lang, x.label)} tx={x.tx} d={`${t("proof.gas")} ${x.gas.toLocaleString("en-US")}`} desk={desk} />)}
    </details>
  );
  const notes = (
    <div style={S("display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:12px")}>
      <div style={S("background:#1a1712;border-radius:12px;padding:14px;font-size:13px;line-height:1.55;color:#cfc6b6")}><b style={S("color:#f3ecdf")}>{t("proof.howT")}</b> {t("proof.howB")}</div>
      <div style={S("background:#f3ecdf;color:#1d1408;border-radius:4px;padding:14px;font-size:13px;line-height:1.55")}><b>{t("proof.limT")}</b> {t("proof.limB")}</div>
    </div>
  );
  if (desk)
    return (
      <div style={S("display:grid;grid-template-columns:420px minmax(0,1fr);gap:32px;padding:32px 40px;max-width:1360px;margin:0 auto;width:100%;box-sizing:border-box")}>
        <div style={S("display:flex;flex-direction:column;gap:16px")}>
          <span style={S("font:600 11px 'IBM Plex Mono',monospace;color:#ffb547;letter-spacing:.1em")}>{t("proof.kicker")}</span>
          <h1 style={S("margin:0;font-weight:600;font-size:36px;line-height:1.1;letter-spacing:-.02em")}>{t("proof.verifyTitle")}</h1>
          <span style={S("font-size:15px;line-height:1.6;color:#cfc6b6")}>{t("proof.lead")}</span>
          {check}
        </div>
        <div style={S("display:flex;flex-direction:column;gap:18px;min-width:0")}>
          <div style={S("display:flex;flex-direction:column;gap:8px")}><span style={LABEL}>{t("proof.contractsLabel")}</span>{rows}</div>
          {setup}
          <div style={S("margin-top:auto")}>{notes}</div>
        </div>
      </div>
    );
  return (
    <div style={S("padding:16px 16px 0;display:flex;flex-direction:column;gap:14px")}>
      <div style={S("display:flex;flex-direction:column;gap:6px")}>
        <h1 style={S("margin:0;font-weight:600;font-size:24px")}>{t("proof.verifyTitle")}</h1>
        <span style={S("font-size:14px;line-height:1.5;color:#cfc6b6")}>{t("proof.lead")}</span>
      </div>
      {check}
      <div style={LABEL}>{t("proof.contractsLabel")}</div>
      {rows}
      {setup}
      {notes}
    </div>
  );
}

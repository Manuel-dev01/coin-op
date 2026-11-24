import { useState } from "react";
import { CHAIN, CIRCUITS, CONTRACTS, DEPLOYMENT, PROCESSOR, SETUP_TXS, VERIFY_TARGET } from "../../config/deployments";
import type { VerifyReport } from "../../engine/verify";
import { pick, useI18n } from "../../lib/i18n";
import { AddrLink, TxLink } from "../components/Bits";

export function Proof() {
  const { t, lang } = useI18n();
  return (
    <>
      <h1>{t("proof.title")}</h1>
      <p>{t("proof.intro")}</p>
      <p className="small dim">{t("proof.explorerNote")}</p>

      <h2>{t("proof.contracts")}</h2>
      <div className="table-wrap">
        <table>
          <tbody>
            {CONTRACTS.map((c) => (
              <tr key={c.key}>
                <td>{pick(lang, c.label)}{c.note && <div className="small dim">{c.note}</div>}</td>
                <td><AddrLink addr={c.address} /></td>
                <td>{c.tx && <TxLink hash={c.tx} />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2>{t("proof.circuits")}</h2>
      <div className="table-wrap">
        <table>
          <thead>
            <tr><th>#</th><th>{t("proof.cells")}</th><th>{t("proof.tx")}</th><th>{t("proof.block")}</th><th>{t("proof.gas")}</th></tr>
          </thead>
          <tbody>
            {CIRCUITS.map((c) => (
              <tr key={c.id}>
                <td>#{c.id} <span className="mono">{c.name}</span></td>
                <td className="mono">{c.cells.nand} NAND + {c.cells.latch} LATCH</td>
                <td><TxLink hash={c.tx} /></td>
                <td className="mono">{c.block.toLocaleString("en-US")}</td>
                <td className="mono">{c.gas.toLocaleString("en-US")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="small dim">processor <AddrLink addr={PROCESSOR} full /></p>

      <VerifyPanel />

      <h2>{t("proof.arcade")}</h2>
      {DEPLOYMENT.hub && DEPLOYMENT.engine && DEPLOYMENT.verifier ? (
        <div className="card" style={{ gap: 0 }}>
          {([["TournamentHub", DEPLOYMENT.hub], ["CabinetEngine", DEPLOYMENT.engine], ["ReplayVerifier", DEPLOYMENT.verifier]] as const).map(([k, a]) => (
            <div className="kvrow" key={k}><span className="label">{k}</span><AddrLink addr={a} /></div>
          ))}
        </div>
      ) : (
        <p className="dim">{t("t.notLiveBody")}</p>
      )}

      <h2>{t("proof.setup")}</h2>
      <div className="table-wrap">
        <table>
          <tbody>
            {SETUP_TXS.map((x) => (
              <tr key={x.tx}>
                <td>{pick(lang, x.label)}</td>
                <td><TxLink hash={x.tx} /></td>
                <td className="mono">{x.block.toLocaleString("en-US")}</td>
                <td className="mono">{x.gas.toLocaleString("en-US")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function VerifyPanel() {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [rep, setRep] = useState<Partial<VerifyReport> | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<boolean | null>(null);

  const run = async () => {
    setBusy(true);
    setErr(null);
    setDone(null);
    setRep(null);
    try {
      const { verifyCircuitOnchain } = await import("../../engine/verify");
      const r = await verifyCircuitOnchain({
        rpc: CHAIN.rpc,
        processor: VERIFY_TARGET.processor,
        circuitId: VERIFY_TARGET.circuitId,
        steps: VERIFY_TARGET.steps,
        delayMs: 250,
        onProgress: (m, partial) => {
          setMsg(m);
          if (partial) setRep(partial);
        },
      });
      setRep(r);
      setDone(r.allMatch);
    } catch (e) {
      setErr((e as Error).message?.split("\n")[0] ?? String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card">
      <h2 style={{ marginTop: 0 }}>{t("proof.verifyTitle")}</h2>
      <p className="small">{t("proof.verifyIntro", { id: String(VERIFY_TARGET.circuitId), rpc: CHAIN.rpc, n: VERIFY_TARGET.steps })}</p>
      <div className="row">
        <button className="btn btn-primary" type="button" onClick={run} disabled={busy}>
          {busy ? t("proof.verifyRunning") : t("proof.verifyRun")}
        </button>
        {busy && <span className="small dim mono">{msg}</span>}
      </div>
      {done === true && <p className="ok"><b>{t("proof.verifyMatch")}</b></p>}
      {done === false && <p className="error"><b>{t("proof.verifyMismatch")}</b></p>}
      {err && <p className="error small">{t("proof.verifyError", { err })}</p>}
      {rep?.block !== undefined && (
        <div className="kv small">
          <span>{t("proof.verifyBlock", { block: rep.block.toString(), chain: rep.chainId ?? "?" })}</span>
          {rep.netlistHash && <span className="mono">{t("proof.verifyNetlist", { bytes: rep.netlistBytes ?? 0, hash: rep.netlistHash })}</span>}
          {rep.chainInfo && rep.simInfo && (
            <span className={rep.infoMatch ? "" : "error"}>
              {t("proof.verifyInfo", {
                nIn: rep.chainInfo.nIn,
                nOut: rep.chainInfo.nOut,
                nState: rep.chainInfo.nState,
                gates: rep.chainInfo.gateCount,
                simGates: rep.simInfo.gateCount,
                simState: rep.simInfo.nState,
              })}
            </span>
          )}
        </div>
      )}
      {rep?.steps && rep.steps.length > 0 && (
        <div className="table-wrap">
          <table className="mono">
            <thead>
              <tr>
                <th>{t("proof.colTick")}</th><th>{t("proof.colState")}</th><th>{t("proof.colIn")}</th>
                <th>{t("proof.colChain")}</th><th>{t("proof.colSim")}</th><th>{t("proof.colOk")}</th>
              </tr>
            </thead>
            <tbody>
              {rep.steps.map((s) => (
                <tr key={s.tick}>
                  <td>{s.tick}</td>
                  <td>{s.state}</td>
                  <td>{s.inputs}</td>
                  <td>{s.chain[0]}, {s.chain[1]}</td>
                  <td>{s.sim[0]}, {s.sim[1]}</td>
                  <td className={s.match ? "ok" : "error"}>{s.match ? "✓" : "✗"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/**
 * "Send via TapeSend" in the ghost share sheet (docs/TAPESEND.md §1). The player's own wallet sends
 * ChallengeRelay.request(friend, cabinetId, replayBlob) and pays the gas; the COIN-OP relay re-runs the replay on the chip
 * and delivers the challenge from the lobby container. Shown as coming soon while TAPESEND_RELAY is null.
 */
import { useEffect, useState } from "react";
import type { Address } from "viem";
import { explorerTx, TAPESEND_RELAY, type Hex } from "../../config/deployments";
import type { CabinetDef } from "../../engine/cabinet";
import { toWalletError } from "../../engine/wallet";
import { wallet } from "../../lib/app";
import { useI18n } from "../../lib/i18n";
import { mobileDeepLink, useWallet, useWalletDiscovery } from "../../lib/wallet";
import { S } from "../landing/css";
import { LABEL, primaryBtn, themeOf } from "../app/kit";

type Phase =
  | { k: "form" }
  | { k: "busy"; what: "connect" | "chain" | "sign" | "mine" }
  | { k: "sent"; hash: Hex; id: bigint; to: Address; delivered: Hex | null | "checking" }
  | { k: "error"; msg: string };

const ROW = S("display:flex;justify-content:space-between;align-items:center;gap:10px;background:#1a1712;border-radius:12px;padding:10px 12px;color:#938a7a;font-size:13px");
const INPUT = S("width:100%;box-sizing:border-box;background:#100e0b;border:1px solid #3a3328;border-radius:10px;padding:12px;color:#f3ecdf;font:500 16px 'IBM Plex Mono',monospace;min-height:44px");
const LINK = S("color:#ffb547;font-weight:600;text-decoration:none");

export function TapeSendPanel({ def, fragment, score }: { def: CabinetDef; fragment: string; score: number }) {
  const { t } = useI18n();
  const w = useWallet();
  useWalletDiscovery();
  const th = themeOf(def);
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState("");
  const [phase, setPhase] = useState<Phase>({ k: "form" });

  const sent = phase.k === "sent" ? phase : null;
  // After the request is mined, look for the relay's delivery every 15 s for 10 minutes.
  useEffect(() => {
    if (!sent || (sent.delivered && sent.delivered !== "checking")) return;
    let live = true;
    const started = Date.now();
    const tick = async () => {
      if (!live) return;
      const { findDelivery } = await import("../../lib/tapesendFlow");
      const d = await findDelivery(sent.to, sent.id).catch(() => null);
      if (!live) return;
      if (d) return setPhase({ ...sent, delivered: (d.ref ?? "0x") as Hex });
      if (Date.now() - started < 600_000) timer = setTimeout(tick, 15_000);
      else setPhase({ ...sent, delivered: null });
    };
    let timer = setTimeout(tick, 5_000);
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sent?.hash]);

  if (!TAPESEND_RELAY)
    return (
      <div aria-disabled="true" style={ROW}>
        <span>{t("gh.tapesend")}</span>
        <span style={LABEL}>{t("common.soon").toUpperCase()}</span>
      </div>
    );
  const relay = TAPESEND_RELAY;

  if (score < 1)
    return (
      <div aria-disabled="true" style={{ ...ROW, ...S("flex-direction:column;align-items:flex-start;gap:4px") }}>
        <span>{t("gh.tapesend")}</span>
        <span style={S("font-size:12px;line-height:1.45")}>{t("ts.zero")}</span>
      </div>
    );

  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)} style={{ ...ROW, ...S("border:0;cursor:pointer;color:#f3ecdf;font-family:inherit;width:100%;text-align:left") }}>
        <span>{t("gh.tapesend")}</span>
        <span style={S("color:#ffb547")}>›</span>
      </button>
    );

  async function submit() {
    const { parseRecipient, requestCalldata, waitRequestId } = await import("../../lib/tapesendFlow");
    const friend = parseRecipient(to);
    if (!friend) return setPhase({ k: "error", msg: t("ts.badAddr") });
    if (score < 1) return setPhase({ k: "error", msg: t("ts.zero") });
    try {
      let from = wallet.getState().account;
      if (!from) {
        setPhase({ k: "busy", what: "connect" });
        from = await wallet.connect();
      }
      setPhase({ k: "busy", what: "chain" });
      await wallet.ensureChain();
      const data = requestCalldata(def, fragment, friend);
      setPhase({ k: "busy", what: "sign" });
      const hash = await wallet.send({ from, to: relay, data });
      setPhase({ k: "busy", what: "mine" });
      const id = await waitRequestId(hash);
      setPhase({ k: "sent", hash, id, to: friend, delivered: "checking" });
    } catch (e) {
      const we = toWalletError(e);
      const msg =
        we.code === "rejected" ? t("ts.rejected")
        : we.code === "insufficientFunds" ? t("ts.gas")
        : we.code === "notInstalled" ? t("ts.noWallet")
        : we.code === "wrongNetwork" ? t("ts.network")
        : we.message.slice(0, 200);
      setPhase({ k: "error", msg });
    }
  }

  const deep = mobileDeepLink(w);
  return (
    <div style={S("display:flex;flex-direction:column;gap:10px;background:#1a1712;border-radius:12px;padding:12px")}>
      <div style={S("display:flex;justify-content:space-between;align-items:center")}>
        <span style={S("font-weight:600;font-size:14px")}>{t("gh.tapesend")}</span>
        <span style={LABEL}>X LAYER</span>
      </div>
      {sent ? (
        <div role="status" style={S("display:flex;flex-direction:column;gap:6px;font-size:13px;line-height:1.45;color:#cfc6b6")}>
          <span style={S("color:#7ee2a8")}>✓ {t("ts.sent", { id: String(sent.id) })}</span>
          <span>
            {sent.delivered === "checking" ? t("ts.waiting") : sent.delivered ? <span style={S("color:#7ee2a8")}>✓ {t("ts.delivered")}</span> : t("ts.later")}
          </span>
          <a href={explorerTx(sent.hash)} target="_blank" rel="noopener noreferrer" style={LINK}>{t("ts.viewTx")} ›</a>
        </div>
      ) : (
        <>
          <label style={S("display:flex;flex-direction:column;gap:6px;font-size:13px;color:#a89f8f")}>
            {t("ts.toLabel")}
            <input value={to} onChange={(e) => (setTo(e.target.value), phase.k === "error" && setPhase({ k: "form" }))} placeholder="0x… / XKO…"
              autoCapitalize="off" autoCorrect="off" spellCheck={false} inputMode="text" style={INPUT} />
          </label>
          <span style={S("font-size:12px;color:#a89f8f;line-height:1.45")}>{t("ts.how")}</span>
          {phase.k === "error" && <span role="alert" style={S("font-size:13px;color:#ff8a7a")}>{phase.msg}</span>}
          {phase.k === "error" && deep && <a href={deep} style={LINK}>{t("ts.openOkx")} ›</a>}
          <button type="button" disabled={phase.k === "busy" || !to.trim()} onClick={() => void submit()} style={{ ...primaryBtn(th, 50), opacity: phase.k === "busy" || !to.trim() ? 0.6 : 1 }}>
            {phase.k === "busy" ? t(`ts.busy.${phase.what}`) : w.account ? t("ts.send") : t("ts.connectSend")}
          </button>
        </>
      )}
    </div>
  );
}

/**
 * Me → Ghosts: the TapeSend inbox of the connected wallet (docs/TAPESEND.md §4), read from the hub on X Layer.
 * Only OFFICIAL messages are shown in full: sent by the COIN-OP lobby container, payload matching the hub's digest.
 * Anyone with a TapeOut container can write to any address, so other senders are only counted, never shown or linked.
 * A challenge's score is the sender's claim; opening the ghost link re-runs the replay on the chip.
 */
import { useCallback, useEffect, useState } from "react";
import { cabinetById } from "../../cabinets";
import type { InboxItem } from "../../engine/tapesend";
import { ghostHash } from "../../engine/ghost";
import { wallet } from "../../lib/app";
import { pick, useI18n } from "../../lib/i18n";
import { useWallet, useWalletDiscovery } from "../../lib/wallet";
import { S } from "../landing/css";
import { LABEL, themeOf } from "../app/kit";

const BOX = S("background:#1a1712;border:1px solid #2e2921;border-radius:12px;padding:10px 12px;display:flex;flex-direction:column;gap:4px;color:#f3ecdf;text-decoration:none");
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

function Item({ m }: { m: InboxItem }) {
  const { t, lang } = useI18n();
  const when = new Date(m.timestamp * 1000).toLocaleDateString(lang === "zh" ? "zh-CN" : "en", { month: "short", day: "numeric" });
  const p = m.message;
  if (p?.kind === "challenge") {
    const def = cabinetById(p.cabinet);
    return (
      <a href={ghostHash(p.cabinet, p.fragment)} style={BOX}>
        <span style={{ ...S("font:400 13px 'Silkscreen',monospace"), color: themeOf(def).col }}>{def ? pick(lang, def.name) : p.cabinet}</span>
        <span style={S("font-size:14px;font-weight:600")}>{t("ib.challenge", { score: p.claimedScore ?? "?" })}</span>
        <span style={S("font-size:12px;color:#a89f8f")}>{t("ib.fromWho", { who: p.challenger ? short(p.challenger) : "?" })} · {when} · <span style={S("color:#ffb547")}>{t("me.g.play")} ›</span></span>
      </a>
    );
  }
  if (p && (p.kind === "receipt" || p.kind === "other"))
    return (
      <div style={BOX}>
        <span style={S("font-size:14px;font-weight:600")}>{p.subject || t("ib.message")}</span>
        <span style={S("font-size:13px;color:#cfc6b6;white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.45")}>{p.body}</span>
        <span style={S("font-size:12px;color:#a89f8f")}>COIN-OP · {when}</span>
      </div>
    );
  return null;
}

/** onConnect opens the wallet sheet (it explains a missing wallet and offers the OKX deep link). */
export function Inbox({ onConnect }: { onConnect?: () => void }) {
  const { t } = useI18n();
  const w = useWallet();
  useWalletDiscovery();
  const [items, setItems] = useState<InboxItem[] | null>(null);
  const [err, setErr] = useState(false);
  const account = w.account;
  const load = useCallback(async () => {
    if (!account) return;
    setErr(false);
    setItems(null);
    try {
      const { inbox } = await import("../../lib/tapesendFlow");
      setItems(await inbox(account));
    } catch {
      setErr(true);
    }
  }, [account]);
  useEffect(() => void load(), [load]);

  const official = items?.filter((m) => m.official && m.message && m.message.kind !== "sealed" && m.message.kind !== "unreadable") ?? [];
  const others = (items?.length ?? 0) - official.length;
  return (
    <div style={S("display:flex;flex-direction:column;gap:8px;margin-top:10px")}>
      <div style={S("display:flex;justify-content:space-between;align-items:center")}>
        <span style={LABEL}>{t("me.inbox").toUpperCase()}</span>
        {account && (
          <button type="button" onClick={() => void load()} style={S("background:none;border:0;color:#ffb547;font:600 12px inherit;cursor:pointer;padding:6px 0;min-height:32px")}>{t("ib.refresh")}</button>
        )}
      </div>
      {!account ? (
        <button type="button" onClick={() => (onConnect ? onConnect() : void wallet.connect().catch(() => {}))} style={{ ...BOX, ...S("cursor:pointer;font:inherit;text-align:left;border-style:dashed") }}>
          <span style={S("color:#cfc6b6;font-size:13px")}>{t("me.inboxBody")}</span>
          <span style={S("color:#ffb547;font-size:13px;font-weight:600")}>{t("ib.connect")} ›</span>
        </button>
      ) : err ? (
        <span role="alert" style={S("font-size:13px;color:#ff8a7a")}>{t("ib.error")}</span>
      ) : items === null ? (
        <span style={S("font-size:13px;color:#a89f8f")}>{t("ib.loading")}</span>
      ) : (
        <>
          {official.length === 0 && <span style={S("font-size:13px;color:#a89f8f")}>{t("ib.empty", { who: short(account) })}</span>}
          {official.map((m) => <Item key={m.index} m={m} />)}
          {others > 0 && <span style={S("font-size:12px;color:#938a7a;line-height:1.45")}>{t("ib.others", { n: others })}</span>}
        </>
      )}
    </div>
  );
}

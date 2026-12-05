/** Bottom sheet and the wallet states: designs App 1 · 07 (connect) and 08 (wrong network, not installed, rejected). */
import { useEffect, useRef, type ReactNode } from "react";
import { wallet } from "../../lib/app";
import { useI18n, type MsgKey } from "../../lib/i18n";
import { mobileDeepLink, useWallet } from "../../lib/wallet";
import { isMobile } from "../../engine/wallet";
import { S } from "../landing/css";
import { primaryBtn, quietBtn, themeOf } from "../app/kit";

const T = themeOf(undefined);
const Dots = () => <span className="dots" aria-hidden="true"><i /><i /><i /></span>;

export function Sheet({ onClose, label, children }: { onClose: () => void; label: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  // Parents re-render every second (chain clock) with a new onClose: keep it in a ref so focus moves once, on open.
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const k = (e: KeyboardEvent) => e.key === "Escape" && close.current();
    window.addEventListener("keydown", k);
    return () => {
      window.removeEventListener("keydown", k);
      before?.focus?.();
    };
  }, []);
  return (
    <div onClick={(e) => e.target === e.currentTarget && onClose()} style={S("position:fixed;top:0;left:0;right:0;bottom:0;z-index:30;background:rgba(11,10,8,.7);display:flex;align-items:flex-end;justify-content:center")}>
      <div role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} ref={ref} className="ld-sheet sheet-max"
        style={S("width:100%;max-width:480px;overflow-y:auto;box-sizing:border-box;background:#221d16;border-radius:24px 24px 0 0;box-shadow:0 -12px 40px rgba(0,0,0,.6),inset 0 1px 0 #3a3328;padding:10px 20px 26px;padding-bottom:max(26px, env(safe-area-inset-bottom));display:flex;flex-direction:column;gap:14px;outline:none")}>
        <div aria-hidden="true" style={S("width:36px;height:4px;border-radius:2px;background:#3a3328;align-self:center;flex:none")} />
        {children}
      </div>
    </div>
  );
}

const Tag = ({ c, children }: { c: string; children: ReactNode }) => <div style={{ ...S("font:600 11px 'IBM Plex Mono',monospace;letter-spacing:.08em"), color: c }}>{children}</div>;
const Title = ({ children }: { children: ReactNode }) => <div style={S("font-weight:600;font-size:22px;line-height:1.25")}>{children}</div>;
const Body = ({ children }: { children: ReactNode }) => <div style={S("font-size:15px;line-height:1.55;color:#cfc6b6")}>{children}</div>;

/** Every wallet state in one sheet. Rejected never reads as an error: nothing was sent. */
export function WalletSheet({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const w = useWallet();
  const link = mobileDeepLink(w);
  const connect = (id?: string) => void wallet.connect(id).then(() => onClose(), () => {});
  const err = w.error && w.error !== "rejected" ? <div role="alert" style={S("font-size:13px;color:#ff8a6b")}>✗ {t(`werr.${w.error}` as MsgKey, { detail: "" })}</div> : null;

  let body: ReactNode;
  if (w.status === "connected" && w.wrongNetwork)
    body = (
      <>
        <Tag c="#f2d15c">{t("wallet.wrongTag")}</Tag>
        <Title>{t("wallet.wrongTitle")}</Title>
        <Body>{t("wallet.wrongBody")}</Body>
        {err}
        <button type="button" disabled={w.switching} onClick={() => void wallet.ensureChain().then(onClose, () => {})} style={{ ...primaryBtn(T, 56), gap: 10 }}>
          {w.switching ? <><Dots />{t("wallet.switching")}</> : t("wallet.switch")}
        </button>
      </>
    );
  else if (w.status === "connected")
    body = (
      <>
        <Tag c="#7ee2a8">✓ X LAYER</Tag>
        <div style={S("font:600 14px 'IBM Plex Mono',monospace;word-break:break-all")}>{w.account}</div>
        <Body>{w.wallet?.name}</Body>
        <button type="button" onClick={() => (wallet.disconnect(), onClose())} style={{ ...quietBtn(48), border: "1.5px solid #3a3328", background: "transparent" }}>{t("wallet.disconnect")}</button>
      </>
    );
  else if (w.options.length === 0)
    body = (
      <>
        <Tag c="#a89f8f">{t("wallet.notInstalled")}</Tag>
        <Title>{t("wallet.notInstalledTitle")}</Title>
        <Body>{t(typeof navigator !== "undefined" && isMobile(navigator.userAgent) ? "wallet.notInstalledMobile" : "wallet.notInstalledDesktop")}</Body>
        {link && <a href={link} style={primaryBtn(T, 56)}>{t("wallet.openOkx")}</a>}
      </>
    );
  else if (w.error === "rejected")
    body = (
      <>
        <Tag c="#a89f8f">{t("wallet.rejectedTag")}</Tag>
        <Title>{t("wallet.rejectedTitle")}</Title>
        <Body>{t("wallet.rejectedBody")}</Body>
        <button type="button" onClick={() => connect()} style={{ ...quietBtn(48), border: "1.5px solid #3a3328", background: "transparent" }}>{t("wallet.again")}</button>
      </>
    );
  else
    body = (
      <>
        <Tag c="#ffb547">{t("sheet.step1")}</Tag>
        <Title>{t("wallet.title")}</Title>
        <Body>{t("wallet.why")}</Body>
        <div style={S("display:flex;flex-direction:column;gap:8px;background:#1a1712;border-radius:12px;padding:12px;font-size:13px;color:#cfc6b6")}>
          <div>✓ {t("wallet.b1")}</div><div>✓ {t("wallet.b2")}</div><div>✓ {t("wallet.b3")}</div>
        </div>
        {err}
        {w.options.map((o, i) => (
          <button key={o.id} type="button" disabled={w.status === "connecting"} onClick={() => connect(o.id)} style={i === 0 ? { ...primaryBtn(T, 56), gap: 10 } : { ...quietBtn(48), border: "1.5px solid #3a3328", background: "transparent" }}>
            {w.status === "connecting" ? <><Dots />{t("wallet.connecting")}</> : t("wallet.use", { name: o.name })}
          </button>
        ))}
      </>
    );
  return (
    <Sheet onClose={onClose} label={t("wallet.title")}>
      {body}
      <button type="button" onClick={onClose} style={S("height:44px;background:none;border:0;font-size:15px;color:#a89f8f;cursor:pointer")}>{w.status === "connected" ? t("common.close") : t("common.cancel")}</button>
    </Sheet>
  );
}

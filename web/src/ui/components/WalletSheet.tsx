import { useEffect, useRef, type ReactNode } from "react";
import { wallet } from "../../lib/app";
import { useI18n, type MsgKey } from "../../lib/i18n";
import { mobileDeepLink, useWallet } from "../../lib/wallet";
import { isMobile } from "../../engine/wallet";
import { Dots } from "./Bits";

export function Sheet({ onClose, label, children }: { onClose: () => void; label: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => {
      window.removeEventListener("keydown", k);
      before?.focus?.();
    };
  }, [onClose]);
  return (
    <div className="scrim" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} ref={ref}>{children}</div>
    </div>
  );
}

/** Every wallet state in one sheet: connect, not installed, rejected, wrong network, connected. */
export function WalletSheet({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const w = useWallet();
  const link = mobileDeepLink(w);
  const connect = (id?: string) => void wallet.connect(id).then(() => onClose(), () => {});

  let body: ReactNode;
  if (w.status === "connected" && w.wrongNetwork)
    body = (
      <>
        <span className="label warn">{t("wallet.wrongTag")}</span>
        <h3>{t("wallet.wrongTitle")}</h3>
        <p className="small">{t("wallet.wrongBody")}</p>
        {w.error && <p className="small error" role="alert">✗ {t(`werr.${w.error}` as MsgKey, { detail: "" })}</p>}
        <button className="btn btn-primary btn-block" type="button" disabled={w.switching} onClick={() => void wallet.ensureChain().then(onClose, () => {})}>
          {w.switching ? <><Dots />{t("wallet.switching")}</> : t("wallet.switch")}
        </button>
      </>
    );
  else if (w.status === "connected")
    body = (
      <>
        <span className="label ok">✓ X LAYER</span>
        <h3 className="mono">{w.account}</h3>
        <p className="small dim">{w.wallet?.name}</p>
        <button className="btn btn-block" type="button" onClick={() => (wallet.disconnect(), onClose())}>{t("wallet.disconnect")}</button>
      </>
    );
  else if (w.options.length === 0)
    body = (
      <>
        <span className="label">{t("wallet.notInstalled")}</span>
        <h3>{t("wallet.notInstalledTitle")}</h3>
        <p className="small">{t(typeof navigator !== "undefined" && isMobile(navigator.userAgent) ? "wallet.notInstalledMobile" : "wallet.notInstalledDesktop")}</p>
        {link && <a className="btn btn-primary btn-block" href={link}>{t("wallet.openOkx")}</a>}
      </>
    );
  else if (w.error === "rejected")
    body = (
      <>
        <span className="label">{t("wallet.rejectedTag")}</span>
        <h3>{t("wallet.rejectedTitle")}</h3>
        <p className="small">{t("wallet.rejectedBody")}</p>
        <button className="btn btn-primary btn-block" type="button" onClick={() => connect()}>{t("wallet.again")}</button>
      </>
    );
  else
    body = (
      <>
        <span className="label" style={{ color: "var(--amber)" }}>{t("wallet.tagConnect")}</span>
        <h3>{t("wallet.title")}</h3>
        <p className="small">{t("wallet.why")}</p>
        <div className="small dim stack" style={{ gap: 4 }}>
          <span>✓ {t("wallet.b1")}</span><span>✓ {t("wallet.b2")}</span><span>✓ {t("wallet.b3")}</span>
        </div>
        {w.error && <p className="small error" role="alert">✗ {t(`werr.${w.error}` as MsgKey, { detail: "" })}</p>}
        {w.options.map((o, i) => (
          <button key={o.id} className={"btn btn-block" + (i === 0 ? " btn-primary" : "")} type="button" disabled={w.status === "connecting"} onClick={() => connect(o.id)}>
            {w.status === "connecting" ? <><Dots />{t("wallet.connecting")}</> : t("wallet.use", { name: o.name })}
          </button>
        ))}
      </>
    );
  return (
    <Sheet onClose={onClose} label={t("wallet.title")}>
      {body}
      <button className="btn btn-quiet" type="button" onClick={onClose}>{w.status === "connected" ? t("common.close") : t("common.cancel")}</button>
    </Sheet>
  );
}

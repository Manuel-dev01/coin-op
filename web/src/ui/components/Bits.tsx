import type { CSSProperties, ReactNode } from "react";
import type { CabinetDef } from "../../engine/cabinet";
import { explorerAddress, explorerTx, type Hex } from "../../config/deployments";
import { shortAddr } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { useWallet } from "../../lib/wallet";

/** The cabinet's phosphor colour, as the --phos token. */
export const phosphor = (def: CabinetDef | undefined): CSSProperties => (def ? ({ "--phos": def.palette.glow } as CSSProperties) : {});

/** DEMO/MOCK label. Rendered for every cabinet with demo: true (no unlabeled mock data). */
export function DemoBadge({ def }: { def: CabinetDef }) {
  const { t } = useI18n();
  if (!def.demo) return null;
  return <span className="badge badge-demo" title="MOCK/DEMO">{t("badge.demo")} · {t("badge.mock")}</span>;
}

export function ChainBadge({ def }: { def: CabinetDef }) {
  const { t } = useI18n();
  if (!def.onchain) return <span className="badge badge-dim">○ {t("badge.notOnchain")}</span>;
  const text = <>✓ {t("badge.onchain")} #{def.onchain.circuitId}</>;
  return def.onchain.tx ? (
    <a className="badge badge-ok" href={explorerTx(def.onchain.tx)} target="_blank" rel="noopener noreferrer">{text}</a>
  ) : (
    <span className="badge badge-ok">{text}</span>
  );
}

export function TxLink({ hash }: { hash: Hex }) {
  return <a className="mono" href={explorerTx(hash)} target="_blank" rel="noopener noreferrer" title={hash}>{shortAddr(hash)} ↗</a>;
}

export function AddrLink({ addr, full }: { addr: Hex; full?: boolean }) {
  return <a className="mono" href={explorerAddress(addr)} target="_blank" rel="noopener noreferrer" title={addr}>{full ? addr : shortAddr(addr)} ↗</a>;
}

export function Dots() {
  return <span className="dots" aria-hidden="true"><i /><i /><i /></span>;
}

export function Stat({ k, children }: { k: string; children: ReactNode }) {
  return <div><span className="label">{k}</span><b>{children}</b></div>;
}

export function WalletButton({ onOpen }: { onOpen: () => void }) {
  const { t } = useI18n();
  const w = useWallet();
  const label = w.status === "connected" && w.account
    ? w.wrongNetwork ? `! X Layer` : shortAddr(w.account)
    : t("wallet.connectShort");
  return (
    <button className="btn btn-small" type="button" onClick={onOpen}>
      {w.status === "connecting" ? <Dots /> : null}{label}
    </button>
  );
}

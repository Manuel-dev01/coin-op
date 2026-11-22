import type { CabinetDef } from "../../engine/cabinet";
import { explorerAddress, explorerTx, type Hex } from "../../config/deployments";
import { useI18n } from "../../lib/i18n";

/** DEMO/MOCK label. Rendered for every cabinet with demo: true (CLAUDE.md hard rule 1). */
export function DemoBadge({ def }: { def: CabinetDef }) {
  const { t } = useI18n();
  if (!def.demo) return null;
  return <span className="badge badge-demo" title="MOCK/DEMO">{t("badge.demo")} · {t("badge.mock")}</span>;
}

export function ChainBadge({ def }: { def: CabinetDef }) {
  const { t } = useI18n();
  return def.onchain ? <span className="badge badge-ok">{t("badge.onchain")}</span> : <span className="badge badge-dim">{t("badge.notOnchain")}</span>;
}

const short = (h: string) => (h.length > 14 ? `${h.slice(0, 8)}…${h.slice(-6)}` : h);

export function TxLink({ hash }: { hash: Hex }) {
  return <a className="mono" href={explorerTx(hash)} target="_blank" rel="noopener noreferrer" title={hash}>{short(hash)}</a>;
}

export function AddrLink({ addr, full }: { addr: Hex; full?: boolean }) {
  return <a className="mono" href={explorerAddress(addr)} target="_blank" rel="noopener noreferrer" title={addr}>{full ? addr : short(addr)}</a>;
}

export function WalletButton() {
  const { t } = useI18n();
  return (
    <button className="btn btn-small wallet" type="button" disabled title={t("wallet.soon")}>
      {t("wallet.connect")} <span className="dim">· {t("wallet.soon")}</span>
    </button>
  );
}

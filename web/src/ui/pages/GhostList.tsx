/** Me → Ghosts (App 3 · 19 tab): ghosts you shared and opened, on this device only. */
import { useState } from "react";
import { cabinetById } from "../../cabinets";
import { ghostHash, ghostUrl } from "../../engine/ghost";
import { copyText } from "../../lib/dom";
import { useGhosts, type GhostEntry } from "../../lib/ghosts";
import { pick, useI18n } from "../../lib/i18n";
import { S } from "../landing/css";
import { LABEL, themeOf } from "../app/kit";
import { ComingSoon } from "../app/Shell";
import { href } from "../../lib/router";

const pad = (n: number) => String(n).padStart(3, "0");

function Row({ e }: { e: GhostEntry }) {
  const { t, lang } = useI18n();
  const [copied, setCopied] = useState(false);
  const def = cabinetById(e.cabinet);
  const th = themeOf(def);
  const when = new Date(e.at).toLocaleDateString(lang === "zh" ? "zh-CN" : "en", { month: "short", day: "numeric" });
  const who = e.name ? `“${e.name}”` : t("gh.friend");
  const [status, col] =
    e.dir === "sent" ? [t("me.g.yours"), "#cfc6b6"]
    : e.best === undefined ? [t("me.g.unplayed"), "#a89f8f"]
    : e.best > e.score ? [t("me.g.beaten", { you: e.best, ghost: e.score }), "#7ee2a8"]
    : [t("me.g.notYet", { you: e.best }), "#ffb547"];
  const body = (
    <>
      <div style={S("display:flex;flex-direction:column;gap:3px;min-width:0")}>
        <span style={{ ...S("font:400 13px 'Silkscreen',monospace"), color: th.col }}>{def ? pick(lang, def.name) : e.cabinet}</span>
        <span style={S("font-size:13px;color:#a89f8f;overflow:hidden;text-overflow:ellipsis;white-space:nowrap")}>{e.dir === "sent" ? t("me.g.sent") : t("me.g.from", { who })} · {when}</span>
      </div>
      <span style={S("font:400 24px 'Silkscreen',monospace;text-align:right")}>{pad(e.score)}</span>
      <span style={{ ...S("font:600 11px 'IBM Plex Mono',monospace"), color: col }}>{status}</span>
      <span style={S("font-size:13px;color:#ffb547;text-align:right")}>{e.dir === "sent" ? (copied ? `✓ ${t("cab.copied")}` : t("me.g.copy")) : t("me.g.play")} ›</span>
    </>
  );
  const box = S("background:#1a1712;border:1px solid #2e2921;border-radius:12px;padding:10px 12px;display:grid;grid-template-columns:1fr auto;gap:4px;align-items:center;text-decoration:none;color:#f3ecdf;text-align:left;font:inherit;width:100%;box-sizing:border-box;cursor:pointer");
  if (e.dir === "sent")
    return <button type="button" onClick={async () => setCopied(await copyText(ghostUrl(e.cabinet, e.fragment)))} style={box}>{body}</button>;
  return <a href={ghostHash(e.cabinet, e.fragment, e.name)} style={box}>{body}</a>;
}

export function GhostList() {
  const { t } = useI18n();
  const list = useGhosts();
  return (
    <div style={S("display:flex;flex-direction:column;gap:8px")}>
      <div style={LABEL}>{t("me.ghostsDevice")}</div>
      {list.length === 0 ? (
        <ComingSoon title={t("me.ghostsNone")} body={t("me.ghostsNoneBody")} cta={<a href={href("arcade")} style={S("color:#ffb547;font-weight:600;font-size:14px;text-decoration:none")}>{t("soon.practice")} ›</a>} />
      ) : (
        list.map((e) => <Row key={`${e.dir}/${e.cabinet}/${e.fragment}`} e={e} />)
      )}
      <div aria-disabled="true" style={S("display:flex;justify-content:space-between;align-items:center;gap:10px;border:1px dashed #3a3328;border-radius:12px;padding:10px 12px;color:#938a7a;font-size:13px;margin-top:6px")}>
        <span style={S("display:flex;flex-direction:column;gap:2px")}><span style={S("color:#cfc6b6")}>{t("me.inbox")}</span><span style={S("font-size:12px;line-height:1.4")}>{t("me.inboxBody")}</span></span>
        <span style={LABEL}>{t("common.soon").toUpperCase()}</span>
      </div>
    </div>
  );
}

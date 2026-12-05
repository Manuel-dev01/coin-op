/** App chrome from the designs: mobile header + bottom tabs (App 1-3), desktop top bar (App 3 D1-D3). */
import { useEffect, useState, type ReactNode } from "react";
import { useI18n } from "../../lib/i18n";
import { href } from "../../lib/router";
import { S } from "../landing/css";

export function useDesk(min = 860) {
  const q = typeof window !== "undefined" && window.matchMedia ? window.matchMedia(`(min-width:${min}px)`) : null;
  const [d, set] = useState(() => !!q?.matches);
  useEffect(() => {
    if (!q) return;
    const on = () => set(q.matches);
    q.addEventListener?.("change", on);
    return () => q.removeEventListener?.("change", on);
  }, [q]);
  return d;
}

export type Tab = "arcade" | "tournaments" | "proof" | "me" | "sponsor" | "create" | null;

export function LangPill({ long }: { long?: boolean }) {
  const { lang, setLang, t } = useI18n();
  return (
    <button type="button" aria-label={t("me.language")} onClick={() => setLang(lang === "en" ? "zh" : "en")} style={S("font:600 11px 'IBM Plex Mono',monospace;border:1px solid #3a3328;border-radius:999px;padding:0 10px;height:32px;min-width:44px;color:#cfc6b6;background:none;cursor:pointer;white-space:nowrap")}>
      <span style={{ color: lang === "en" ? "#f3ecdf" : "#938a7a" }}>EN</span> · <span lang="zh-CN" style={{ color: lang === "zh" ? "#f3ecdf" : "#938a7a" }}>{long ? "中文" : "中"}</span>
    </button>
  );
}

export function Header({ wallet, desk, tab }: { wallet: ReactNode; desk: boolean; tab: Tab }) {
  const { t } = useI18n();
  const links: [Exclude<Tab, null>, string][] = [["arcade", t("nav.play")], ["tournaments", t("nav.tournaments")], ["proof", t("nav.proof")], ["sponsor", t("nav.sponsor")], ["create", t("nav.create")], ["me", t("nav.me")]];
  if (desk)
    return (
      <header style={S("height:64px;flex:none;display:flex;justify-content:space-between;align-items:center;padding:0 40px;border-bottom:1px solid #1f1b15;background:#100e0b;position:sticky;top:0;z-index:10")}>
        <div style={S("display:flex;align-items:center;gap:36px")}>
          <a href={href()} style={S("font:400 20px 'Silkscreen',monospace;color:#ffb547;text-shadow:0 0 10px rgba(255,181,71,.5);text-decoration:none")}>COIN-OP</a>
          <nav aria-label="COIN-OP" style={S("display:flex;gap:24px;font-size:14px")}>
            {links.map(([k, l]) => (
              <a key={k} href={href(k)} aria-current={tab === k ? "page" : undefined} style={{ textDecoration: "none", color: tab === k ? "#ffb547" : "#cfc6b6", fontWeight: tab === k ? 600 : 400 }}>{l}</a>
            ))}
          </nav>
        </div>
        <div style={S("display:flex;gap:10px;align-items:center")}><LangPill long />{wallet}</div>
      </header>
    );
  return (
    <header style={S("display:flex;justify-content:space-between;align-items:center;padding:14px 16px 10px;background:#100e0b;position:sticky;top:0;z-index:10")}>
      <a href={href()} style={S("font:400 18px 'Silkscreen',monospace;color:#ffb547;text-shadow:0 0 8px rgba(255,181,71,.5);text-decoration:none")}>COIN-OP</a>
      <div style={S("display:flex;gap:8px;align-items:center")}><LangPill />{wallet}</div>
    </header>
  );
}

export function BottomTabs({ tab }: { tab: Tab }) {
  const { t } = useI18n();
  const tabs: [Exclude<Tab, null>, string, string, boolean][] = [
    ["arcade", "▦", t("nav.play"), true], ["tournaments", "◎", t("nav.tournaments"), false], ["proof", "✓", t("nav.proof"), false], ["me", "◐", t("nav.me"), false],
  ];
  return (
    <nav aria-label="COIN-OP" className="tabbar" style={S("position:fixed;left:0;right:0;bottom:0;z-index:10;display:grid;grid-template-columns:repeat(4,1fr);border-top:1px solid #2e2921;background:#0b0a08;padding-bottom:6px;padding-bottom:max(6px, env(safe-area-inset-bottom))")}>
      {tabs.map(([k, g, l, pixel]) => (
        <a key={k} href={href(k)} aria-current={tab === k ? "page" : undefined} style={{ ...S("display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;font-size:11px;text-decoration:none"), color: tab === k ? "#ffb547" : "#a89f8f", fontWeight: tab === k ? 600 : 400 }}>
          <span aria-hidden="true" style={pixel ? S("font:400 16px 'Silkscreen',monospace") : S("font-size:16px")}>{g}</span>{l}
        </a>
      ))}
    </nav>
  );
}

/** "Coming soon" in the designs' empty-state style (Design System 18). */
export function ComingSoon({ title, body, cta }: { title: string; body: string; cta?: ReactNode }) {
  return (
    <div style={S("background:#1a1712;border:1px dashed #3a3328;border-radius:14px;padding:24px;display:flex;flex-direction:column;gap:10px;align-items:flex-start")}>
      <div aria-hidden="true" style={S("display:grid;grid-template-columns:repeat(4,10px);gap:3px")}>
        {[0, 1, 0, 0, 0, 0, 0, 0].map((v, i) => <span key={i} style={{ height: 10, background: v ? "#ffb547" : "#3a3328", opacity: v ? 0.8 : 1 }} />)}
      </div>
      <div style={S("font-weight:600;font-size:16px")}>{title}</div>
      <div style={S("font-size:14px;color:#cfc6b6;line-height:1.5")}>{body}</div>
      {cta}
    </div>
  );
}

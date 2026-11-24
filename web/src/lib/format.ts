/** Display helpers without viem (used in the main bundle). */
import type { Lang } from "./i18n";

/** Exact decimal string; trailing zeros dropped. */
export function formatUnits(v: bigint, decimals: number): string {
  const neg = v < 0n;
  const s = (neg ? -v : v).toString().padStart(decimals + 1, "0");
  const whole = s.slice(0, s.length - decimals);
  const frac = s.slice(s.length - decimals).replace(/0+$/, "");
  return (neg ? "-" : "") + whole + (frac ? `.${frac}` : "");
}

/** "2d 03h", "5h 04m", "4:09". Never negative. */
export function duration(seconds: bigint): string {
  const s = seconds > 0n ? Number(seconds) : 0;
  const p = (n: number) => String(n).padStart(2, "0");
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d) return `${d}d ${p(h)}h`;
  if (h) return `${h}h ${p(m)}m`;
  return `${m}:${p(s % 60)}`;
}

/** Full length in words, for rules text. */
export function windowText(seconds: number, lang: Lang): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.round((seconds % 3600) / 60);
  const parts = lang === "zh" ? [h && `${h} 小时`, m && `${m} 分钟`] : [h && `${h} h`, m && `${m} min`];
  return parts.filter(Boolean).join(" ");
}

export function localTime(unix: bigint, lang: Lang): string {
  return new Date(Number(unix) * 1000).toLocaleString(lang === "zh" ? "zh-CN" : "en-GB", {
    month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
  });
}

export const shortAddr = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
export const bpsPct = (bps: number) => (bps / 100).toString();

/**
 * The landing is ported from the design's inline styles. S("...") turns a CSS declaration string into a React style
 * object, unchanged except: the design's web fonts become our self-hosted ones (Chinese falls back to system fonts),
 * and `inset` is expanded for older in-app webviews.
 */
import type { CSSProperties } from "react";

const FONTS: [RegExp, string][] = [
  [/'Silkscreen',\s*monospace/g, "var(--pixel)"],
  [/'IBM Plex Mono'(,\s*'Noto Sans SC')?,\s*monospace/g, "var(--mono)"],
  [/'IBM Plex Sans'(,\s*'Noto Sans SC')?,\s*(system-ui,\s*)?sans-serif/g, "var(--font)"],
  [/'Noto Sans SC',\s*sans-serif/g, "var(--font)"],
];
export const fonts = (v: string) => FONTS.reduce((s, [re, to]) => s.replace(re, to), v);

const cache = new Map<string, CSSProperties>();
export function S(decl: string): CSSProperties {
  let o = cache.get(decl);
  if (o) return o;
  o = {};
  const out = o as Record<string, string>;
  for (const part of decl.split(/;(?![^(]*\))/)) {
    const i = part.indexOf(":");
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = fonts(part.slice(i + 1).trim());
    if (!k) continue;
    if (k === "inset") {
      const [a, b = a, c = a, d = b] = v.split(/\s+/);
      Object.assign(out, { top: a, right: b, bottom: c, left: d });
      continue;
    }
    const key = k.replace(/^-webkit-/, "Webkit-").replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase()).replace(/^Webkit-/, "Webkit");
    out[key.startsWith("Webkit") ? key : key.charAt(0).toLowerCase() + key.slice(1)] = v;
  }
  cache.set(decl, o);
  return o;
}

/** Small DOM helpers that work in mobile in-app browsers (OKX Wallet webview) as well as desktop. */
import type { DieTheme } from "../engine/dieshot";
import { getSettings } from "./settings";

/** Clipboard with a fallback for webviews that block navigator.clipboard. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

/** The OS setting, or the player's override in Settings (lib/settings.ts). */
export const reducedMotion = () =>
  typeof window !== "undefined" && (getSettings().motion === "reduce" || !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

/** Offer a text file to save. Some in-app browsers ignore this: always show a copy button next to it. */
export function saveTextFile(name: string, text: string, type: string): boolean {
  try {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return true;
  } catch {
    return false;
  }
}

export function cssVar(name: string, fallback: string): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

/** Die-shot colours come from the design tokens in styles.css. */
export function dieThemeFromCss(): DieTheme {
  return {
    bg: cssVar("--die-bg", "#05070a"),
    wireOff: cssVar("--die-wire-off", "#1c2433"),
    wireOn: cssVar("--die-wire-on", "#39ff88"),
    nandOff: cssVar("--die-nand-off", "#1b2a3a"),
    nandOn: cssVar("--die-nand-on", "#7dffb5"),
    latchOff: cssVar("--die-latch-off", "#3a2a10"),
    latchOn: cssVar("--die-latch-on", "#ffcc33"),
    ioOff: cssVar("--die-io-off", "#24324a"),
    ioOn: cssVar("--die-io-on", "#6cc8ff"),
  };
}

/**
 * Size a canvas's backing store to its CSS width × devicePixelRatio (capped for low-end phones), with height =
 * width × aspect. The CSS gives canvases `height: auto`, so the intrinsic size sets the shape; this avoids relying
 * on CSS aspect-ratio, which older in-app webviews lack.
 */
export function fitCanvas(canvas: HTMLCanvasElement, aspect: number, maxDpr = 2): { w: number; h: number } {
  const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
  const cssW = canvas.getBoundingClientRect().width || canvas.parentElement?.clientWidth || 300;
  const w = Math.max(1, Math.round(cssW * dpr));
  const h = Math.max(1, Math.round(w * aspect));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  return { w, h };
}

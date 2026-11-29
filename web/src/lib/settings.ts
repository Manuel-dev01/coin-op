/**
 * Player settings (App 3 · 20): sound, haptics, reduced motion. Per-browser conveniences in localStorage; every read
 * survives blocked storage. Sound starts off inside wallet in-app browsers (design note), on elsewhere.
 */
import { useSyncExternalStore } from "react";

export type Settings = { sound: boolean; haptics: boolean; motion: "os" | "reduce" };
const KEY = "coinop.settings.v1";
const inWallet = () => typeof navigator !== "undefined" && /OKApp|OKEx|okxwallet|MetaMask|Trust|TokenPocket/i.test(navigator.userAgent);
const defaults = (): Settings => ({ sound: !inWallet(), haptics: true, motion: "os" });

let cache: Settings | null = null;
const subs = new Set<() => void>();

export function getSettings(): Settings {
  if (cache) return cache;
  let v: Partial<Settings> = {};
  try {
    v = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Settings>;
  } catch {
    /* defaults */
  }
  const d = defaults();
  cache = {
    sound: typeof v.sound === "boolean" ? v.sound : d.sound,
    haptics: typeof v.haptics === "boolean" ? v.haptics : d.haptics,
    motion: v.motion === "reduce" ? "reduce" : "os",
  };
  return cache;
}

export function setSettings(p: Partial<Settings>) {
  cache = { ...getSettings(), ...p };
  try {
    localStorage.setItem(KEY, JSON.stringify(cache));
  } catch {
    /* kept for this visit */
  }
  for (const f of subs) f();
}

export function useSettings(): Settings {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    getSettings,
    getSettings,
  );
}

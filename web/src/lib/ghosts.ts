/**
 * Ghosts on this device (App 3 · 19, Ghosts tab): links you shared and links you opened, kept in localStorage only.
 * Every read and write survives blocked storage (then the list lasts for this visit). Scores here are recomputed by
 * the chip when the entry is made; nothing is sent anywhere.
 */
import { useSyncExternalStore } from "react";

export type GhostEntry = {
  dir: "sent" | "received";
  cabinet: string;
  fragment: string;
  /** the ghost's score, recomputed by running the chip */
  score: number;
  /** untrusted name from the link (received only) */
  name?: string;
  /** your best score against it (received only) */
  best?: number;
  at: number;
};

const KEY = "coinop.ghosts.v1";
const MAX = 50;

let cache: GhostEntry[] | null = null;
const subs = new Set<() => void>();

const valid = (e: any): e is GhostEntry =>
  e && (e.dir === "sent" || e.dir === "received") && typeof e.cabinet === "string" && typeof e.fragment === "string" &&
  Number.isInteger(e.score) && Number.isFinite(e.at) && (e.best === undefined || Number.isInteger(e.best)) && (e.name === undefined || typeof e.name === "string");

export function getGhosts(): GhostEntry[] {
  if (cache) return cache;
  let v: unknown = [];
  try {
    v = JSON.parse(localStorage.getItem(KEY) ?? "[]");
  } catch {
    /* empty */
  }
  cache = Array.isArray(v) ? v.filter(valid).slice(0, MAX) : [];
  return cache;
}

function save(list: GhostEntry[]) {
  cache = list.slice(0, MAX);
  try {
    localStorage.setItem(KEY, JSON.stringify(cache));
  } catch {
    /* kept for this visit */
  }
  for (const f of subs) f();
}

const same = (a: GhostEntry, dir: GhostEntry["dir"], cabinet: string, fragment: string) => a.dir === dir && a.cabinet === cabinet && a.fragment === fragment;

/** Add or refresh an entry (newest first). A received ghost that is one of your own sent ones is not recorded. */
export function recordGhost(e: Omit<GhostEntry, "at" | "best">) {
  const list = getGhosts();
  if (e.dir === "received" && list.some((x) => same(x, "sent", e.cabinet, e.fragment))) return;
  const old = list.find((x) => same(x, e.dir, e.cabinet, e.fragment));
  const next: GhostEntry = { ...old, ...e, at: Date.now() };
  if (!next.name) delete next.name;
  save([next, ...list.filter((x) => x !== old)]);
}

/** Keep your best score against a received ghost. */
export function recordGhostAttempt(cabinet: string, fragment: string, score: number) {
  const list = getGhosts();
  const i = list.findIndex((x) => same(x, "received", cabinet, fragment));
  if (i < 0) return;
  const e = list[i]!;
  if (e.best !== undefined && e.best >= score) return;
  const copy = list.slice();
  copy[i] = { ...e, best: score };
  save(copy);
}

export function useGhosts(): GhostEntry[] {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    getGhosts,
    getGhosts,
  );
}

/** for tests */
export function resetGhostCache() {
  cache = null;
}

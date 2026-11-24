/**
 * Is this browser's storage safe enough to hold a salt until the reveal? Losing it loses the claim.
 *
 *  blocked  - storage is missing, fails, is partitioned (cross-origin iframe) or looks like private mode:
 *             committing is not allowed here.
 *  unproven - it works now, but we have not yet seen it survive a browser session. Committing needs a saved backup
 *             of that exact run first.
 *  durable  - a marker written in an earlier session is still here. A backup is still strongly recommended.
 *
 * Private mode has no official API; the checks below are known heuristics. They can miss (then "unproven" still
 * forces a backup). Behaviour inside the OKX in-app browser has not been tested on a device.
 */
export type StorageRisk =
  | { level: "blocked"; reason: "unavailable" | "writeFailed" | "iframe" | "private" }
  | { level: "unproven" }
  | { level: "durable" };

export type StorageEnv = {
  local: () => Storage;
  session: () => Storage;
  /** true when inside a cross-origin iframe */
  crossOriginFrame: () => boolean;
  /** resolves true on a strong private-mode signal */
  privateSignal: () => Promise<boolean>;
  now: () => number;
};

const PROBE = "coinop.probe";
const MARK = "coinop.mark.v1";
const MIN_AGE_MS = 10 * 60_000;

export async function assessStorage(env: StorageEnv): Promise<StorageRisk> {
  let ls: Storage;
  try {
    ls = env.local();
    if (!ls) return { level: "blocked", reason: "unavailable" };
  } catch {
    return { level: "blocked", reason: "unavailable" };
  }
  try {
    const v = `${env.now()}:${Math.random()}`;
    ls.setItem(PROBE, v);
    if (ls.getItem(PROBE) !== v) return { level: "blocked", reason: "writeFailed" };
    ls.removeItem(PROBE);
  } catch {
    return { level: "blocked", reason: "writeFailed" };
  }
  if (env.crossOriginFrame()) return { level: "blocked", reason: "iframe" };
  try {
    if (await env.privateSignal()) return { level: "blocked", reason: "private" };
  } catch {
    /* no signal */
  }
  return { level: markDurable(env, ls) ? "durable" : "unproven" };
}

/** A marker from an EARLIER browser session (different session id, at least MIN_AGE old) proves persistence. */
function markDurable(env: StorageEnv, ls: Storage): boolean {
  let sid: string | null = null;
  try {
    const ss = env.session();
    sid = ss.getItem(MARK);
    if (!sid) {
      sid = `${env.now()}-${Math.random().toString(36).slice(2)}`;
      ss.setItem(MARK, sid);
    }
  } catch {
    return false;
  }
  try {
    const raw = ls.getItem(MARK);
    const m = raw ? (JSON.parse(raw) as { sid: string; at: number; ok?: boolean }) : null;
    if (m && typeof m.at === "number") {
      if (m.ok) return true;
      if (m.sid !== sid && env.now() - m.at >= MIN_AGE_MS) {
        ls.setItem(MARK, JSON.stringify({ ...m, ok: true }));
        return true;
      }
      return false;
    }
    ls.setItem(MARK, JSON.stringify({ sid, at: env.now() }));
  } catch {
    return false;
  }
  return false;
}

export function browserStorageEnv(win: Window = window): StorageEnv {
  return {
    local: () => win.localStorage,
    session: () => win.sessionStorage,
    crossOriginFrame: () => {
      if (win.self === win.top) return false;
      try {
        return win.top!.location.origin !== win.location.origin;
      } catch {
        return true; // reading a cross-origin parent throws
      }
    },
    privateSignal: () => privateSignal(win),
    now: () => Date.now(),
  };
}

async function privateSignal(win: Window): Promise<boolean> {
  const nav = win.navigator;
  const ua = nav.userAgent;
  // Wallet in-app browsers may lack these APIs for other reasons: no signal there, the backup gate covers them.
  if (/OKApp|OKEx|okxwallet|; wv\)/i.test(ua)) return false;
  // Firefox private windows reject OPFS / IndexedDB-backed APIs; Safari private rejects OPFS.
  const dir = (nav.storage as { getDirectory?: () => Promise<unknown> } | undefined)?.getDirectory;
  if (dir && win.isSecureContext && (/firefox/i.test(ua) || (/safari/i.test(ua) && !/chrome|chromium|crios|android/i.test(ua)))) {
    try {
      await dir.call(nav.storage);
    } catch {
      return true;
    }
  }
  // Older Chromium incognito: temporary quota far below the JS heap limit.
  const heap = (win.performance as { memory?: { jsHeapSizeLimit: number } }).memory?.jsHeapSizeLimit;
  if (heap && nav.storage?.estimate) {
    const q = (await nav.storage.estimate()).quota;
    if (q !== undefined && q < heap / 4) return true;
  }
  return false;
}

/** Ask the browser not to evict our data (best effort; some browsers ignore or deny it). */
export async function requestPersistence(nav: Navigator = navigator): Promise<boolean> {
  try {
    return (await nav.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}

/** localStorage, or null when it cannot be used at all. */
export function safeLocalStorage(win: Window = window): Storage | null {
  try {
    const s = win.localStorage;
    s.getItem(PROBE);
    return s;
  } catch {
    return null;
  }
}

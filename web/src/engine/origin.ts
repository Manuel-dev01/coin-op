/**
 * Which browser origin may hold tournament secrets (docs/DEPLOY.md §A.2). Every DeWEB site is its own origin with its
 * own localStorage, and each has a second "-open" origin (browsers without Service Workers) with separate storage.
 * A run committed on one origin cannot be revealed from another unless the player imports the backup there.
 * So all tournament play happens on one site, the lobby: `<lobbyId>-2-<processorNumber>.tapekit.org` or its -open twin.
 */
export type OriginInfo = {
  host: string;
  /** "-open" twin of a gateway site: same files, separate storage */
  open: boolean;
  /** the TapeKit site id when on the gateway, else null */
  siteId: number | null;
  /** may tournament play (and thus commit secrets) happen here? */
  allowed: boolean;
  /** where to play instead, when not allowed and the lobby is known */
  lobby: string | null;
};

const GATEWAY = /^([1-9]\d*)-2-(\d+)(-open)?\.tapekit\.org$/i;
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/;

/** lobbyId null = no lobby site published yet: gateway cabinet sites are then never allowed. */
export function originInfo(host: string, lobbyId: number | null, processorNumber: number): OriginInfo {
  const h = host.toLowerCase();
  const m = GATEWAY.exec(h);
  const lobby = lobbyId === null ? null : `https://${lobbyId}-2-${processorNumber}.tapekit.org/`;
  if (m) {
    const siteId = Number(m[1]);
    const ok = lobbyId !== null && siteId === lobbyId && Number(m[2]) === processorNumber;
    return { host: h, open: !!m[3], siteId, allowed: ok, lobby: ok ? null : lobby };
  }
  // Development, or a plain mirror. A mirror is another origin: with a lobby published, play there instead.
  const allowed = LOCAL.test(h.replace(/:\d+$/, "")) || lobbyId === null;
  return { host: h, open: false, siteId: null, allowed, lobby: allowed ? null : lobby };
}

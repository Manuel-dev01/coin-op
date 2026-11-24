/**
 * Backup files for committed runs. A backup holds the replay and the salt, so it is as secret as the run itself until
 * the tournament ends; it is only ever saved or copied by the player. Accepts our wrapped format and the bare list
 * ClaimVault.exportBackup produces.
 */
import { ClaimVault, VaultError, type ClaimScope, type SavedClaim } from "./claim";

export type BackupFile = { kind: "coinop-claim-backup"; v: 1; chainId: number; hub: string; tid: string; player: string; claims: SavedClaim[] };

export function makeBackup(vault: ClaimVault, scope: ClaimScope): string {
  const claims = vault.list(scope);
  if (!claims.length) throw new VaultError("nothing to back up");
  const f: BackupFile = {
    kind: "coinop-claim-backup",
    v: 1,
    chainId: scope.chainId,
    hub: scope.hub,
    tid: scope.tid.toString(),
    player: scope.player,
    claims,
  };
  return JSON.stringify(f, null, 1);
}

export const backupFileName = (s: ClaimScope) => `coinop-backup-t${s.tid}-${s.player.slice(2, 8).toLowerCase()}.json`;

export type ImportError = "notABackup" | "otherTournament" | "otherWallet" | "damaged" | "storage";
export type ImportResult = { ok: true; count: number } | { ok: false; error: ImportError };

export function importBackup(vault: ClaimVault, scope: ClaimScope, text: string): ImportResult {
  let v: unknown;
  try {
    v = JSON.parse(text.trim());
  } catch {
    return { ok: false, error: "notABackup" };
  }
  let claims: unknown = v;
  if (v && typeof v === "object" && !Array.isArray(v)) {
    const f = v as Partial<BackupFile>;
    if (f.kind !== "coinop-claim-backup") return { ok: false, error: "notABackup" };
    if (f.chainId !== scope.chainId || String(f.hub).toLowerCase() !== scope.hub.toLowerCase() || f.tid !== scope.tid.toString())
      return { ok: false, error: "otherTournament" };
    if (String(f.player).toLowerCase() !== scope.player.toLowerCase()) return { ok: false, error: "otherWallet" };
    claims = f.claims;
  }
  if (!Array.isArray(claims) || !claims.length) return { ok: false, error: "notABackup" };
  if (!claims.every(shapeOk)) return { ok: false, error: "damaged" };
  // every entry is re-hashed for this scope before anything is written
  try {
    const n = vault.importBackup(scope, JSON.stringify(claims));
    return { ok: true, count: n };
  } catch (e) {
    const storage = e instanceof VaultError && !/damaged/.test(e.message);
    return { ok: false, error: storage ? "storage" : "damaged" };
  }
}

const hex = (x: unknown, bytes?: number) =>
  typeof x === "string" && (bytes === undefined ? /^0x([0-9a-f]{2})*$/i : new RegExp(`^0x[0-9a-f]{${bytes * 2}}$`, "i")).test(x);
const uint = (x: unknown, max: number) => Number.isInteger(x) && (x as number) >= 0 && (x as number) <= max;

function shapeOk(c: unknown): boolean {
  const x = c as Partial<SavedClaim> | null;
  const r = x?.reveal;
  return (
    !!r && hex(x!.hash, 32) && hex(r.salt, 32) && hex(r.inputsPacked) && uint(r.score, 0xffff) && uint(r.nTicks, 0xffffffff) &&
    Array.isArray(r.checkpoints) && r.checkpoints.every((k) => hex(k, 32)) && typeof x!.savedAt === "number"
  );
}

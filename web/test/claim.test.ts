import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildCircuit, hexToBytes } from "@coin-op/sim";
import { unpackInputLog } from "../src/engine/replay";
import { buildRun, ClaimVault, hashRun, newSalt, VaultError, type ClaimScope, type KV } from "../src/engine/claim";

const fx = (f: string) => JSON.parse(readFileSync(new URL(`../../contracts/test/fixtures/${f}`, import.meta.url), "utf8"));
const web = fx("web-claim.json"); // the same file contracts/test/unit/WebClaim.t.sol checks
const tap = fx("mock-cab1-tap.json");
const circuit = buildCircuit(hexToBytes(tap.netlist), tap.nIn, tap.nOut);
const scope: ClaimScope = { ...web.scope, tid: BigInt(web.scope.tid) };

function mem(): KV & { m: Map<string, string> } {
  const m = new Map<string, string>();
  return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) };
}
function args(i: number) {
  const { score, nTicks, inputsPacked, checkpoints, salt } = web.runs[i];
  return { score, nTicks, inputsPacked, checkpoints, salt };
}

describe("claims", () => {
  it("reproduce the fixture the contracts verify", () => {
    for (const r of web.runs) {
      const run = buildRun(circuit, r.maxTicks, r.seed, unpackInputLog(hexToBytes(r.inputsPacked), r.nTicks));
      expect(run).toEqual({ score: r.score, nTicks: r.nTicks, inputsPacked: r.inputsPacked, checkpoints: r.checkpoints });
      expect(hashRun(scope, { ...run, salt: r.salt })).toBe(r.hash);
    }
  });
  it("fixture covers early OVER, full length and chunk boundaries", () => {
    expect(web.runs.some((r: { nTicks: number; maxTicks: number }) => r.nTicks < r.maxTicks)).toBe(true);
    for (const n of [29, 30, 59, 120]) expect(web.runs.some((r: { nTicks: number }) => r.nTicks === n)).toBe(true);
  });
  it("refuses an unfinished round", () => {
    expect(() => buildRun(circuit, 120, 1, [0, 0])).toThrow(/not finished/);
  });
  it("makes 32-byte salts that differ", () => {
    expect(newSalt()).toMatch(/^0x[0-9a-f]{64}$/);
    expect(newSalt()).not.toBe(newSalt());
  });
});

describe("vault", () => {
  it("keeps every committed run, so a failed replacement loses nothing", () => {
    const v = new ClaimVault(mem());
    const a = v.save(scope, args(0));
    const b = v.save(scope, args(1));
    expect(v.find(scope, a)).toEqual(args(0));
    expect(v.find(scope, b)).toEqual(args(1));
    expect(v.find({ ...scope, tid: 8n }, a)).toBeUndefined();
  });
  it("throws before the commit when storage is full or silently drops writes", () => {
    const full: KV = {
      getItem: () => null,
      setItem: () => {
        throw new Error("quota");
      },
    };
    const silent: KV = { getItem: () => null, setItem: () => {} };
    expect(() => new ClaimVault(full).save(scope, args(0))).toThrow(VaultError);
    expect(() => new ClaimVault(silent).save(scope, args(0))).toThrow(VaultError);
  });
  it("never overwrites unreadable data", () => {
    const kv = mem();
    const v = new ClaimVault(kv);
    v.save(scope, args(0));
    const k = [...kv.m.keys()][0]!;
    for (const bad of ["{broken", "{}"]) {
      kv.m.set(k, bad);
      expect(() => v.save(scope, args(1))).toThrow(VaultError);
      expect(kv.m.get(k)).toBe(bad);
    }
  });
  it("does not return a tampered run", () => {
    const kv = mem();
    const v = new ClaimVault(kv);
    const h = v.save(scope, args(0));
    const k = [...kv.m.keys()][0]!;
    const before = kv.m.get(k)!;
    kv.m.set(k, before.replace(`"score":${args(0).score}`, `"score":${args(0).score + 1}`));
    expect(kv.m.get(k)).not.toBe(before);
    expect(v.find(scope, h)).toBeUndefined();
  });
  it("backups restore, and are rejected for another wallet", () => {
    const v = new ClaimVault(mem());
    const h = v.save(scope, args(0));
    const w = new ClaimVault(mem());
    expect(w.importBackup(scope, v.exportBackup(scope))).toBe(1);
    expect(w.find(scope, h)).toEqual(args(0));
    expect(() => w.importBackup({ ...scope, player: scope.hub }, v.exportBackup(scope))).toThrow(VaultError);
  });
});

// The commit and reveal flows, through the real ChainReader, Rpc, WalletStore, ClaimVault and LeakGuard, against a model
// of the hub. Includes the leak tests: nothing that leaves the browser before `end` contains the replay or the salt.
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { buildCircuit, hexToBytes } from "@coin-op/sim";
import { ChainReader } from "../src/engine/chain";
import { buildRun, ClaimVault, type KV, type RevealArgs } from "../src/engine/claim";
import { assertRevealable, ClaimFlow, scopeKey, type PreparedCommit } from "../src/engine/claimFlow";
import { importBackup, makeBackup } from "../src/engine/backup";
import { canShare, LeakError, LeakGuard, SeedBook } from "../src/engine/leak";
import { packInputLog, replayToFragment, toBase64Url, unpackInputLog } from "../src/engine/replay";
import { Rpc } from "../src/engine/rpc";
import type { StorageRisk } from "../src/engine/storage";
import { derivePlayer, ZERO_HASH } from "../src/engine/tournament";
import { WalletStore } from "../src/engine/wallet";
import { revealReminderIcs } from "../src/engine/ics";
import { FakeHub, FakeProvider, FakeWindow, HUB, ENGINE, memKV, PLAYER } from "./helpers/fakeHub";

const tap = JSON.parse(readFileSync(new URL("../../contracts/test/fixtures/mock-cab1-tap.json", import.meta.url), "utf8"));
const circuit = buildCircuit(hexToBytes(tap.netlist), tap.nIn, tap.nOut); // MOCK/TEST cabinet
const TID = 7n;
const durable: StorageRisk = { level: "durable" };
const unproven: StorageRisk = { level: "unproven" };
const CHAIN = { id: 196, name: "X Layer", rpc: "http://test", explorer: "http://x" };

let hub: FakeHub;
let kv: Storage;
let vault: ClaimVault;
let guard: LeakGuard;
let reader: ChainReader;
let flow: ClaimFlow;
let provider: FakeProvider;
let wallet: WalletStore;
let clock: number;

const log = (salt = 1) => {
  let s = salt * 7919 + 17;
  const rnd = () => ((s ^= s << 13), (s ^= s >>> 17), (s ^= s << 5), s >>> 0);
  return Array.from({ length: 120 }, () => rnd() & 7);
};
const sender = (account = PLAYER) => ({ account, send: (tx: Parameters<WalletStore["send"]>[0]) => wallet.send(tx) });

beforeEach(async () => {
  hub = new FakeHub();
  kv = memKV();
  guard = new LeakGuard();
  clock = 0;
  const rpc = new Rpc("http://test", { fetch: hub.fetch, minIntervalMs: 0, guard: (b) => guard.check(b), sleep: async () => {} });
  reader = new ChainReader(rpc, { chainId: 196, hub: HUB, engine: ENGINE });
  setVault(kv);
  const win = new FakeWindow();
  provider = new FakeProvider(hub);
  win.okxwallet = provider;
  wallet = new WalletStore(win, CHAIN, null, (b) => guard.check(b));
  wallet.start();
  await wallet.connect();
  hub.entered.add(PLAYER.toLowerCase());
});
function setVault(store: KV) {
  vault = new ClaimVault(store);
  const sleep = async (ms: number) => {
    clock += ms;
    await new Promise((r) => setImmediate(r));
  };
  flow = new ClaimFlow({ reader, vault, guard, sleep, now: () => clock });
}
async function prepare(l: number[] = log(), storage: StorageRisk = durable): Promise<PreparedCommit> {
  const v = await reader.view(TID, PLAYER);
  return flow.prepareCommit({ t: v.t, player: PLAYER, seed: v.player!.seed, circuit, attempt: { seed: hub.seed, log: l }, storage });
}
const send = (p: PreparedCommit, backupConfirmed = true) => flow.sendCommit(p, sender(), { backupConfirmed });
async function state() {
  const v = await reader.view(TID, PLAYER);
  return derivePlayer(v.t, v.player!, v.legs, v.timestamp).kind;
}
/** every form the run or salt could take in a body */
function secrets(r: RevealArgs): string[] {
  const l = unpackInputLog(hexToBytes(r.inputsPacked), r.nTicks);
  return [
    r.salt.slice(2), r.inputsPacked.slice(2), replayToFragment({ seed: hub.seed, log: l }), toBase64Url(packInputLog(l)),
    ...r.checkpoints.map((c) => c.slice(2)), JSON.stringify(l),
  ];
}
function assertNoLeakBeforeEnd(rs: RevealArgs[]) {
  const early = hub.bodies.filter((b) => b.at <= hub.t.end);
  expect(early.length).toBeGreaterThan(0);
  for (const b of early) for (const r of rs) for (const s of secrets(r)) expect(b.body.toLowerCase()).not.toContain(s.toLowerCase());
}

// ------------------------------------------------------------------ happy path

describe("full flow", () => {
  it("commit -> reveal, state from chain only, and nothing secret leaves before end", async () => {
    expect(await state()).toBe("entered");
    const p = await prepare();
    expect(await send(p)).toMatchObject({ kind: "confirmed" });
    expect(hub.commitment(PLAYER)).toMatchObject({ hash: p.hash, bond: hub.t.bond, seq: 1 });
    expect(await state()).toBe("committed");

    hub.now = hub.t.end;
    await expect(flow.sendReveal(p.scope, sender())).rejects.toMatchObject({ code: "tooEarly" });
    assertNoLeakBeforeEnd([p.reveal]);

    hub.now = hub.t.end + 1n;
    expect(await state()).toBe("revealOpen");
    expect(await flow.sendReveal(p.scope, sender())).toMatchObject({ kind: "confirmed" });
    expect(hub.claims[0]).toMatchObject({ score: p.reveal.score, nTicks: p.reveal.nTicks });
    expect(await state()).toBe("revealed");
    assertNoLeakBeforeEnd([p.reveal]);
    // and the reveal did carry it, so the search above is able to find it
    expect(hub.bodies.some((b) => b.body.includes(p.reveal.salt.slice(2)))).toBe(true);
    await expect(flow.sendReveal(p.scope, sender())).rejects.toMatchObject({ code: "alreadyRevealed" });
  });
  it("replacement: no second bond, later seq, the new run is the one revealed", async () => {
    const a = await prepare(log(1));
    await send(a);
    const b = await prepare(log(2));
    expect(b.hash).not.toBe(a.hash);
    expect(await send(b)).toMatchObject({ kind: "confirmed" });
    expect(hub.commitment(PLAYER)).toMatchObject({ hash: b.hash, bond: hub.t.bond, seq: 2 });
    assertNoLeakBeforeEnd([a.reveal, b.reveal]);
    hub.now = hub.t.end + 1n;
    await flow.sendReveal(b.scope, sender());
    expect(hub.claims[0]!.score).toBe(b.reveal.score);
  });
  it("a failed replacement leaves the first run revealable", async () => {
    const a = await prepare(log(1));
    await send(a);
    const b = await prepare(log(2));
    provider.behaviour = "reject";
    expect(await send(b)).toMatchObject({ kind: "walletError", code: "rejected" });
    provider.behaviour = "ok";
    hub.now = hub.t.end + 1n;
    expect(flow.findRun(a.scope, hub.commitment(PLAYER).hash)).toEqual(a.reveal);
    expect(await flow.sendReveal(a.scope, sender())).toMatchObject({ kind: "confirmed" });
  });
  it("preparing the same run twice keeps one vault entry and one salt", async () => {
    const a = await prepare();
    const b = await prepare();
    expect(b.hash).toBe(a.hash);
    expect(vault.list(a.scope)).toHaveLength(1);
    await send(a);
    expect(await send(b)).toEqual({ kind: "confirmed" }); // already on chain: nothing sent
    expect(provider.log.filter((m) => m === "eth_sendTransaction")).toHaveLength(1);
  });
  it("another wallet may relay the reveal for the player", async () => {
    const p = await prepare();
    await send(p);
    hub.now = hub.t.end + 1n;
    const relay = "0x5555555555555555555555555555555555555555" as const;
    provider.accounts = [relay];
    expect(await flow.sendReveal(p.scope, sender(relay))).toMatchObject({ kind: "confirmed" });
    expect(hub.claims[0]!.player.toLowerCase()).toBe(PLAYER);
  });
});

// ------------------------------------------------------------------ exact time edges through the flow

describe("time edges", () => {
  it("commit works in the last second of `end` and not one second later", async () => {
    const p = await prepare();
    hub.now = hub.t.end;
    expect(await send(p)).toMatchObject({ kind: "confirmed" });
    const q = await prepare(log(3));
    hub.now = hub.t.end + 1n;
    await expect(send(q)).rejects.toMatchObject({ code: "closed" });
  });
  it("reveal works until revealDeadline inclusive", async () => {
    const p = await prepare();
    await send(p);
    hub.now = hub.revealDeadline + 1n;
    await expect(flow.sendReveal(p.scope, sender())).rejects.toMatchObject({ code: "revealWindowOver" });
    expect(await state()).toBe("missedReveal");
    hub.now = hub.revealDeadline;
    expect(await flow.sendReveal(p.scope, sender())).toMatchObject({ kind: "confirmed" });
  });
  it("missed reveal: bond back after the deadline, then withdraw", async () => {
    const p = await prepare();
    await send(p);
    hub.now = hub.revealDeadline;
    await expect(flow.reclaimBond(TID, PLAYER, sender())).rejects.toMatchObject({ code: "tooEarly" });
    hub.now = hub.revealDeadline + 1n;
    expect(await flow.reclaimBond(TID, PLAYER, sender())).toMatchObject({ kind: "confirmed" });
    expect((await reader.view(TID, PLAYER)).player!.credit).toBe(hub.t.bond);
    expect(await flow.withdraw(sender())).toMatchObject({ kind: "confirmed" });
    await expect(flow.withdraw(sender())).rejects.toMatchObject({ code: "reverted", revert: "NothingToWithdraw" });
  });
  it("no leaderboard is read before the close; counts only", async () => {
    const p = await prepare();
    await send(p);
    hub.now = hub.t.end;
    const v = await reader.view(TID, PLAYER);
    expect(v.leaderboard).toBeNull();
    expect([v.entrants, v.commits]).toEqual([1, 1]);
    hub.now = hub.t.end + 1n;
    await flow.sendReveal(p.scope, sender());
    expect((await reader.view(TID, PLAYER)).leaderboard).toHaveLength(1);
  });
});

// ------------------------------------------------------------------ wallet trouble

describe("sending", () => {
  it("rejected: reported, nothing on chain, run still stored", async () => {
    const p = await prepare();
    provider.behaviour = "reject";
    expect(await send(p)).toMatchObject({ kind: "walletError", code: "rejected" });
    expect(hub.commitment(PLAYER).hash).toBe(ZERO_HASH);
    expect(vault.find(p.scope, p.hash)).toEqual(p.reveal);
  });
  it("the wallet never answers but the commit landed: confirmed from chain", async () => {
    const p = await prepare();
    provider.behaviour = "landsButHangs";
    expect(await send(p)).toEqual({ kind: "confirmed", tx: undefined });
  });
  it("the wallet never answers and nothing landed: unknown, never 'failed'", async () => {
    const p = await prepare();
    provider.behaviour = "hang";
    expect(await send(p)).toEqual({ kind: "unknown", tx: undefined });
  });
  it("pending past the timeout: unknown with the hash, and it can still land later", async () => {
    const p = await prepare();
    provider.behaviour = "pendingForever";
    const r = await send(p);
    expect(r.kind).toBe("unknown");
    expect((r as { tx?: string }).tx).toMatch(/^0x/);
    provider.behaviour = "ok";
    expect(await send(p)).toMatchObject({ kind: "confirmed" });
  });
  it("reverted transaction", async () => {
    const p = await prepare();
    provider.behaviour = "reverts";
    expect(await send(p)).toMatchObject({ kind: "reverted" });
  });
  it("cancelled in the wallet (nonce spent by another transaction): dropped", async () => {
    const p = await prepare();
    provider.behaviour = "pendingForever";
    hub.nonce = 1n;
    expect(await send(p)).toMatchObject({ kind: "dropped" });
  });
  it("speed-up: the first hash is dead but the commit landed: confirmed", async () => {
    const p = await prepare();
    provider.behaviour = "pendingForever";
    hub.nonce = 1n;
    const polls = hub.bodies.length;
    hub.intercept = () => {
      if (hub.bodies.length > polls + 6 && hub.commitment(PLAYER).hash === ZERO_HASH)
        hub.commits.set(PLAYER, { hash: p.hash, bond: hub.t.bond, seq: 1, revealed: false });
      return null;
    };
    expect(await send(p)).toMatchObject({ kind: "confirmed" });
  });
  it("another commit from the same wallet lands instead: overwritten, with the on-chain hash", async () => {
    const p = await prepare();
    provider.behaviour = "pendingForever";
    const other = `0x${"cd".repeat(32)}` as const;
    let n = 0;
    hub.intercept = (m) => {
      if (m === "eth_getTransactionReceipt" && ++n === 2) hub.commits.set(PLAYER, { hash: other, bond: hub.t.bond, seq: 4, revealed: false });
      return null;
    };
    expect(await send(p)).toMatchObject({ kind: "overwritten", hash: other });
    expect(flow.findRun(p.scope, other)).toBeNull();
  });
  it("a lagging node that shows an older commit is not mistaken for an overwrite", async () => {
    await send(await prepare(log(1)));
    const old = hub.commitment(PLAYER);
    await send(await prepare(log(2)));
    const p = await prepare(log(3));
    provider.behaviour = "pendingForever";
    const cur = hub.commitment(PLAYER);
    let n = 0;
    hub.intercept = (m) => {
      if (m === "eth_getTransactionReceipt") hub.commits.set(PLAYER, ++n % 2 ? old : cur);
      return null;
    };
    expect((await send(p)).kind).toBe("unknown");
  });
  it("wrong account, not entered, not opened", async () => {
    const p = await prepare();
    await expect(flow.sendCommit(p, sender(HUB), { backupConfirmed: true })).rejects.toMatchObject({ code: "wrongAccount" });
    hub.entered.clear();
    await expect(send(p)).rejects.toMatchObject({ code: "notEntered" });
    hub.entered.add(PLAYER.toLowerCase());
    hub.t.seeded = false;
    await expect(send(p)).rejects.toMatchObject({ code: "notOpen" });
  });
  it("enter and open go through the same path", async () => {
    hub.entered.clear();
    hub.t.seeded = false;
    expect(await flow.enter(TID, sender())).toMatchObject({ kind: "confirmed" });
    expect(await flow.open(TID, sender())).toMatchObject({ kind: "confirmed" });
    await expect(flow.enter(TID, sender())).rejects.toMatchObject({ code: "reverted", revert: "AlreadyEntered" });
  });
});

// ------------------------------------------------------------------ what may be committed

describe("prepareCommit", () => {
  const view = () => reader.view(TID, PLAYER);
  it("refuses a run on another seed, an unfinished run, a zero score and an unopened tournament", async () => {
    const v = await view();
    const base = { t: v.t, player: PLAYER, seed: hub.seed, circuit, storage: durable };
    expect(() => flow.prepareCommit({ ...base, attempt: { seed: 1, log: log() } })).toThrow(expect.objectContaining({ code: "wrongSeed" }));
    expect(() => flow.prepareCommit({ ...base, attempt: { seed: hub.seed, log: [0, 0] } })).toThrow(expect.objectContaining({ code: "badRun" }));
    const zero = Array<number>(120).fill(0);
    expect(buildRun(circuit, 120, hub.seed, zero).score).toBe(0);
    expect(() => flow.prepareCommit({ ...base, attempt: { seed: hub.seed, log: zero } })).toThrow(expect.objectContaining({ code: "scoreZero" }));
    expect(() => flow.prepareCommit({ ...base, t: { ...v.t, seeded: false }, attempt: { seed: hub.seed, log: log() } })).toThrow(expect.objectContaining({ code: "notOpen" }));
    expect(vault.list(flow.scope(TID, PLAYER))).toHaveLength(0);
  });
  it("checks everything reveal would", async () => {
    const { reveal: r } = await prepare();
    assertRevealable(r, 120);
    for (const bad of [
      { ...r, nTicks: 0 }, { ...r, nTicks: 121 }, { ...r, inputsPacked: `${r.inputsPacked}00` as const },
      { ...r, checkpoints: r.checkpoints.slice(1) }, { ...r, score: 65536 },
      { ...r, nTicks: 1, inputsPacked: "0xf0" as const, checkpoints: r.checkpoints.slice(0, 1) },
    ])
      expect(() => assertRevealable(bad, 120)).toThrow();
    assertRevealable({ ...r, nTicks: 1, inputsPacked: "0x0f", checkpoints: r.checkpoints.slice(0, 1) }, 120);
  });
  it("blocked storage never reaches the vault or the wallet; unproven storage needs the backup first", async () => {
    await expect(prepare(log(), { level: "blocked", reason: "private" })).rejects.toMatchObject({ code: "storageBlocked" });
    const p = await prepare(log(), unproven);
    expect(p.backupFirst).toBe(true);
    await expect(send(p, false)).rejects.toMatchObject({ code: "backupNeeded" });
    expect(provider.log).not.toContain("eth_sendTransaction");
    expect(await send(p, true)).toMatchObject({ kind: "confirmed" });
  });
});

// ------------------------------------------------------------------ vault failures

describe("vault failures stop the commit", () => {
  const broken: [string, KV][] = [
    ["quota", { getItem: () => null, setItem: () => { throw new Error("quota"); } }],
    ["silent drop", { getItem: () => null, setItem: () => {} }],
    ["unreadable data", { getItem: () => "{broken", setItem: () => {} }],
    ["blocked read", { getItem: () => { throw new Error("SecurityError"); }, setItem: () => {} }],
  ];
  it.each(broken)("%s", async (_n, store) => {
    setVault(store);
    await expect(prepare()).rejects.toMatchObject({ code: "vault" });
    expect(provider.log).not.toContain("eth_sendTransaction");
  });
  it("storage cleared between preparing and sending", async () => {
    const p = await prepare();
    kv.clear();
    await expect(send(p)).rejects.toMatchObject({ code: "vault" });
    expect(provider.log).not.toContain("eth_sendTransaction");
  });
  it("lost run: nothing to reveal until a backup is imported", async () => {
    const p = await prepare();
    await send(p);
    kv.clear();
    hub.now = hub.t.end + 1n;
    await expect(flow.sendReveal(p.scope, sender())).rejects.toMatchObject({ code: "runNotHere" });
    expect(importBackup(vault, p.scope, p.backup)).toEqual({ ok: true, count: 1 });
    expect(await flow.sendReveal(p.scope, sender())).toMatchObject({ kind: "confirmed" });
  });
});

describe("backup import errors", () => {
  it("tells apart the reasons", async () => {
    const p = await prepare();
    const f = JSON.parse(makeBackup(vault, p.scope));
    const imp = (x: unknown) => importBackup(new ClaimVault(memKV()), p.scope, typeof x === "string" ? x : JSON.stringify(x));
    expect(imp(f)).toEqual({ ok: true, count: 1 });
    expect(imp(f.claims)).toEqual({ ok: true, count: 1 }); // the bare list
    expect(imp("hello")).toEqual({ ok: false, error: "notABackup" });
    expect(imp([])).toEqual({ ok: false, error: "notABackup" });
    expect(imp({ a: 1 })).toEqual({ ok: false, error: "notABackup" });
    expect(imp({ ...f, tid: "8" })).toEqual({ ok: false, error: "otherTournament" });
    expect(imp({ ...f, chainId: 1 })).toEqual({ ok: false, error: "otherTournament" });
    expect(imp({ ...f, player: HUB })).toEqual({ ok: false, error: "otherWallet" });
    expect(imp([null])).toEqual({ ok: false, error: "damaged" });
    const bad = structuredClone(f);
    bad.claims[0].reveal.score += 1;
    expect(imp(bad)).toEqual({ ok: false, error: "damaged" });
    const broken = new ClaimVault({ getItem: () => null, setItem: () => {} });
    expect(importBackup(broken, p.scope, p.backup)).toEqual({ ok: false, error: "storage" });
  });
});

// ------------------------------------------------------------------ leaks

describe("leak guard", () => {
  it("blocks the run, the salt and the share form at the RPC and at the wallet, until end is seen on chain", async () => {
    const p = await prepare();
    const n = hub.bodies.length;
    const rpc = reader.rpc;
    for (const s of [p.reveal.salt, p.reveal.inputsPacked, p.reveal.inputsPacked.toUpperCase(), replayToFragment({ seed: hub.seed, log: log() })])
      await expect(rpc.request("eth_call", [{ to: HUB, data: `0x1234${s}` }])).rejects.toBeInstanceOf(LeakError);
    await expect(wallet.send({ from: PLAYER, to: HUB, data: p.reveal.salt })).rejects.toBeInstanceOf(LeakError);
    expect(hub.bodies.length).toBe(n);
    flow.syncGuard(p.scope, hub.t.end, hub.t.end, hub.seed);
    expect(guard.protects(scopeKey(p.scope))).toBe(true);
    flow.syncGuard(p.scope, hub.t.end, hub.t.end + 1n, hub.seed);
    expect(guard.protects(scopeKey(p.scope))).toBe(false);
  });
  it("after a reload, stored runs are protected again", async () => {
    const p = await prepare();
    guard = new LeakGuard();
    setVault(kv);
    flow.syncGuard(p.scope, hub.t.end, hub.now, hub.seed);
    expect(() => guard.check(`x${p.reveal.salt}`)).toThrow(LeakError);
  });
  it("sendReveal before end fails before any request contains the run, even if the model node would answer", async () => {
    const p = await prepare();
    await send(p);
    for (const at of [1500n, hub.t.end]) {
      hub.now = at;
      await expect(flow.sendReveal(p.scope, sender())).rejects.toMatchObject({ code: "tooEarly" });
    }
    assertNoLeakBeforeEnd([p.reveal]);
  });
  it("the Rpc client cannot send transactions", async () => {
    await expect(reader.rpc.request("eth_sendRawTransaction", ["0x"])).rejects.toThrow(/not a read method/);
  });
});

describe("share policy", () => {
  const end = 2000n;
  it("tournament runs: only after end was read from the chain", () => {
    const b = new SeedBook(memKV());
    expect(canShare({ kind: "tournament", end }, null, b)).toBe(false);
    expect(canShare({ kind: "tournament", end }, 2000n, b)).toBe(false);
    expect(canShare({ kind: "tournament", end }, 2001n, b)).toBe(true);
  });
  it("practice runs are shareable, except on a live tournament's seed", () => {
    const store = memKV();
    const b = new SeedBook(store);
    expect(canShare({ kind: "practice", cabinet: "carry", seed: 5 }, null, b)).toBe(true);
    b.remember("carry", 5, "196:0xhub:7", end);
    expect(canShare({ kind: "practice", cabinet: "carry", seed: 5 }, 1500n, b)).toBe(false);
    expect(canShare({ kind: "practice", cabinet: "carry", seed: 6 }, 1500n, b)).toBe(true);
    expect(canShare({ kind: "practice", cabinet: "bit-rain", seed: 5 }, 1500n, b)).toBe(true);
    const reloaded = new SeedBook(store);
    expect(reloaded.isLive("carry", 5)).toBe(true);
    reloaded.observe(2000n);
    expect(reloaded.isLive("carry", 5)).toBe(true);
    reloaded.observe(2001n);
    expect(reloaded.isLive("carry", 5)).toBe(false);
    b.remember("carry", 5, "196:0xhub:7", end); // same tournament again: stays closed
    expect(new SeedBook(store).isLive("carry", 5)).toBe(false);
  });
  it("works in memory when storage is blocked", () => {
    const b = new SeedBook({ getItem: () => { throw new Error("no"); }, setItem: () => { throw new Error("no"); } });
    b.remember("carry", 5, "k", end);
    expect(b.isLive("carry", 5)).toBe(true);
  });
});

describe("reminder", () => {
  it("has the reveal window, folded lines, no run data", async () => {
    const p = await prepare();
    const ics = revealReminderIcs({
      uid: "t7", start: 1764000000n, deadline: 1764021600n, title: "COIN-OP, reveal; now", now: 0,
      description: "打开页面并揭示你的成绩，否则本场成绩作废。打开页面并揭示你的成绩，否则本场成绩作废。", url: "https://a.b/#/tournament/7",
    });
    expect(ics).toContain("DTSTART:20251124T160001Z\r\n");
    expect(ics).toContain("DTEND:20251124T220000Z\r\n");
    expect(ics).toContain("SUMMARY:COIN-OP\\, reveal\\; now");
    for (const l of ics.split("\r\n")) expect(new TextEncoder().encode(l).length).toBeLessThanOrEqual(75);
    for (const s of secrets(p.reveal)) expect(ics).not.toContain(s);
  });
});

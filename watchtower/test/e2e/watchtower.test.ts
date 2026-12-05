/**
 * End to end on an anvil fork of X Layer: real TapeOut contracts, real chips #3 and #4, the watchtower as a separate
 * process. `pnpm test:e2e`. Results that docs quote are written to .cache/e2e-report.json by this run.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Address, Hex } from "viem";
import type { RevealArgs, Run } from "@coin-op/engine/claim";
import { hubAbi } from "../../src/abi";
import { Chain } from "../../src/chain";
import { judgeSim } from "../../src/judge";
import { Log } from "../../src/log";
import { RpcPool } from "../../src/rpc";
import { Store, type Receipt } from "../../src/store";
import { Tower } from "../../src/tower";
import { chips, CHIPS, forge, honestRun, type Chip, type Forgery } from "../helpers/claims";
import {
  ANVIL, chainTime, cli, client, commit, createTournament, DEV_ADDR, DEV_KEY, deploy, enter, hubWriteAbi, proxy, reveal, rpc, seedOf, startAnvil, stopAnvil,
  tmp, tx, until, usdt, warpTo, who, WT, type Proxy, type World,
} from "./harness";

const FORGERIES: Forgery[] = ["BadCheckpoint", "EarlyOver", "NotOver", "WrongScore"];
const POOL = 100_000_000n;
type Entry = { name: string; player: Address; run: Run; kind: Forgery | "honest"; args?: RevealArgs; id?: bigint };
type Cup = { tid: bigint; seed: number; entries: Entry[]; sponsor: Address };

let w: World;
let a: Proxy;
let b: Proxy;
const cups = {} as Record<Chip, Cup>;
const report: Record<string, unknown> = {};
const ok = () => (a.mode = b.mode = "ok");
const RPCS = () => `${a.url},${b.url}`;
// --withdraw-min 0: these tests count transactions exactly; the automatic bond withdrawal has its own unit test.
const base = (data: string, ...more: string[]) => ["--hub", w.hub, "--rpc", RPCS(), "--data", data, "--rps", "40", "--withdraw-min", "0", ...more];
const once = (data: string, tid: bigint, ...more: string[]) => ["run", "--once", "--tids", String(tid), ...base(data, ...more)];
const receipt = (data: string, id: bigint): Receipt => JSON.parse(readFileSync(join(data, `196-${w.hub.toLowerCase()}`, "receipts", `claim-${id}.json`), "utf8"));
const inflight = (data: string) => join(data, `196-${w.hub.toLowerCase()}`, "inflight.json");
const status = async (id: bigint) => (await client.readContract({ address: w.hub, abi: hubAbi, functionName: "getClaim", args: [id] })).status;
const nonce = () => client.getTransactionCount({ address: DEV_ADDR });
const deadline = async (tid: bigint) => Number(await client.readContract({ address: w.hub, abi: hubAbi, functionName: "challengeDeadline", args: [tid] }));
const tournament = (tid: bigint) => client.readContract({ address: w.hub, abi: hubAbi, functionName: "tournament", args: [tid] });
const SEND = { WATCHTOWER_PK: DEV_KEY };

async function play(chip: Chip, kinds: (Forgery | "honest")[], label: string): Promise<Cup> {
  const sponsor = who(`sponsor ${label}`);
  const tid = await createTournament(w, chip, POOL, sponsor);
  const names = kinds.map((k, i) => `${label} ${k} ${i}`);
  for (const n of names) await enter(w, tid, who(n));
  const seed = await seedOf(w, tid, who(names[0]!));
  const c = chips[chip].circuit;
  const entries: Entry[] = kinds.map((kind, i) => {
    const run = honestRun(c, 270, seed, { dies: true, from: i + 1 });
    return { name: names[i]!, player: who(names[i]!), kind, run: kind === "honest" ? run : forge(c, seed, run, kind) };
  });
  for (const e of entries) e.args = await commit(w, tid, e.player, e.run);
  return { tid, seed, entries, sponsor };
}
async function revealAll(c: Cup) {
  const end = Number((await tournament(c.tid)).end);
  if ((await chainTime()) <= end) await warpTo(end + 1);
  for (const e of c.entries) e.id = await reveal(w, c.tid, e.player, e.args!);
}

beforeAll(async () => {
  const { forkBlock } = await startAnvil();
  report.forkBlock = forkBlock;
  w = await deploy();
  await rpc("anvil_setBalance", [DEV_ADDR, "0xde0b6b3a7640000"]);
  a = await proxy();
  b = await proxy();
  for (const chip of CHIPS) cups[chip] = await play(chip, ["honest", "honest", ...FORGERIES], chip);
  // one player commits and never reveals
  const ghost = who("ghost");
  await enter(w, cups.carry.tid, ghost);
  await commit(w, cups.carry.tid, ghost, cups.carry.entries[0]!.run);
  for (const chip of CHIPS) await revealAll(cups[chip]);
  await rpc("evm_setIntervalMining", [1]); // X Layer: about 1 s blocks
});

afterAll(async () => {
  a?.close();
  b?.close();
  await stopAnvil();
  mkdirSync(join(WT, ".cache"), { recursive: true });
  writeFileSync(join(WT, ".cache/e2e-report.json"), JSON.stringify(report, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2));
});

const honest = (c: Cup) => c.entries.filter((e) => e.kind === "honest");
const fakes = (c: Cup) => c.entries.filter((e) => e.kind !== "honest");

describe("read-only", () => {
  it("the hub's own hashRun and leaderboard see what the test made", async () => {
    for (const chip of CHIPS) {
      const e = cups[chip].entries[0]!;
      await client.readContract({ address: w.hub, abi: hubWriteAbi, functionName: "hashRun", args: [cups[chip].tid, e.player, e.args!] });
      const lead = await client.readContract({ address: w.hub, abi: hubAbi, functionName: "leaderboard", args: [cups[chip].tid] });
      expect(fakes(cups[chip]).map((f) => f.id)).toContain(lead[0]); // a fake leads until it is challenged
    }
  });

  it.each(CHIPS)("%s: dry-run verifies the honest, proves the fakes, sends nothing", async (chip) => {
    const data = tmp();
    const n0 = await nonce();
    const p = cli(once(data, cups[chip].tid));
    expect(await p.exit).toBe(0);
    for (const e of honest(cups[chip])) expect(receipt(data, e.id!)).toMatchObject({ status: "verified", verdict: "Holds", score: e.run.score });
    for (const e of fakes(cups[chip])) {
      expect(receipt(data, e.id!)).toMatchObject({ status: "fraud", verdict: e.kind, sim: { verdict: e.kind }, chain: { verdict: e.kind } });
      expect(await status(e.id!)).toBe(1);
    }
    expect(await nonce()).toBe(n0);
    expect(p.out()).toMatch(/DRY RUN: not sent/);
    const h = honest(cups[chip]).map((e) => receipt(data, e.id!));
    report[`${chip}Verify`] = h.map((r) => ({ nTicks: r.nTicks, score: r.score, chunks: r.chunks, simMs: r.sim!.ms, chainMs: r.chain!.ms, gasPerChunk: r.gas!.perChunk, gasTotal: r.gas!.total }));
    for (const r of h) for (const g of r.gas!.perChunk) expect(BigInt(g)).toBeLessThan(50_000_000n);
  });

  it("never asks for more than 50M gas in one call", () => {
    const gas = [...a.log, ...b.log].filter((x) => x.method === "eth_call" && x.gas).map((x) => Number(x.gas));
    expect(gas.length).toBeGreaterThan(20);
    expect(Math.max(...gas)).toBeLessThanOrEqual(50_000_000);
    expect([...a.log, ...b.log].some((x) => x.method === "eth_getLogs")).toBe(true);
  });

  it.each(CHIPS)("%s: `coinop verify` without keys: 0 for honest, 1 for each fake", async (chip) => {
    for (const e of [honest(cups[chip])[0]!, ...fakes(cups[chip])]) {
      const p = cli(["verify", String(e.id), "--hub", w.hub, "--rpc", RPCS(), "--rps", "40"]);
      expect(await p.exit).toBe(e.kind === "honest" ? 0 : 1);
      expect(p.out()).toContain(e.kind === "honest" ? "VERIFIED" : `${e.kind} in chunk`);
    }
    const j = cli(["verify", String(honest(cups[chip])[0]!.id), "--json", "--hub", w.hub, "--rpc", RPCS(), "--rps", "40"]);
    await j.exit;
    expect(JSON.parse(j.out())).toMatchObject({ status: "verified", verdict: "Holds" });
  });
});

describe("RPC failures", () => {
  const bad = (mode: Proxy["mode"], both: boolean) => {
    a.mode = mode;
    b.mode = both ? mode : "ok";
  };
  const first = () => honest(cups.carry)[0]!;

  it.each(["500", "429", "no-logs", "bad-logs"] as const)("one endpoint with %s: failover, still verified", async (mode) => {
    bad(mode, false);
    const data = tmp();
    const p = cli(once(data, cups.carry.tid, "--no-keeper"));
    expect(await p.exit).toBe(0);
    expect(receipt(data, first().id!).status).toBe("verified");
    ok();
  });

  it.each(["500", "429"] as const)("all endpoints with %s: loud, nothing verified, then it recovers without a restart", async (mode) => {
    bad(mode, true);
    const data = tmp();
    const p = cli(["run", "--interval", "1", "--tids", String(cups.carry.tid), ...base(data)]);
    await until("alert", () => /CRITICAL.*cannot read the chain/.test(p.out()), 60_000);
    expect(existsSync(join(data, `196-${w.hub.toLowerCase()}`, "receipts", `claim-${first().id}.json`))).toBe(false);
    ok();
    await until("recovery", () => p.out().includes(`claim ${first().id} verified`), 120_000);
    await p.kill();
  });

  it.each(["no-logs", "bad-logs"] as const)("all endpoints with %s: NOT verified, alert", async (mode) => {
    bad(mode, true);
    const data = tmp();
    const p = cli(once(data, cups.carry.tid, "--no-keeper"));
    expect(await p.exit).toBe(2);
    for (const e of cups.carry.entries) expect(p.out()).toContain(`claim ${e.id} is NOT verified`);
    expect(p.out()).not.toMatch(/claim \d+ verified/);
    ok();
  });

  it("an endpoint that lies about runChunk: simulator and chain disagree, NOT verified, and no fake is missed", async () => {
    bad("lying-runchunk", false);
    const data = tmp();
    const p = cli(once(data, cups.carry.tid, "--no-keeper"));
    await p.exit;
    for (const e of honest(cups.carry)) expect(receipt(data, e.id!).status).toBe("disagree");
    expect(p.out()).toMatch(/SIMULATOR AND CHAIN DISAGREE/);
    expect(receipt(data, fakes(cups.carry).find((e) => e.kind === "WrongScore")!.id!).status).toBe("fraud"); // the honest endpoint agrees
    ok();
  });
});

describe("key handling", () => {
  it("--send without a key, and with a bad key, refuses and never echoes it", async () => {
    const none = cli(once(tmp(), cups.carry.tid, "--send"));
    expect(await none.exit).toBe(2);
    expect(none.out()).toContain("needs WATCHTOWER_PK");
    const badKey = "zz" + "12".repeat(31);
    const p = cli(once(tmp(), cups.carry.tid, "--send"), { WATCHTOWER_PK: badKey });
    expect(await p.exit).toBe(2);
    expect(p.out()).not.toContain("1212121212");
  });

  it("a wallet without gas money: critical alert, claim stays fraud, no crash", async () => {
    const poor = ("0x" + "00".repeat(31) + "77") as Hex;
    const data = tmp();
    const p = cli(once(data, cups.carry.tid, "--send", "--no-keeper"), { WATCHTOWER_PK: poor });
    expect(await p.exit).toBe(2);
    expect(p.out()).toMatch(/CRITICAL.*(cannot pay for gas|less than)/);
    expect(p.out()).not.toContain("0000000077");
    expect(receipt(data, fakes(cups.carry)[0]!.id!).status).toBe("fraud");
  });
});

describe("challenges, with kills and restarts", () => {
  const data = { carry: "", bitrain: "" };

  it("carry: killed while its transaction sits in the mempool; the restart follows it and voids every fake", async () => {
    data.carry = tmp();
    const cup = cups.carry;
    const n0 = await nonce();
    // Nothing is mined, so the first challenge stays in flight when the process dies.
    await rpc("evm_setIntervalMining", [0]);
    const p1 = cli(["run", "--send", "--interval", "1", "--tids", String(cup.tid), ...base(data.carry, "--attempt-ms", "4000")], SEND);
    await until("in-flight file", () => existsSync(inflight(data.carry)) && JSON.parse(readFileSync(inflight(data.carry), "utf8")).attempts.length >= 1);
    await until("mempool", async () => Number((await rpc("txpool_status")).pending) >= 1);
    await p1.kill();
    const left = JSON.parse(readFileSync(inflight(data.carry), "utf8"));
    expect(left.label).toMatch(/^challenge claim/);
    expect(await nonce()).toBe(n0);
    // Restart, still without blocks: it must fee-bump the same nonce, not open a second one. Then blocks resume.
    const p2 = cli(["run", "--send", "--interval", "1", "--tids", String(cup.tid), ...base(data.carry, "--attempt-ms", "4000")], SEND);
    await until("fee bump", () => existsSync(inflight(data.carry)) && JSON.parse(readFileSync(inflight(data.carry), "utf8")).attempts.length >= 2, 60_000);
    expect(JSON.parse(readFileSync(inflight(data.carry), "utf8")).nonce).toBe(left.nonce);
    await rpc("evm_setIntervalMining", [1]);
    for (const e of fakes(cup)) await until(`claim ${e.id} voided`, async () => (await status(e.id!)) === 2);
    await until("receipts", () => fakes(cup).every((e) => receipt(data.carry, e.id!).status === "voided") && honest(cup).every((e) => receipt(data.carry, e.id!).status === "verified"));
    await p2.kill();
    expect((await nonce()) - n0).toBe(4); // one mined transaction per fake, none wasted
    expect(p1.out() + p2.out()).not.toContain(DEV_KEY.slice(2, 20));
    const rs = fakes(cup).map((e) => receipt(data.carry, e.id!));
    expect(rs.every((r) => r.challenge?.by === "this watchtower")).toBe(true);
    report.carryChallenges = rs.map((r) => ({ verdict: r.challenge!.verdict, chunk: r.badChunk, gasUsed: r.challenge!.gasUsed }));
  });

  it("bitrain: one fake voided by someone else, killed after its own first one, restarted: all voided, none twice", async () => {
    data.bitrain = tmp();
    const cup = cups.bitrain;
    const [other, ...rest] = fakes(cup);
    const p0 = cli(["challenge", String(other!.id), "--send", "--hub", w.hub, "--rpc", RPCS(), "--data", tmp(), "--rps", "40"], SEND);
    expect(await p0.exit).toBe(0);
    expect(await status(other!.id!)).toBe(2);
    const n0 = await nonce();
    const args = ["run", "--send", "--interval", "1", "--tids", String(cup.tid), ...base(data.bitrain)];
    const t0 = Date.now();
    const p1 = cli(args, SEND);
    await until("first void", () => /claim \d+ VOIDED/.test(p1.out()));
    await p1.kill();
    expect((await Promise.all(rest.map((e) => status(e.id!)))).filter((s) => s === 2).length).toBeLessThan(3);
    const p2 = cli(args, SEND);
    await until("all voided", async () => (await Promise.all(rest.map((e) => status(e.id!)))).every((s) => s === 2));
    await until("receipts", () => cup.entries.every((e) => ["voided", "verified"].includes(receiptOr(data.bitrain, e.id!))));
    report.bitrainAllVoidedMs = Date.now() - t0;
    await p2.kill();
    expect((await nonce()) - n0).toBe(3);
    expect(receipt(data.bitrain, other!.id!)).toMatchObject({ status: "voided", challenge: { by: "not this watchtower" } });
    report.bitrainChallenges = rest.map((e) => receipt(data.bitrain, e.id!)).map((r) => ({ verdict: r.challenge!.verdict, chunk: r.badChunk, gasUsed: r.challenge!.gasUsed }));
  });

  it("the verdict on chain is the one forged, for every fake", async () => {
    for (const chip of CHIPS) for (const e of fakes(cups[chip])) {
      const r = receipt(data[chip], e.id!);
      if (r.challenge?.by === "this watchtower") expect(r.challenge.verdict).toBe(e.kind);
      expect(await status(e.id!)).toBe(2);
    }
    for (const chip of CHIPS) for (const e of honest(cups[chip])) expect(await status(e.id!)).toBe(1);
  });

  it("two processes on one data directory: the second refuses to start", async () => {
    const d = tmp();
    const p1 = cli(["run", "--interval", "1", "--tids", "999", ...base(d)]);
    await until("lock", () => existsSync(join(d, `196-${w.hub.toLowerCase()}`, "lock")));
    const p2 = cli(["run", "--once", "--tids", "999", ...base(d)]);
    expect(await p2.exit).toBe(2);
    expect(p2.out()).toContain("another watchtower");
    await p1.kill();
  });
});

const receiptOr = (d: string, id: bigint) => {
  try {
    return receipt(d, id).status;
  } catch {
    return "none";
  }
};

describe("keeper", () => {
  it("does not finalize before the deadline", async () => {
    await rpc("anvil_setBalance", [w.engine, "0xb1a2bc2ec50000"]); // 0.05 OKB fee float, fork only
    const p = cli(once(tmp(), cups.carry.tid, "--send"), SEND);
    expect(await p.exit).toBe(0);
    expect((await tournament(cups.carry.tid)).finalized).toBe(false);
  });

  it("refuses to finalize while a Pending claim cannot be verified", async () => {
    await warpTo((await deadline(cups.carry.tid)) + 1);
    a.mode = b.mode = "no-logs";
    const n0 = await nonce();
    const p = cli(once(tmp(), cups.carry.tid, "--send"), SEND);
    expect(await p.exit).toBe(2);
    expect(p.out()).toMatch(/NOT finalizing tournament/);
    expect(await nonce()).toBe(n0);
    ok();
  });

  it("carry: finalizes, and the honest players are paid from the container, the fakes nothing", async () => {
    const cup = cups.carry;
    const p = cli(once(tmp(), cup.tid, "--send"), SEND);
    expect(await p.exit).toBe(0);
    const t = await tournament(cup.tid);
    expect([t.finalized, t.paidOut]).toEqual([true, POOL]);
    await expectPaid(cup);
    expect(await usdt(w.box.carry)).toBe(0n);
    const n0 = await nonce();
    const again = cli(once(tmp(), cup.tid, "--send"), SEND);
    expect(await again.exit).toBe(0);
    expect(await nonce()).toBe(n0);
  });

  it("bitrain: the engine float is empty, so payout is deferred; alert; settled once it is funded", async () => {
    const cup = cups.bitrain;
    await warpTo(Math.max((await deadline(cup.tid)) + 1, (await chainTime()) + 1));
    await rpc("anvil_setBalance", [w.engine, "0x0"]);
    const d = tmp();
    const p = cli(["run", "--send", "--interval", "1", "--tids", String(cup.tid), ...base(d)], SEND);
    await until("deferred", () => /cannot be paid now/.test(p.out()));
    expect((await tournament(cup.tid)).finalized).toBe(true);
    expect((await tournament(cup.tid)).paidOut).toBe(0n);
    const n0 = await nonce();
    await new Promise((r) => setTimeout(r, 4000));
    expect(await nonce()).toBe(n0); // no gas wasted on payouts that cannot work
    await rpc("anvil_setBalance", [w.engine, "0xb1a2bc2ec50000"]);
    await until("paid", async () => (await tournament(cup.tid)).paidOut === POOL);
    await p.kill();
    await expectPaid(cup);
  });

  async function expectPaid(cup: Cup) {
    const rank = honest(cup).sort((x, y) => y.run.score - x.run.score || Number(x.id! - y.id!)); // ties: earlier commit, made in this order
    expect(await usdt(rank[0]!.player)).toBe(50_000_000n);
    expect(await usdt(rank[1]!.player)).toBe(25_000_000n);
    for (const e of fakes(cup)) expect(await usdt(e.player)).toBe(0n);
    expect(await usdt(cup.sponsor)).toBe(10_000_000n); // unfilled third prize
  }

  it("a fake nobody challenged in time: near-deadline alert, then a refusal to finalize", async () => {
    const cup = await play("carry", ["honest", "WrongScore"], "late");
    await revealAll(cup);
    const dl = await deadline(cup.tid);
    await warpTo(dl - 120);
    const near = cli(once(tmp(), cup.tid)); // dry-run: nothing is sent
    await near.exit;
    expect(near.out()).toMatch(/CRITICAL.*s remain to challenge it/);
    await warpTo(dl + 1);
    const late = cli(once(tmp(), cup.tid, "--send"), SEND);
    await late.exit;
    expect(late.out()).toMatch(/challenge window is over/);
    expect(late.out()).toMatch(/NOT finalizing/);
    expect((await tournament(cup.tid)).finalized).toBe(false);
  });
});

describe("a deliberately broken watchtower", () => {
  it("with a judge that accepts everything, the fork checks above would fail: the fakes are not voided", async () => {
    const cup = await play("carry", ["honest", "WrongScore"], "broken");
    await revealAll(cup);
    const log = new Log({ quiet: true });
    const pool = new RpcPool({ urls: [ANVIL], chainId: 196, rps: 100, log });
    const mk = (judge?: typeof judgeSim) => new Tower({ chain: new Chain(pool, w.hub), store: new Store(tmp(), 196, w.hub), log, chainId: 196, tids: [cup.tid], judge, estimateGas: false });
    const broken = mk((c, x, r) => ({ ...judgeSim(c, x, r), verdict: "Holds", badChunk: null, stateAtChunkStart: null }));
    await broken.pass();
    const fake = fakes(cup)[0]!.id!;
    expect(broken.works.get(fake)!.receipt.status).not.toBe("fraud"); // it misses the fraud...
    expect(broken.works.get(fake)!.receipt.status).toBe("error"); // ...but the second check stops it from being "verified"
    expect((await broken.blockers(cup.tid)).some((s) => s.startsWith(`${fake} `))).toBe(true);
    const right = mk();
    await right.pass();
    expect(right.works.get(fake)!.receipt.status).toBe("fraud");
  });
});

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Run } from "@coin-op/engine/claim";
import { Log } from "../../src/log";
import { judgeSim } from "../../src/judge";
import { page, startServer } from "../../src/server";
import { Store } from "../../src/store";
import { Tower, type TowerOptions } from "../../src/tower";
import type { Judge } from "../../src/verify";
import { chips, CHIPS, forge, honestRun, type Forgery } from "../helpers/claims";
import { FakeChain, HUB } from "../helpers/fake";

const SEED = 1234;
let dir: string;
let log: Log;
let good: Record<string, Run>;
good = Object.fromEntries(CHIPS.map((c) => [c, honestRun(chips[c].circuit, 270, SEED, { dies: true })]));

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "wt-"));
  log = new Log({ quiet: true, repeatMs: 0 });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

const tower = (chain: FakeChain, o: Partial<TowerOptions> = {}, send = true) =>
  new Tower({ chain, store: new Store(dir, 196, HUB), log, chainId: 196, sender: send ? (chain.sender() as never) : undefined, ...o });
const statusOf = (t: Tower, id: bigint) => t.works.get(id)?.receipt.status;
const alerts = () => log.recent.map((a) => a.msg).join("\n");
const past = (c: FakeChain) => (c.time = c.t.end + BigInt(c.t.revealWindow) + 1801n);

describe.each(CHIPS)("%s", (chip) => {
  const { circuit } = chips[chip];

  it("verifies an honest claim with every chunk, sends nothing, and reuses the result after a restart", async () => {
    const c = new FakeChain(chip);
    const id = c.add(good[chip]!, SEED);
    const t = tower(c);
    expect(await t.pass()).toBe(true);
    const r = t.works.get(id)!.receipt;
    expect(r).toMatchObject({ status: "verified", verdict: "Holds", score: good[chip]!.score });
    expect(r.chain!.chunksRun).toBe(good[chip]!.checkpoints.length);
    expect(r.gas!.perChunk).toHaveLength(good[chip]!.checkpoints.length);
    expect(c.sent).toEqual([]);
    const runs = c.runs;
    const t2 = tower(c);
    await t2.pass();
    expect(statusOf(t2, id)).toBe("verified");
    expect(c.runs).toBe(runs);
  });

  it.each(["BadCheckpoint", "EarlyOver", "NotOver", "WrongScore"] as Forgery[])("challenges a %s forgery once", async (kind) => {
    const c = new FakeChain(chip);
    const bad = c.add(forge(circuit, SEED, good[chip]!, kind), SEED);
    const ok = c.add(good[chip]!, SEED);
    const t = tower(c);
    await t.pass();
    expect(c.sent).toEqual([`challenge claim ${bad}`]);
    expect(t.works.get(bad)!.receipt).toMatchObject({ status: "voided", verdict: kind });
    expect(statusOf(t, ok)).toBe("verified");
    await t.pass();
    expect(c.sent).toHaveLength(1);
  });

  it("dry-run: proves the fraud, sends nothing, keeps alerting", async () => {
    const c = new FakeChain(chip);
    const id = c.add(forge(circuit, SEED, good[chip]!, "WrongScore"), SEED);
    const t = tower(c, {}, false);
    await t.pass();
    await t.pass();
    expect(c.sent).toEqual([]);
    expect(statusOf(t, id)).toBe("fraud");
    expect(alerts()).toMatch(/FRAUD.*DRY RUN/);
    expect(c.claims[0]!.claim.status).toBe(1);
  });
});

describe("never verified on doubt", () => {
  it("the simulator says Holds, the chain does not: alert, not verified, not challenged, not finalized", async () => {
    const c = new FakeChain("carry");
    const id = c.add(good.carry!, SEED);
    c.outputsHook = (o) => (o[8]! ^= 1);
    const t = tower(c);
    await t.pass();
    expect(statusOf(t, id)).toBe("disagree");
    expect(alerts()).toMatch(/DISAGREE/);
    past(c);
    await t.pass();
    expect(c.sent).toEqual([]);
    expect(alerts()).toMatch(/NOT finalizing/);
  });

  it("the chain accepts a claim the simulator refutes: alert, not challenged", async () => {
    const c = new FakeChain("carry");
    const bad = forge(chips.carry.circuit, SEED, good.carry!, "WrongScore");
    const id = c.add(bad, SEED);
    c.outputsHook = (o) => ((o[8] = bad.score & 255), (o[9] = bad.score >> 8));
    const t = tower(c);
    await t.pass();
    expect(statusOf(t, id)).toBe("disagree");
    expect(c.sent).toEqual([]);
  });

  it("the replay is missing: not verified, retried, then verified once it is there", async () => {
    const c = new FakeChain("carry");
    const id = c.add(good.carry!, SEED);
    c.hideEvent.add(id);
    const t = tower(c);
    expect(await t.pass()).toBe(false);
    expect(statusOf(t, id)).toBe("error");
    expect(alerts()).toMatch(/NOT verified.*replay not found/);
    c.hideEvent.clear();
    expect(await t.pass()).toBe(true);
    expect(statusOf(t, id)).toBe("verified");
  });

  it("one unreadable claim does not stop the others", async () => {
    const c = new FakeChain("carry");
    const a = c.add(good.carry!, SEED);
    const b = c.add(forge(chips.carry.circuit, SEED, good.carry!, "WrongScore"), SEED);
    c.hideEvent.add(a);
    const t = tower(c);
    await t.pass();
    expect(statusOf(t, a)).toBe("error");
    expect(statusOf(t, b)).toBe("voided");
  });

  it("the chain cannot be read: the pass fails loudly and nothing is marked", async () => {
    const c = new FakeChain("carry");
    c.add(good.carry!, SEED);
    c.now = async () => Promise.reject(new Error("all 2 RPC(s) failed"));
    const t = tower(c);
    expect(await t.pass()).toBe(false);
    expect(t.works.size).toBe(0);
    expect(alerts()).toMatch(/cannot read the chain/);
  });

  it.each(["WrongScore", "BadCheckpoint"] as const)("a receipt on disk for another commitment, or a damaged one, is not trusted (%s)", async (kind) => {
    const c = new FakeChain("carry");
    const bad = forge(chips.carry.circuit, SEED, good.carry!, kind);
    // The forgery helper also raises the score; isolate the commitment comparison here.
    if (kind === "BadCheckpoint") bad.score = good.carry!.score;
    c.add(good.carry!, SEED);
    await tower(c).pass();
    const f = join(new Store(dir, 196, HUB).receiptsDir, "claim-1.json");
    const c2 = new FakeChain("carry");
    c2.add(bad, SEED); // same id, other claim (a reorg, or a copied data directory)
    await tower(c2).pass();
    expect(c2.sent).toEqual(["challenge claim 1"]);
    writeFileSync(f, "{ not json");
    const c3 = new FakeChain("carry");
    c3.add(good.carry!, SEED);
    const t3 = tower(c3);
    await t3.pass();
    expect(statusOf(t3, 1n)).toBe("verified");
    expect(JSON.parse(readFileSync(f, "utf8")).status).toBe("verified");
  });

  it("a claim that changes after it was verified is checked again before its deadline", async () => {
    const c = new FakeChain("carry");
    c.add(good.carry!, SEED);
    const t = tower(c);
    await t.pass();
    const bad = forge(chips.carry.circuit, SEED, good.carry!, "BadCheckpoint");
    c.claims = [];
    c.add(bad, SEED);
    c.time = c.t.end + BigInt(c.t.revealWindow) + 1200n;
    await t.pass();
    await t.pass();
    expect(c.sent).toEqual(["challenge claim 1"]);
  });
});

describe("challenging", () => {
  const fake = () => {
    const c = new FakeChain("carry");
    c.add(forge(chips.carry.circuit, SEED, good.carry!, "WrongScore"), SEED);
    return c;
  };

  it("highest score first", async () => {
    const c = new FakeChain("carry");
    for (const s of [10, 900, 50]) c.add({ ...good.carry!, score: good.carry!.score + s }, SEED);
    await tower(c).pass();
    expect(c.sent).toEqual(["challenge claim 2", "challenge claim 3", "challenge claim 1"]);
  });

  it("withdraws won bonds back to the wallet once they reach the threshold (audit contracts-2)", async () => {
    const c = new FakeChain("carry");
    c.bondWon = 10n ** 15n; // 0.001 OKB per fake
    for (const s of [10, 900, 50]) c.add({ ...good.carry!, score: good.carry!.score + s }, SEED);
    await tower(c).pass();
    expect(c.sent).toEqual(["challenge claim 2", "challenge claim 3", "withdraw won bonds", "challenge claim 1"]);
    expect(c.creditWei).toBe(10n ** 15n);
    const off = new FakeChain("carry");
    off.bondWon = 10n ** 15n;
    for (const s of [10, 900]) off.add({ ...good.carry!, score: good.carry!.score + s }, SEED);
    await tower(off, { withdrawMinWei: 0n }).pass();
    expect(off.sent).toEqual(["challenge claim 2", "challenge claim 1"]);
  });

  it("a claim someone else voided is recorded, not challenged", async () => {
    const c = fake();
    c.claims[0]!.claim.status = 2;
    const t = tower(c);
    await t.pass();
    expect(c.sent).toEqual([]);
    expect(t.works.get(1n)!.receipt).toMatchObject({ status: "voided", challenge: { by: "not this watchtower" } });
  });

  it("sends nothing when the simulated challenge returns another verdict, or reverts", async () => {
    for (const answer of [async () => ({ data: `0x${"0".repeat(63)}1` }), async () => Promise.reject(new Error("ClaimHolds"))]) {
      const c = fake();
      (c.pc as unknown as { call: unknown }).call = answer;
      const t = tower(c);
      await t.pass();
      expect(c.sent).toEqual([]);
      expect(statusOf(t, 1n)).toBe("fraud");
      expect(alerts()).toMatch(/challenge simulation/);
    }
  });

  it("send errors are retried on the next pass", async () => {
    const c = fake();
    const s = c.sender();
    let fail = 2;
    const send = s.send;
    s.send = async (tx) => {
      if (fail-- > 0) throw new Error("replacement transaction underpriced");
      return send(tx);
    };
    const t = tower(c, { sender: s as never });
    await t.pass();
    await t.pass();
    expect(statusOf(t, 1n)).toBe("fraud");
    await t.pass();
    expect(statusOf(t, 1n)).toBe("voided");
  });

  it("warns near the deadline and reports a missed one, without sending", async () => {
    const c = fake();
    const t = tower(c, {}, false);
    c.time = c.t.end + BigInt(c.t.revealWindow) + 1800n - 60n;
    await t.pass();
    expect(alerts()).toMatch(/only 60 s remain/);
    rmSync(dir, { recursive: true, force: true });
    const c2 = fake();
    past(c2);
    const t2 = tower(c2);
    await t2.pass();
    expect(c2.sent).toEqual([]);
    expect(alerts()).toMatch(/challenge window is over/);
    expect(alerts()).toMatch(/NOT finalizing/);
  });

  it("ignores cabinets and tournaments outside the allowlist", async () => {
    for (const o of [{ cabinets: [9n] }, { tids: [7n] }]) {
      const c = fake();
      await tower(c, o).pass();
      expect(c.sent).toEqual([]);
    }
  });
});

describe("keeper", () => {
  it("finalizes only after the deadline, once", async () => {
    const c = new FakeChain("carry");
    c.add(good.carry!, SEED);
    const t = tower(c);
    c.time = c.t.end + BigInt(c.t.revealWindow) + 1800n; // the last second in which a challenge is allowed
    await t.pass();
    expect(c.finalizeCalls).toBe(0);
    past(c);
    await t.pass();
    await t.pass();
    expect(c.finalizeCalls).toBe(1);
  });

  it("finalizes when the only other claim was voided, and a tournament without claims", async () => {
    const c = new FakeChain("carry");
    c.add(good.carry!, SEED);
    c.add(forge(chips.carry.circuit, SEED, good.carry!, "NotOver"), SEED);
    const t = tower(c);
    await t.pass();
    past(c);
    await t.pass();
    expect(c.sent).toEqual(["challenge claim 2", "finalize tournament 1"]);
    const empty = new FakeChain("carry");
    past(empty);
    await tower(empty).pass();
    expect(empty.finalizeCalls).toBe(1);
  });

  it("settles unpaid legs, but only when the payout would succeed", async () => {
    const c = new FakeChain("carry");
    c.add(good.carry!, SEED);
    c.floatEmpty = true;
    past(c);
    const t = tower(c);
    await t.pass();
    await t.pass();
    expect(c.sent).toEqual(["finalize tournament 1"]);
    expect(alerts()).toMatch(/cannot be paid now/);
    expect(alerts()).not.toMatch(/still unpaid after settling/); // nothing was tried, so nothing failed
    c.floatEmpty = false;
    await t.pass();
    expect(c.sent).toEqual(["finalize tournament 1", "settle tournament 1"]);
  });

  it("--no-keeper sends nothing", async () => {
    const c = new FakeChain("carry");
    c.add(good.carry!, SEED);
    past(c);
    await tower(c, { keeper: false }).pass();
    expect(c.sent).toEqual([]);
  });
});

describe("a deliberately broken simulator judge is caught", () => {
  const holds: Judge = (c, x, r) => ({ ...judgeSim(c, x, r), verdict: "Holds", badChunk: null, stateAtChunkStart: null });
  const liar: Judge = (c, x, r) => {
    const j = judgeSim(c, x, r);
    return j.verdict === "Holds" ? { ...j, verdict: "WrongScore", badChunk: j.chunks - 1, stateAtChunkStart: j.states[j.chunks - 1]! } : j;
  };

  it("says Holds to a forgery: never verified", async () => {
    for (const kind of ["BadCheckpoint", "EarlyOver", "NotOver", "WrongScore"] as Forgery[]) {
      const c = new FakeChain("carry");
      const id = c.add(forge(chips.carry.circuit, SEED, good.carry!, kind), SEED);
      const t = tower(c, { judge: holds });
      await t.pass();
      expect(statusOf(t, id)).toBe("error");
      expect(alerts()).toMatch(/inconsistency/);
    }
  });

  it("accuses an honest claim: never challenged", async () => {
    const c = new FakeChain("carry");
    const id = c.add(good.carry!, SEED);
    const t = tower(c, { judge: liar });
    await t.pass();
    expect(statusOf(t, id)).toBe("error");
    expect(c.sent).toEqual([]);
  });
});

describe("status server", () => {
  it("serves the page, status and receipts, read-only", async () => {
    const c = new FakeChain("carry");
    c.add(good.carry!, SEED);
    const t = tower(c, {}, false);
    await t.pass();
    const s = await startServer({ port: 0, host: "127.0.0.1", snapshot: () => t.snapshot(), store: new Store(dir, 196, HUB) });
    const base = `http://127.0.0.1:${(s.address() as { port: number }).port}`;
    try {
      const j = await (await fetch(`${base}/status.json`)).json();
      expect(j.counts.verified).toBe(1);
      expect((await (await fetch(`${base}/receipts/1.json`)).json()).verdict).toBe("Holds");
      expect(await (await fetch(base)).text()).toContain("已验证");
      for (const p of ["/receipts/99.json", "/receipts/..%2f..%2flock", "/../inflight.json"]) expect((await fetch(base + p)).status).toBe(404);
      expect((await fetch(base, { method: "POST" })).status).toBe(405);
    } finally {
      s.close();
    }
  });

  it("escapes what it prints", () => {
    const snap = tower(new FakeChain("carry")).snapshot() as never as { alerts: { at: string; level: string; msg: string }[] };
    snap.alerts = [{ at: "x", level: "critical", msg: "<script>alert(1)</script>" }];
    expect(page(snap as never)).not.toContain("<script>");
  });
});

describe("guard policy for open sponsoring", () => {
  const OKB = 10n ** 18n;
  const t = (bond: bigint, cabinetId = 1n) => ({ ...new FakeChain(CHIPS[0]!).t, bond, cabinetId });

  it("guards only the listed tournaments when no bond policy is set", () => {
    const w = tower(new FakeChain(CHIPS[0]!), { tids: [1n, 2n] });
    expect(w.selected(1n, t(0n))).toBe(true);
    expect(w.selected(3n, t(OKB))).toBe(false);
  });

  it("also guards unlisted tournaments whose bond covers a challenge, and leaves low-bond decoys alone", () => {
    const w = tower(new FakeChain(CHIPS[0]!), { tids: [1n, 2n], guardMinBondWei: OKB / 1000n });
    expect(w.selected(1n, t(0n))).toBe(true); // listed: always guarded
    expect(w.selected(3n, t(OKB / 1000n))).toBe(true);
    expect(w.selected(4n, t(OKB / 1000n - 1n))).toBe(false);
    expect(w.selected(5n, t(0n))).toBe(false);
    expect(w.filtered).toBe(true);
  });

  it("still applies the cabinet filter", () => {
    const w = tower(new FakeChain(CHIPS[0]!), { guardMinBondWei: 0n, cabinets: [2n] });
    expect(w.selected(3n, t(OKB, 1n))).toBe(false);
    expect(w.selected(3n, t(OKB, 2n))).toBe(true);
  });

  it("alerts when the engine fee float is low", async () => {
    const chain = new FakeChain(CHIPS[0]!);
    chain.floatWei = 10n ** 15n;
    await tower(chain).pass();
    expect(alerts()).toMatch(/engine fee float/);
  });
});

// Storage assessment, RPC retry/rate limit, attempts.
import { describe, expect, it } from "vitest";
import { AttemptStore } from "../src/engine/attempts";
import { Rpc, RpcError, RpcUnavailable, revertData } from "../src/engine/rpc";
import { assessStorage, type StorageEnv } from "../src/engine/storage";
import { HUB, memKV, PLAYER } from "./helpers/fakeHub";

const env = (o: Partial<StorageEnv> & { ls?: Storage; ss?: Storage } = {}): StorageEnv => ({
  local: () => o.ls ?? memKV(),
  session: () => o.ss ?? memKV(),
  crossOriginFrame: () => false,
  privateSignal: async () => false,
  now: () => 0,
  ...o,
});

describe("storage", () => {
  it("blocked: missing, throwing, silently dropping, iframe, private", async () => {
    const no = () => {
      throw new Error("SecurityError");
    };
    expect(await assessStorage(env({ local: no }))).toEqual({ level: "blocked", reason: "unavailable" });
    expect(await assessStorage(env({ local: () => null as never }))).toEqual({ level: "blocked", reason: "unavailable" });
    expect(await assessStorage(env({ ls: { ...memKV(), setItem: no } as Storage }))).toEqual({ level: "blocked", reason: "writeFailed" });
    expect(await assessStorage(env({ ls: { ...memKV(), getItem: () => null } as Storage }))).toEqual({ level: "blocked", reason: "writeFailed" });
    expect(await assessStorage(env({ crossOriginFrame: () => true }))).toEqual({ level: "blocked", reason: "iframe" });
    expect(await assessStorage(env({ privateSignal: async () => true }))).toEqual({ level: "blocked", reason: "private" });
  });
  it("a failing private-mode probe is no signal", async () => {
    const privateSignal = async () => {
      throw new Error("x");
    };
    expect(await assessStorage(env({ privateSignal }))).toEqual({ level: "unproven" });
  });
  it("durable only once a marker survived from an earlier session", async () => {
    const ls = memKV();
    const first = memKV();
    expect((await assessStorage(env({ ls, ss: first }))).level).toBe("unproven");
    expect((await assessStorage(env({ ls, ss: first, now: () => 9e9 }))).level).toBe("unproven"); // same session
    expect((await assessStorage(env({ ls, ss: memKV(), now: () => 60_000 }))).level).toBe("unproven"); // too young: maybe a tab of the same private window
    expect((await assessStorage(env({ ls, ss: memKV(), now: () => 600_000 }))).level).toBe("durable");
    expect((await assessStorage(env({ ls, ss: memKV(), now: () => 600_001 }))).level).toBe("durable");
    expect((await assessStorage(env({ ls: memKV(), ss: memKV(), now: () => 9e9 }))).level).toBe("unproven"); // cleared
  });
});

describe("rpc", () => {
  const res = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status });
  const make = (replies: (Response | Error)[], o: { minIntervalMs?: number } = {}) => {
    const starts: number[] = [];
    let t = 0;
    const rpc = new Rpc("http://t", {
      ...o,
      now: () => t,
      sleep: async (ms) => void (t += ms),
      fetch: async () => {
        starts.push(t);
        const r = replies.shift()!;
        if (r instanceof Error) throw r;
        return r;
      },
    });
    return { rpc, starts };
  };
  it("retries 429, 5xx, network errors and node lag; not reverts", async () => {
    const a = make([res({}, 429), res({}, 503), new Error("net"), res({ error: { code: -32000, message: "header not found" } }), res({ result: "0x1" })]);
    expect(await a.rpc.request("eth_chainId", [])).toBe("0x1");
    expect(a.starts).toHaveLength(5);
    const b = make([res({ error: { code: 3, message: "execution reverted", data: "0xdeadbeef" } })]);
    await expect(b.rpc.request("eth_call", [])).rejects.toMatchObject({ data: "0xdeadbeef", code: 3 });
    const c = make([res({}, 400)]);
    await expect(c.rpc.request("eth_call", [])).rejects.toBeInstanceOf(RpcError);
  });
  it("gives up as unavailable", async () => {
    const a = make(Array.from({ length: 5 }, () => res({}, 429)));
    await expect(a.rpc.request("eth_chainId", [])).rejects.toBeInstanceOf(RpcUnavailable);
  });
  it("spaces request starts at 200 ms (5 per second), also when called at once", async () => {
    const a = make(Array.from({ length: 10 }, () => res({ result: "0x1" })));
    let t = 0;
    const starts: number[] = [];
    const rpc = new Rpc("http://t", {
      now: () => t,
      sleep: async (ms) => {
        const at = t + ms;
        await Promise.resolve();
        t = Math.max(t, at);
      },
      fetch: async () => {
        starts.push(t);
        return res({ result: "0x1" });
      },
    });
    for (let i = 0; i < 10; i++) await rpc.request("eth_chainId", []);
    for (let i = 1; i < 10; i++) expect(starts[i]! - starts[i - 1]!).toBeGreaterThanOrEqual(200);
    await Promise.all(Array.from({ length: 10 }, () => a.rpc.request("eth_chainId", [])));
    expect(a.starts).toHaveLength(10);
  });
  it("finds revert data in wallet shapes", () => {
    expect(revertData({ originalError: { data: "0x12345678" } })).toBe("0x12345678");
    expect(revertData("Reverted")).toBeUndefined();
    expect(revertData(null)).toBeUndefined();
  });
});

describe("attempts", () => {
  const scope = { chainId: 196, hub: HUB, tid: 7n, player: PLAYER };
  const add = (s: AttemptStore, score: number, now: number) => s.add(scope, { seed: 5, score, over: true, log: [1, 2, 3] }, now);
  it("sorts by score, survives reload, restores the log, caps at 30 keeping the best and the newest", () => {
    const kv = memKV();
    const s = new AttemptStore(kv);
    for (let i = 0; i < 40; i++) add(s, 100 + i, i);
    const low = add(s, 1, 99);
    const list = new AttemptStore(kv).list(scope);
    expect(list).toHaveLength(30);
    expect(list[0]!.score).toBe(139);
    expect(list.some((a) => a.id === low.id)).toBe(true);
    expect(s.log(low)).toEqual([1, 2, 3]);
    expect(s.list({ ...scope, tid: 8n })).toEqual([]);
  });
  it("works in memory and ignores damaged entries", () => {
    const s = new AttemptStore(null);
    add(s, 3, 1);
    expect(s.list(scope)).toHaveLength(1);
    const kv = memKV();
    add(new AttemptStore(kv), 3, 1);
    const k = kv.key(0)!;
    kv.setItem(k, JSON.stringify([null, { id: "x" }]));
    expect(new AttemptStore(kv).list(scope)).toEqual([]);
  });
});

describe("origins (docs/DEPLOY.md §A.2)", async () => {
  const { originInfo } = await import("../src/engine/origin");
  it("only the lobby site and its -open twin may hold tournament runs", () => {
    expect(originInfo("9-2-441.tapekit.org", 9, 441)).toMatchObject({ allowed: true, open: false, siteId: 9, lobby: null });
    expect(originInfo("9-2-441-open.tapekit.org", 9, 441)).toMatchObject({ allowed: true, open: true });
    expect(originInfo("3-2-441.tapekit.org", 9, 441)).toMatchObject({ allowed: false, lobby: "https://9-2-441.tapekit.org/" });
    expect(originInfo("9-2-344.tapekit.org", 9, 441).allowed).toBe(false);
    expect(originInfo("3-2-441.tapekit.org", null, 441)).toMatchObject({ allowed: false, lobby: null });
    expect(originInfo("localhost:5199", 9, 441).allowed).toBe(true);
    expect(originInfo("mirror.example", 9, 441)).toMatchObject({ allowed: false, lobby: "https://9-2-441.tapekit.org/" });
    expect(originInfo("mirror.example", null, 441).allowed).toBe(true);
  });
  it("nothing is ever written to cookies", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${d}/${e.name}`) : [`${d}/${e.name}`]));
    for (const f of files("src")) expect(readFileSync(f, "utf8"), f).not.toMatch(/document\.cookie|cookieStore/);
  });
});

describe("the published lobby", async () => {
  const { originInfo } = await import("../src/engine/origin");
  const { DEWEB } = await import("../src/config/deployments");
  it("is circuit #1 on processor 441, and only it (and its -open twin) may hold tournament runs", () => {
    expect(DEWEB).toEqual({ processorNumber: 441, lobbySiteId: 1 });
    const at = (h: string) => originInfo(h, DEWEB.lobbySiteId, DEWEB.processorNumber);
    expect(at("1-2-441.tapekit.org")).toMatchObject({ allowed: true, open: false, siteId: 1 });
    expect(at("1-2-441-open.tapekit.org")).toMatchObject({ allowed: true, open: true, siteId: 1 });
    expect(at("3-2-441.tapekit.org")).toMatchObject({ allowed: false, lobby: "https://1-2-441.tapekit.org/" });
    expect(at("11-2-441.tapekit.org").allowed).toBe(false);
    expect(at("1-2-4410.tapekit.org").allowed).toBe(false);
  });
});

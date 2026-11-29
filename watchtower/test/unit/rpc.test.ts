import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { AllRpcsFailed, isRevert, RpcPool } from "../../src/rpc";

type Reply = { status?: number; body?: unknown; raw?: string; hang?: boolean };
const servers: Server[] = [];

async function node(f: (method: string, params: unknown[]) => Reply, chainId = 196) {
  const seen: { method: string; at: number }[] = [];
  const s = createServer((req, res) => {
    let b = "";
    req.on("data", (x) => (b += x));
    req.on("end", () => {
      const j = JSON.parse(b);
      seen.push({ method: j.method, at: Date.now() });
      const r: Reply = j.method === "eth_chainId" ? { body: { result: `0x${chainId.toString(16)}` } } : f(j.method, j.params);
      if (r.hang) return;
      res.writeHead(r.status ?? 200);
      res.end(r.raw ?? JSON.stringify({ jsonrpc: "2.0", id: j.id, ...(r.body as object) }));
    });
  });
  servers.push(s);
  await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok));
  return { url: `http://127.0.0.1:${(s.address() as { port: number }).port}`, seen };
}
afterEach(() => {
  for (const s of servers.splice(0)) {
    s.closeAllConnections();
    s.close();
  }
});

const good = (r: unknown) => (): Reply => ({ body: { result: r } });
const pool = (urls: string[], extra = {}) => new RpcPool({ urls, chainId: 196, rps: 1000, timeoutMs: 15_000, rounds: 2, ...extra });

describe("RpcPool", () => {
  it.each([
    ["HTTP 500", { status: 500, raw: "oops" }],
    ["HTTP 429", { status: 429, body: { error: { code: -32005, message: "too many requests" } } }],
    ["a hang", { hang: true }],
    ["garbage", { raw: "<html>" }],
    ["an empty answer", { body: {} }],
    ["pruned state", { body: { error: { code: -32000, message: "missing trie node abc" } } }],
    ["its gas cap", { body: { error: { code: -32000, message: "out of gas" } } }],
  ] as [string, Reply][])("fails over on %s", async (_, reply) => {
    const a = await node(() => reply);
    const b = await node(good("0x7"));
    // Only the hang needs a short timeout; the others answer at once, so a loaded machine cannot fail them.
    const p = pool([a.url, b.url], reply.hang ? { timeoutMs: 1500 } : {});
    expect(await p.request("eth_blockNumber", [])).toBe("0x7");
    expect(p.health()[0]!.up).toBe(false);
    const before = a.seen.length;
    expect(await p.request("eth_blockNumber", [])).toBe("0x7");
    expect(a.seen.length).toBe(before); // a failing endpoint rests
  });

  it("fails over when an endpoint is unreachable, and throws AllRpcsFailed when all are", async () => {
    const b = await node(good("0x7"));
    expect(await pool(["http://127.0.0.1:9", b.url]).request("eth_blockNumber", [])).toBe("0x7");
    await expect(pool(["http://127.0.0.1:9", "http://127.0.0.1:10"]).request("eth_blockNumber", [])).rejects.toBeInstanceOf(AllRpcsFailed);
  });

  it("a revert is an answer: no failover, data kept", async () => {
    const a = await node(() => ({ body: { error: { code: 3, message: "execution reverted", data: "0x1234" } } }));
    const b = await node(good("0x7"));
    await expect(pool([a.url, b.url]).request("eth_call", [])).rejects.toMatchObject({ data: "0x1234", deterministic: true });
    expect(b.seen).toHaveLength(0);
  });

  it("never uses an endpoint on another chain", async () => {
    const a = await node(good("0xbad"), 1);
    const b = await node(good("0x7"));
    expect(await pool([a.url, b.url]).request("eth_blockNumber", [])).toBe("0x7");
    expect(a.seen.every((x) => x.method === "eth_chainId")).toBe(true);
  });

  it("recovers once the endpoint is back", async () => {
    let up = false;
    const a = await node(() => (up ? { body: { result: "0x1" } } : { status: 500, raw: "" }));
    const p = pool([a.url]);
    await expect(p.request("eth_blockNumber", [])).rejects.toBeInstanceOf(AllRpcsFailed);
    up = true;
    expect(await p.request("eth_blockNumber", [])).toBe("0x1"); // the only endpoint is tried even while "down"
  });

  it("keeps to the rate limit", async () => {
    const a = await node(good("0x1"));
    const p = pool([a.url], { rps: 20 });
    const t0 = Date.now();
    await Promise.all(Array.from({ length: 11 }, () => p.request("eth_blockNumber", [])));
    expect(Date.now() - t0).toBeGreaterThanOrEqual(480);
  });

  it("retries a raw transaction on no endpoint by itself", async () => {
    const a = await node(() => ({ status: 500, raw: "" }));
    await expect(pool([a.url]).request("eth_sendRawTransaction", ["0x"])).rejects.toBeInstanceOf(AllRpcsFailed);
    expect(a.seen.filter((x) => x.method === "eth_sendRawTransaction")).toHaveLength(1);
  });

  it("isRevert", () => {
    expect(isRevert({ code: 3, message: "execution reverted" })).toBe(true);
    expect(isRevert({ code: -32000, message: "execution reverted: ClaimHolds" })).toBe(true);
    for (const m of ["out of gas", "gas required exceeds allowance", "rate limit", "header not found", "connection reset"]) expect(isRevert({ message: m })).toBe(false);
  });
});

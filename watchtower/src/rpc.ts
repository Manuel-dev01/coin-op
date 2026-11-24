/**
 * JSON-RPC over several endpoints: per-endpoint rate limit, timeout, chain-id check and failover.
 * A revert is an answer and is returned to the caller; everything else (network, HTTP error, rate limit, missing
 * state, gas cap) makes the pool try the next endpoint.
 */
import { createPublicClient, custom, type PublicClient } from "viem";
import { errText, type Log } from "./log";

export class RpcRequestError extends Error {
  constructor(message: string, readonly code?: number, readonly data?: unknown, readonly deterministic = false) {
    super(message);
  }
}
/** Every endpoint failed. */
export class AllRpcsFailed extends Error {}

export const hostOf = (url: string): string => {
  try {
    return new URL(url).host;
  } catch {
    return "invalid-url";
  }
};

/** A revert the EVM produced: every healthy node gives the same one, so failover would not help. */
export function isRevert(e: { code?: number; message?: string; data?: unknown }): boolean {
  const m = (e.message ?? "").toLowerCase();
  if (/out of gas|gas limit|gas cap|exceeds .*gas|timeout|timed out|rate|too many|header not found|missing trie|historical state|pruned/.test(m))
    return false;
  return e.code === 3 || /execution reverted|revert/.test(m);
}

type State = { url: string; nextAt: number; fails: number; downUntil: number; chainOk?: boolean; lastError?: string; requests: number; errors: number };

export type RpcOptions = { urls: string[]; chainId: number; rps?: number; timeoutMs?: number; rounds?: number; log?: Log };

export class RpcPool {
  readonly eps: State[];
  private id = 0;

  constructor(private readonly o: RpcOptions) {
    if (!o.urls.length) throw new Error("no RPC url");
    this.eps = o.urls.map((url) => ({ url, nextAt: 0, fails: 0, downUntil: 0, requests: 0, errors: 0 }));
  }

  get size(): number {
    return this.eps.length;
  }

  /** viem client on the whole pool, or on one endpoint only (to compare endpoints with each other). */
  client(only?: number): PublicClient {
    return createPublicClient({
      transport: custom(
        { request: ({ method, params }) => this.request(method, (params ?? []) as unknown[], only) },
        { retryCount: 0 },
      ),
    }) as PublicClient;
  }

  async request<T = unknown>(method: string, params: unknown[], only?: number): Promise<T> {
    // After an ambiguous send the node may already have the transaction. The caller decides what to do next.
    const rounds = method === "eth_sendRawTransaction" ? 1 : (this.o.rounds ?? 3);
    let last: unknown;
    for (let round = 0; round < rounds; round++) {
      const now = Date.now();
      let list = only !== undefined ? [this.eps[only]!] : this.eps.filter((e) => e.downUntil <= now);
      if (!list.length) list = [...this.eps].sort((a, b) => a.downUntil - b.downUntil);
      for (const ep of list) {
        try {
          await this.checkChain(ep);
          const r = await this.once<T>(ep, method, params);
          ep.fails = 0;
          ep.downUntil = 0;
          return r;
        } catch (e) {
          if (e instanceof RpcRequestError && e.deterministic) {
            ep.fails = 0;
            throw e;
          }
          last = e;
          ep.errors++;
          ep.fails++;
          ep.lastError = errText(e);
          ep.downUntil = Date.now() + Math.min(60_000, 1000 * 2 ** Math.min(ep.fails, 6));
          if (this.eps.length > 1 && ep.fails === 3)
            this.o.log?.alert("warn", `rpc:${hostOf(ep.url)}`, `RPC ${hostOf(ep.url)} is failing, using the others: ${ep.lastError}`);
        }
      }
      if (round < rounds - 1) await sleep(400 * 2 ** round);
    }
    throw new AllRpcsFailed(`all ${only !== undefined ? 1 : this.eps.length} RPC(s) failed for ${method}: ${errText(last)}`);
  }

  private async checkChain(ep: State): Promise<void> {
    if (ep.chainOk) return;
    const id = Number(await this.once<string>(ep, "eth_chainId", []));
    if (id !== this.o.chainId) throw new RpcRequestError(`${hostOf(ep.url)} serves chain ${id}, expected ${this.o.chainId}`);
    ep.chainOk = true;
  }

  private async once<T>(ep: State, method: string, params: unknown[]): Promise<T> {
    const gap = 1000 / (this.o.rps ?? 6);
    const now = Date.now();
    const at = Math.max(now, ep.nextAt);
    ep.nextAt = at + gap;
    if (at > now) await sleep(at - now);
    ep.requests++;
    const res = await fetch(ep.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++this.id, method, params }),
      signal: AbortSignal.timeout(this.o.timeoutMs ?? 30_000),
    });
    const text = await res.text();
    let j: { result?: T; error?: { code?: number; message?: string; data?: unknown } };
    try {
      j = JSON.parse(text);
    } catch {
      throw new RpcRequestError(`HTTP ${res.status}, not JSON`);
    }
    if (j.error) {
      const e = j.error;
      throw new RpcRequestError(e.message ?? "rpc error", e.code, e.data, isRevert(e));
    }
    if (!res.ok) throw new RpcRequestError(`HTTP ${res.status}`);
    if (j.result === undefined) throw new RpcRequestError("no result in the response");
    return j.result;
  }

  health() {
    return this.eps.map((e) => ({
      host: hostOf(e.url),
      up: e.downUntil <= Date.now(),
      requests: e.requests,
      errors: e.errors,
      lastError: e.lastError ?? null,
    }));
  }
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

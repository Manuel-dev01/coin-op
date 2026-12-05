/**
 * Read-only JSON-RPC over fetch. Request starts are spaced `minIntervalMs` apart (200 ms = 5 req/s), with retry on
 * 429/5xx, network errors, timeouts and node-lag errors. Every body passes `guard` before it leaves the browser.
 * Nothing here signs or sends: transactions only go through the wallet.
 */
export type Hex = `0x${string}`;

export class RpcError extends Error {
  constructor(message: string, readonly code?: number, readonly data?: Hex) {
    super(message);
  }
}
/** The node could not be reached (after retries). */
export class RpcUnavailable extends Error {}

export type RpcOptions = {
  fetch?: typeof fetch;
  minIntervalMs?: number;
  retries?: number;
  timeoutMs?: number;
  guard?: (body: string) => void;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
};

const READ_METHODS = new Set([
  "eth_chainId", "eth_blockNumber", "eth_getBlockByNumber", "eth_call", "eth_getTransactionReceipt",
  "eth_getTransactionByHash", "eth_getTransactionCount", "eth_getBalance", "eth_getLogs",
]);
const TRANSIENT = /rate limit|too many|limit exceeded|header not found|unknown block|missing trie|timeout|temporarily/i;

export class Rpc {
  private id = 0;
  private nextStart = 0;
  private readonly interval: number;
  private readonly retries: number;
  private readonly timeoutMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;

  /** The endpoints, tried in turn on network errors, 429 and 5xx; the last one that answered is tried first. */
  readonly urls: string[];
  private current = 0;
  get url(): string {
    return this.urls[this.current]!;
  }

  constructor(url: string | readonly string[], private readonly o: RpcOptions = {}) {
    this.urls = typeof url === "string" ? [url] : [...url];
    if (this.urls.length === 0) throw new RpcError("no RPC URL");
    this.interval = o.minIntervalMs ?? 200;
    this.retries = o.retries ?? 4;
    this.timeoutMs = o.timeoutMs ?? 15_000;
    this.sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.now = o.now ?? (() => Date.now());
  }

  private async slot() {
    const now = this.now();
    const at = Math.max(now, this.nextStart);
    this.nextStart = at + this.interval;
    if (at > now) await this.sleep(at - now);
  }

  async request<T>(method: string, params: unknown[]): Promise<T> {
    if (!READ_METHODS.has(method)) throw new RpcError(`${method} is not a read method`);
    const body = JSON.stringify({ jsonrpc: "2.0", id: ++this.id, method, params });
    this.o.guard?.(body);
    let last = "";
    const start = this.current;
    for (let attempt = 0; attempt <= this.retries; attempt++) {
      const at = (start + attempt) % this.urls.length;
      // Back off only once every endpoint has been tried in this round.
      if (attempt > 0 && at === start) await this.sleep(400 * 2 ** (Math.floor(attempt / this.urls.length) - 1));
      await this.slot();
      let j: { result?: T; error?: { message?: string; code?: number; data?: unknown } };
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), this.timeoutMs);
      try {
        const res = await (this.o.fetch ?? fetch)(this.urls[at]!, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body,
          signal: ctl.signal,
        });
        if (res.status === 429 || res.status >= 500) {
          last = `HTTP ${res.status}`;
          continue;
        }
        if (!res.ok) throw new RpcError(`${method}: HTTP ${res.status}`);
        j = (await res.json()) as typeof j;
      } catch (e) {
        if (e instanceof RpcError) throw e;
        last = (e as Error).message || "network error";
        continue;
      } finally {
        clearTimeout(timer);
      }
      if (j.error) {
        const msg = j.error.message ?? "RPC error";
        const data = revertData(j.error.data);
        if (!data && (j.error.code === -32005 || TRANSIENT.test(msg))) {
          last = msg;
          continue;
        }
        throw new RpcError(msg, j.error.code, data);
      }
      this.current = at;
      return j.result as T;
    }
    throw new RpcUnavailable(`${method}: ${last}`);
  }

  async latestBlock(): Promise<{ number: bigint; timestamp: bigint }> {
    const b = await this.request<{ number: Hex; timestamp: Hex }>("eth_getBlockByNumber", ["latest", false]);
    return { number: BigInt(b.number), timestamp: BigInt(b.timestamp) };
  }
}

/** Nodes and wallets nest revert data differently: "0x...", { data: "0x..." }, { originalError: { data } }. */
export function revertData(d: unknown): Hex | undefined {
  if (typeof d === "string") return /^0x[0-9a-fA-F]{8,}$/.test(d) ? (d as Hex) : undefined;
  if (d && typeof d === "object") {
    const o = d as Record<string, unknown>;
    return revertData(o.data) ?? revertData(o.originalError) ?? revertData(o.error);
  }
  return undefined;
}

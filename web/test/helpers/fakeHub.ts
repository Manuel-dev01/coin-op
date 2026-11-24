/**
 * TEST ONLY. A TypeScript model of TournamentHub behind a JSON-RPC `fetch` and an EIP-1193 provider, so the real engine
 * modules run unchanged. The contract itself is exercised in scripts/e2e-tournament.ts.
 * Every request body that "leaves the browser" is recorded with the chain time it was sent at.
 */
import {
  decodeFunctionData, encodeErrorResult, encodeFunctionResult, keccak256, parseAbi, toHex, type Abi, type Hex,
} from "viem";
import { hashRun, type RevealArgs } from "../../src/engine/claim";
import { engineAbi, hubAbi, MULTICALL3, multicallAbi } from "../../src/engine/hubAbi";
import { ZERO_HASH, type Address, type Tournament } from "../../src/engine/tournament";

export const HUB: Address = "0x1111111111111111111111111111111111111111";
export const ENGINE: Address = "0x3333333333333333333333333333333333333333";
export const PLAYER: Address = "0x2222222222222222222222222222222222222222";
export const USDT0: Address = "0x779ded0c9e1022225f8e0630b35a9b54be713736";
const erc20 = parseAbi(["function decimals() view returns (uint8)", "function symbol() view returns (string)"]);
const CHAIN = 196;

type Commitment = { hash: Hex; bond: bigint; seq: number; revealed: boolean };
type Claim = { tid: bigint; player: Address; score: number; nTicks: number; status: number; blockNumber: bigint; commitSeq: number; bond: bigint; commitment: Hex };

export class Revert extends Error {
  constructor(readonly errorName: string) {
    super(errorName);
  }
}

export class FakeHub {
  now = 1000n;
  block = 1n;
  nonce = 0n;
  seq = 0;
  entered = new Set<string>();
  commits = new Map<string, Commitment>();
  claims: Claim[] = [];
  current = new Map<string, bigint>();
  legs: { to: Address; amount: bigint; kind: number; claimId: bigint; paid: boolean }[] = [];
  credit = new Map<string, bigint>();
  receipts = new Map<string, boolean>();
  bodies: { body: string; at: bigint; via: "rpc" | "wallet" }[] = [];
  /** test hook: respond to a fetch before the model does */
  intercept: ((method: string, n: number) => Response | Error | null) | null = null;
  private n = 0;

  t: Omit<Tournament, "tid"> = {
    cabinetId: 1n, token: USDT0, sponsor: HUB, creator: HUB, platform: HUB, pool: 100_000_000n, paidOut: 0n,
    start: 1000n, end: 2000n, revealWindow: 600, bond: 10n ** 15n, perPlayerSeed: false, seeded: true, finalized: false,
    creatorBps: 1000, platformBps: 500, maxTicks: 120, tournamentSeed: keccak256(toHex("test seed")),
  };
  seed = 0xace1;
  prizeBps = [5000, 2500];

  get revealDeadline() {
    return this.t.end + BigInt(this.t.revealWindow);
  }
  commitment(p: Address): Commitment {
    return this.commits.get(p.toLowerCase()) ?? { hash: ZERO_HASH, bond: 0n, seq: 0, revealed: false };
  }

  // ---------------------------------------------------------------- contract model

  exec(from: Address, data: Hex, value: bigint, write: boolean): void {
    const { functionName: fn, args } = decodeFunctionData({ abi: hubAbi, data });
    const me = from.toLowerCase();
    const t = this.t;
    switch (fn) {
      case "open":
        if (t.seeded) throw new Revert("AlreadyOpen");
        if (this.now < t.start) throw new Revert("NotStarted");
        if (this.now > t.end) throw new Revert("Closed");
        if (write) t.seeded = true;
        return;
      case "enter":
        if (this.now > t.end) throw new Revert("Closed");
        if (this.entered.has(me)) throw new Revert("AlreadyEntered");
        if (write) this.entered.add(me);
        return;
      case "commit": {
        const c = this.commitment(from);
        if (!t.seeded) throw new Revert("NotOpen");
        if (this.now > t.end) throw new Revert("Closed");
        if (!this.entered.has(me)) throw new Revert("NotEntered");
        if (value !== (c.hash === ZERO_HASH ? t.bond : 0n)) throw new Revert("BadBond");
        if (write) this.commits.set(me, { hash: args![1] as Hex, bond: c.bond + value, seq: ++this.seq, revealed: false });
        return;
      }
      case "reveal": {
        const [tid, player, r] = args as unknown as [bigint, Address, RevealArgs];
        if (this.now <= t.end) throw new Revert("TooEarly");
        if (this.now > this.revealDeadline) throw new Revert("Closed");
        const c = this.commitment(player);
        if (c.hash === ZERO_HASH || hashRun({ chainId: CHAIN, hub: HUB, tid, player }, { ...r, checkpoints: [...r.checkpoints] }) !== c.hash) throw new Revert("BadReveal");
        if (c.revealed) throw new Revert("AlreadyRevealed");
        if (!write) return;
        this.claims.push({
          tid, player, score: r.score, nTicks: r.nTicks, status: 1, blockNumber: this.block, commitSeq: c.seq, bond: c.bond, commitment: ZERO_HASH,
        });
        this.commits.set(player.toLowerCase(), { ...c, revealed: true, bond: 0n });
        this.current.set(player.toLowerCase(), BigInt(this.claims.length));
        return;
      }
      case "reclaimBond": {
        const player = args![1] as Address;
        if (this.now <= this.revealDeadline) throw new Revert("TooEarly");
        const c = this.commitment(player);
        if (c.bond === 0n) throw new Revert("NothingToWithdraw");
        if (!write) return;
        this.credit.set(player.toLowerCase(), (this.credit.get(player.toLowerCase()) ?? 0n) + c.bond);
        this.commits.set(player.toLowerCase(), { ...c, bond: 0n });
        return;
      }
      case "withdraw":
        if (!this.credit.get(me)) throw new Revert("NothingToWithdraw");
        if (write) this.credit.set(me, 0n);
        return;
      default:
        throw new Error(`model: ${fn}`);
    }
  }

  private view(data: Hex): Hex {
    const { functionName: fn, args } = decodeFunctionData({ abi: hubAbi, data });
    const who = (i: number) => (args![i] as Address).toLowerCase();
    const out: Record<string, () => unknown> = {
      tournamentCount: () => 7n,
      tournament: () => this.t,
      prizeBpsOf: () => this.prizeBps,
      entrantCount: () => BigInt(this.entered.size),
      commitCountOf: () => BigInt(this.commits.size),
      claimCountOf: () => BigInt(this.claims.length),
      entered: () => this.entered.has(who(1)),
      commitmentOf: () => this.commitment(args![1] as Address),
      currentClaimOf: () => this.current.get(who(1)) ?? 0n,
      seedOf: () => (this.t.seeded ? this.seed : 0),
      credit: () => this.credit.get(who(0)) ?? 0n,
      legsOf: () => this.legs,
      leaderboard: () => this.claims.map((c, i) => ({ c, id: BigInt(i + 1) })).filter((x) => x.c.status === 1 && x.c.score > 0).map((x) => x.id),
      getClaim: () => this.claims[Number(args![0]) - 1],
    };
    return encodeFunctionResult({ abi: hubAbi as Abi, functionName: fn, result: out[fn]!() });
  }

  // ---------------------------------------------------------------- JSON-RPC

  private call(to: string, data: Hex, from: Address, value: bigint): Hex {
    const a = to.toLowerCase();
    if (a === MULTICALL3.toLowerCase()) {
      const { functionName, args } = decodeFunctionData({ abi: multicallAbi, data });
      if (functionName === "getCurrentBlockTimestamp") return encodeFunctionResult({ abi: multicallAbi, functionName, result: this.now });
      const calls = args![0] as readonly { target: Address; callData: Hex }[];
      return encodeFunctionResult({
        abi: multicallAbi,
        functionName: "aggregate3",
        result: calls.map((c) => ({ success: true, returnData: this.call(c.target, c.callData, from, 0n) })),
      });
    }
    if (a === ENGINE.toLowerCase())
      return encodeFunctionResult({
        abi: engineAbi,
        functionName: "cabinet",
        result: {
          processor: HUB, circuitId: 3n, container: HUB, creator: HUB, nState: 37, gateCount: 506, maxTicks: 120, tickHz: 6, version: 1,
          stepGas: 1n, listedAt: 1n, siteName: "MOCK",
        },
      });
    if (a === USDT0.toLowerCase()) {
      const { functionName } = decodeFunctionData({ abi: erc20, data });
      return encodeFunctionResult({ abi: erc20 as Abi, functionName, result: functionName === "decimals" ? 6 : "USDT0" });
    }
    const { functionName } = decodeFunctionData({ abi: hubAbi, data });
    if (["open", "enter", "commit", "reveal", "reclaimBond", "withdraw"].includes(functionName)) {
      this.exec(from, data, value, false);
      return "0x";
    }
    return this.view(data);
  }

  fetch: typeof fetch = async (_url, init) => {
    const body = String(init!.body);
    this.bodies.push({ body, at: this.now, via: "rpc" });
    const { method, params } = JSON.parse(body) as { method: string; params: any[] };
    const early = this.intercept?.(method, ++this.n);
    if (early instanceof Error) throw early;
    if (early) return early;
    const ok = (result: unknown) => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }));
    switch (method) {
      case "eth_getBlockByNumber":
        return ok({ number: toHex(this.block), timestamp: toHex(this.now) });
      case "eth_chainId":
        return ok(toHex(CHAIN));
      case "eth_getTransactionReceipt":
        return ok(this.receipts.has(params[0]) ? { status: this.receipts.get(params[0]) ? "0x1" : "0x0" } : null);
      case "eth_getTransactionByHash":
        return ok({ nonce: "0x0", blockNumber: this.receipts.has(params[0]) ? "0x1" : null });
      case "eth_getTransactionCount":
        return ok(toHex(this.nonce));
      case "eth_call":
        try {
          return ok(this.call(params[0].to, params[0].data, params[0].from ?? HUB, BigInt(params[0].value ?? 0)));
        } catch (e) {
          if (!(e instanceof Revert)) throw e;
          const data = encodeErrorResult({ abi: hubAbi as Abi, errorName: e.errorName });
          return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: 3, message: "execution reverted", data } }));
        }
    }
    throw new Error(`model rpc: ${method}`);
  };
}

// ------------------------------------------------------------------ wallet

export type FakeWalletOpts = { account?: Address; chainId?: number; knowsChain?: boolean };

/** EIP-1193 provider over the model. `behaviour` decides what eth_sendTransaction does. */
export class FakeProvider {
  accounts: Address[];
  chainId: number;
  knowsChain: boolean;
  log: string[] = [];
  behaviour: "ok" | "reject" | "hang" | "landsButHangs" | "pendingForever" | "throwFunds" | "reverts" = "ok";
  connectError: unknown = null;
  switchError: unknown = null;
  private handlers = new Map<string, Set<(...a: unknown[]) => void>>();

  constructor(readonly hub: FakeHub | null, o: FakeWalletOpts = {}) {
    this.accounts = [o.account ?? PLAYER];
    this.chainId = o.chainId ?? CHAIN;
    this.knowsChain = o.knowsChain ?? true;
  }
  on = (e: string, f: (...a: never[]) => void) => {
    const s = this.handlers.get(e) ?? new Set();
    s.add(f as (...a: unknown[]) => void);
    this.handlers.set(e, s);
  };
  removeListener = (e: string, f: (...a: never[]) => void) => void this.handlers.get(e)?.delete(f as (...a: unknown[]) => void);
  emit(e: string, ...a: unknown[]) {
    for (const f of this.handlers.get(e) ?? []) f(...a);
  }
  listenerCount = () => [...this.handlers.values()].reduce((n, s) => n + s.size, 0);

  request = async ({ method, params }: { method: string; params?: unknown[] }): Promise<unknown> => {
    this.log.push(method);
    this.hub?.bodies.push({ body: JSON.stringify({ method, params }), at: this.hub.now, via: "wallet" });
    switch (method) {
      case "eth_requestAccounts":
        if (this.connectError) throw this.connectError;
        return this.accounts;
      case "eth_accounts":
        return this.accounts;
      case "eth_chainId":
        return toHex(this.chainId);
      case "wallet_switchEthereumChain": {
        if (this.switchError) throw this.switchError;
        if (!this.knowsChain) throw { code: 4902, message: "Unrecognized chain ID" };
        this.chainId = Number((params![0] as { chainId: string }).chainId);
        this.emit("chainChanged", toHex(this.chainId));
        return null;
      }
      case "wallet_addEthereumChain":
        this.knowsChain = true;
        return null;
      case "eth_sendTransaction": {
        const tx = params![0] as { from: Address; data: Hex; value: Hex };
        const hash = keccak256(toHex(`${this.log.length}:${tx.data}`));
        if (this.behaviour === "reject") throw { code: 4001, message: "User rejected the request." };
        if (this.behaviour === "throwFunds") throw { code: -32000, message: "insufficient funds for gas * price + value" };
        if (this.behaviour === "hang") return new Promise(() => {});
        if (this.behaviour === "pendingForever") return hash;
        if (this.behaviour === "reverts") {
          this.hub!.receipts.set(hash, false);
          return hash;
        }
        this.hub!.exec(tx.from, tx.data, BigInt(tx.value), true);
        this.hub!.receipts.set(hash, true);
        if (this.behaviour === "landsButHangs") return new Promise(() => {});
        return hash;
      }
    }
    throw { code: 4200, message: `unsupported ${method}` };
  };
}

export class FakeWindow extends EventTarget {
  okxwallet?: unknown;
  ethereum?: unknown;
}

export function memKV(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: (k) => void m.delete(k),
  };
}

/**
 * Sponsor a tournament from the browser (App 3 · 22): approve USDT0 to the hub, then TournamentHub.createTournament.
 * Loaded on demand (viem). The pure parts (plan, checks) are exported for tests; the chain parts use the same RPC
 * fallback list and LeakGuard as the rest of the app, and the wallet's own eth_sendTransaction.
 */
import { decodeEventLog, encodeFunctionData, parseAbi, type Address, type Hex } from "viem";
import { CHAIN } from "../config/deployments";
import { Rpc } from "../engine/rpc";
import { leakGuard } from "./app";

/** USDT0 on X Layer (6 decimals); the token our hub allowlists and Season 0 uses. */
export const USDT0: Address = "0x779Ded0c9e1022225f8E0630b35a9b54bE713736";
export const USDT0_DECIMALS = 6;
/** Per-player bond (OKB, refunded on reveal). At this bond the COIN-OP watchtower guards the tournament (docs/SECURITY.md). */
export const GUARDED_BOND = 10n ** 15n;

export const sponsorAbi = parseAbi([
  "struct TournamentParams { uint256 cabinetId; address token; uint256 pool; uint256 entryFee; uint64 start; uint64 end; uint32 revealWindow; uint96 bond; bool perPlayerSeed; uint16 creatorBps; uint16 platformBps; uint16[] prizeBps; }",
  "function createTournament(TournamentParams p) payable returns (uint256 tid)",
  "function paused() view returns (bool)",
  "function tokenAllowed(address token) view returns (bool)",
  "event TournamentCreated(uint256 indexed tid, uint256 indexed cabinetId, address indexed sponsor, address token, uint256 pool, uint64 start, uint64 end, address container)",
]);
export const erc20Abi = parseAbi([
  "function balanceOf(address who) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
]);

/** Durations the page offers, with the reveal window each gets (the hub allows 10 minutes to 2 days). */
export const DURATIONS = { h1: { secs: 3600n, reveal: 3600 }, h24: { secs: 86_400n, reveal: 6 * 3600 }, d3: { secs: 3n * 86_400n, reveal: 6 * 3600 } } as const;
export type DurationKey = keyof typeof DURATIONS;

export type SponsorInput = { cabinetId: bigint; pool: bigint; prizeBps: number[]; duration: DurationKey; now: bigint };
export type Params = {
  cabinetId: bigint; token: Address; pool: bigint; entryFee: bigint; start: bigint; end: bigint; revealWindow: number; bond: bigint;
  perPlayerSeed: boolean; creatorBps: number; platformBps: number; prizeBps: number[];
};

/** The exact createTournament arguments. Season 0: free entry, 0% creator and platform, the guarded bond. */
export function planParams(i: SponsorInput): Params {
  const d = DURATIONS[i.duration];
  // Starts at the chain's current time (read just before), so the tournament opens on the first entry.
  const start = i.now;
  return {
    cabinetId: i.cabinetId, token: USDT0, pool: i.pool, entryFee: 0n, start, end: start + d.secs, revealWindow: d.reveal, bond: GUARDED_BOND,
    perPlayerSeed: false, creatorBps: 0, platformBps: 0, prizeBps: i.prizeBps,
  };
}

export type SponsorState = { paused: boolean; allowed: boolean; balance: bigint; allowance: bigint; okb: bigint; now: bigint };
export type Step = "connect" | "paused" | "notAllowed" | "noPool" | "short" | "gas" | "approve" | "create";

/** What the one button does next. */
export function nextStep(s: SponsorState | null, account: Address | null, pool: bigint | null): Step {
  if (!account) return "connect";
  if (!s) return "connect";
  if (s.paused) return "paused";
  if (!s.allowed) return "notAllowed";
  if (pool === null || pool <= 0n) return "noPool";
  if (s.balance < pool) return "short";
  if (s.okb === 0n) return "gas";
  return s.allowance >= pool ? "create" : "approve";
}

let rpcInstance: Rpc | null = null;
const rpc = () => (rpcInstance ??= new Rpc(CHAIN.rpcs, { guard: (b) => leakGuard.check(b) }));

async function call<T>(to: Address, data: Hex, decode: (r: Hex) => T): Promise<T> {
  const r = await rpc().request<Hex>("eth_call", [{ to, data }, "latest"]);
  return decode(r);
}
const word = (r: Hex) => BigInt(r.slice(0, 66));

export async function readSponsorState(hub: Address, account: Address): Promise<SponsorState> {
  const [paused, allowed, balance, allowance, okb, block] = await Promise.all([
    call(hub, encodeFunctionData({ abi: sponsorAbi, functionName: "paused" }), (r) => word(r) !== 0n),
    call(hub, encodeFunctionData({ abi: sponsorAbi, functionName: "tokenAllowed", args: [USDT0] }), (r) => word(r) !== 0n),
    call(USDT0, encodeFunctionData({ abi: erc20Abi, functionName: "balanceOf", args: [account] }), word),
    call(USDT0, encodeFunctionData({ abi: erc20Abi, functionName: "allowance", args: [account, hub] }), word),
    rpc().request<Hex>("eth_getBalance", [account, "latest"]).then((h) => BigInt(h)),
    rpc().request<{ timestamp: Hex }>("eth_getBlockByNumber", ["latest", false]),
  ]);
  return { paused, allowed, balance, allowance, okb, now: BigInt(block.timestamp) };
}

export const approveData = (hub: Address, amount: bigint): Hex => encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [hub, amount] });

export const createData = (p: Params): Hex =>
  encodeFunctionData({
    abi: sponsorAbi,
    functionName: "createTournament",
    args: [{ ...p, start: p.start, end: p.end, revealWindow: p.revealWindow, bond: p.bond }],
  });

type Receipt = { status: Hex; logs: { address: string; topics: Hex[]; data: Hex }[] };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Wait for a transaction. Returns its receipt; throws if it reverted or was not mined in time. */
export async function waitReceipt(hash: Hex, timeoutMs = 120_000): Promise<Receipt> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const r = await rpc().request<Receipt | null>("eth_getTransactionReceipt", [hash]).catch(() => null);
    if (r) {
      if (r.status !== "0x1") throw new Error("reverted");
      return r;
    }
    await sleep(1500);
  }
  throw new Error("timeout");
}

/** The new tournament id from a createTournament receipt. */
export function tidFromReceipt(hub: Address, r: Receipt): bigint | null {
  for (const l of r.logs) {
    if (l.address.toLowerCase() !== hub.toLowerCase()) continue;
    try {
      const ev = decodeEventLog({ abi: sponsorAbi, data: l.data, topics: l.topics as [Hex, ...Hex[]] });
      if (ev.eventName === "TournamentCreated") return ev.args.tid;
    } catch {
      /* another event */
    }
  }
  return null;
}

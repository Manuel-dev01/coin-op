/**
 * Chain reads for tournaments: view calls only, batched through Multicall3 so one screen costs one or two requests
 * (X Layer caps eth_getLogs at 100 blocks, so no logs). Every batch also reads the block timestamp it ran at, and
 * the caller feeds that to the chain clock.
 */
import { decodeFunctionResult, encodeAbiParameters, encodeFunctionData, keccak256, type Abi } from "viem";
import { engineAbi, erc20Abi, hubAbi, MULTICALL3, multicallAbi, netlistAbi } from "./hubAbi";
import type { Rpc } from "./rpc";
import { NATIVE, type Address, type Claim, type Commitment, type Hex, type Leg, type PlayerChain, type Tournament } from "./tournament";

export type HubAddresses = { chainId: number; hub: Address; engine: Address };
export type OnchainCabinet = {
  cabinetId: bigint;
  processor: Address;
  circuitId: bigint;
  container: Address;
  creator: Address;
  nState: number;
  gateCount: number;
  maxTicks: number;
  tickHz: number;
  siteName: string;
};
export type TokenInfo = { address: Address; symbol: string; decimals: number };
export type TournamentSummary = { t: Tournament; cabinet: OnchainCabinet; entrants: number; commits: number; token: TokenInfo };
export type LeaderRow = { rank: number; claim: Claim };
export type TournamentView = TournamentSummary & {
  timestamp: bigint;
  prizeBps: number[];
  /** revealed claims so far */
  claims: number;
  legs: Leg[];
  /** null until the close: before `end` no score is public, only counts */
  leaderboard: LeaderRow[] | null;
  player: (PlayerChain & { address: Address; seed: number; credit: bigint }) | null;
  /** shared seed, when there is one (seeded and not perPlayerSeed) */
  sharedSeed: number | null;
};

type Call = { target: Address; abi: Abi; fn: string; args?: readonly unknown[] };
export class ChainReadError extends Error {}

const OKB: TokenInfo = { address: NATIVE, symbol: "OKB", decimals: 18 };
const hubCall = (hub: Address, fn: string, ...args: unknown[]): Call => ({ target: hub, abi: hubAbi as Abi, fn, args });

export class ChainReader {
  private tokens = new Map<string, TokenInfo>([[NATIVE, OKB]]);
  private cabinets = new Map<string, OnchainCabinet>();
  private netlists = new Map<string, Hex>();

  constructor(readonly rpc: Rpc, readonly addr: HubAddresses, private readonly onTimestamp: (ts: bigint) => void = () => {}) {}

  /** One eth_call for any number of views. The result's timestamp is the block's the calls ran in. */
  async batch(calls: Call[]): Promise<{ timestamp: bigint; out: unknown[] }> {
    const data = encodeFunctionData({
      abi: multicallAbi,
      functionName: "aggregate3",
      args: [
        [
          { target: MULTICALL3, allowFailure: false, callData: encodeFunctionData({ abi: multicallAbi, functionName: "getCurrentBlockTimestamp" }) },
          ...calls.map((c) => ({
            target: c.target,
            allowFailure: true,
            callData: encodeFunctionData({ abi: c.abi, functionName: c.fn, args: (c.args ?? []) as unknown[] }),
          })),
        ],
      ],
    });
    const ret = await this.rpc.request<Hex>("eth_call", [{ to: MULTICALL3, data }, "latest"]);
    const res = decodeFunctionResult({ abi: multicallAbi, functionName: "aggregate3", data: ret });
    const timestamp = BigInt(res[0]!.returnData);
    const out = calls.map((c, i) => {
      const r = res[i + 1]!;
      if (!r.success || r.returnData === "0x") throw new ChainReadError(`${c.fn} failed`);
      return decodeFunctionResult({ abi: c.abi, functionName: c.fn, data: r.returnData }) as unknown;
    });
    this.onTimestamp(timestamp);
    return { timestamp, out };
  }

  async chainId(): Promise<number> {
    return Number(await this.rpc.request<Hex>("eth_chainId", []));
  }

  private async cabinet(id: bigint): Promise<OnchainCabinet> {
    const k = id.toString();
    const hit = this.cabinets.get(k);
    if (hit) return hit;
    const { out } = await this.batch([{ target: this.addr.engine, abi: engineAbi as Abi, fn: "cabinet", args: [id] }]);
    const c = { ...(out[0] as Omit<OnchainCabinet, "cabinetId">), cabinetId: id };
    this.cabinets.set(k, c);
    return c;
  }

  private async token(address: Address): Promise<TokenInfo> {
    const k = address.toLowerCase();
    const hit = this.tokens.get(k);
    if (hit) return hit;
    const { out } = await this.batch([
      { target: address, abi: erc20Abi as Abi, fn: "decimals" },
      { target: address, abi: erc20Abi as Abi, fn: "symbol" },
    ]);
    const info = { address, decimals: out[0] as number, symbol: out[1] as string };
    this.tokens.set(k, info);
    return info;
  }

  /** The netlist the hub's verifier will run. Compared with the bundled one before a tournament run is played. */
  async netlist(processor: Address, circuitId: bigint): Promise<Hex> {
    const k = `${processor}:${circuitId}`.toLowerCase();
    let n = this.netlists.get(k);
    if (!n) {
      const { out } = await this.batch([{ target: processor, abi: netlistAbi as Abi, fn: "netlist", args: [circuitId] }]);
      n = (out[0] as Hex).toLowerCase() as Hex;
      this.netlists.set(k, n);
    }
    return n;
  }

  /** Newest first. */
  async list(limit = 20): Promise<{ timestamp: bigint; total: number; items: TournamentSummary[] }> {
    const hub = this.addr.hub;
    const first = await this.batch([hubCall(hub, "tournamentCount")]);
    const total = Number(first.out[0] as bigint);
    const ids: bigint[] = [];
    for (let i = total; i >= 1 && ids.length < limit; i--) ids.push(BigInt(i));
    if (!ids.length) return { timestamp: first.timestamp, total, items: [] };
    const { timestamp, out } = await this.batch(
      ids.flatMap((id) => [hubCall(hub, "tournament", id), hubCall(hub, "entrantCount", id), hubCall(hub, "commitCountOf", id)]),
    );
    const items: TournamentSummary[] = [];
    for (let i = 0; i < ids.length; i++) {
      const t = toTournament(ids[i]!, out[i * 3]);
      items.push({
        t,
        entrants: Number(out[i * 3 + 1] as bigint),
        commits: Number(out[i * 3 + 2] as bigint),
        cabinet: await this.cabinet(t.cabinetId),
        token: await this.token(t.token),
      });
    }
    return { timestamp, total, items };
  }

  /** Everything one tournament screen shows. `player` is omitted when no wallet is connected. */
  async view(tid: bigint, player: Address | null): Promise<TournamentView> {
    const hub = this.addr.hub;
    const base = [
      hubCall(hub, "tournament", tid),
      hubCall(hub, "prizeBpsOf", tid),
      hubCall(hub, "entrantCount", tid),
      hubCall(hub, "commitCountOf", tid),
      hubCall(hub, "claimCountOf", tid),
      hubCall(hub, "legsOf", tid),
      hubCall(hub, "seedOf", tid, NATIVE),
    ];
    const mine = player
      ? [
          hubCall(hub, "entered", tid, player),
          hubCall(hub, "commitmentOf", tid, player),
          hubCall(hub, "currentClaimOf", tid, player),
          hubCall(hub, "seedOf", tid, player),
          hubCall(hub, "credit", player),
        ]
      : [];
    const { timestamp, out } = await this.batch([...base, ...mine]);
    const t = toTournament(tid, out[0]);
    const claimId = player ? (out[9] as bigint) : 0n;
    const closed = timestamp > t.end;

    let claim: Claim | null = null;
    let leaderboard: LeaderRow[] | null = null;
    if (closed) {
      const r = await this.batch([
        hubCall(hub, "leaderboard", tid),
        ...(claimId ? [hubCall(hub, "getClaim", claimId)] : []),
      ]);
      const ids = r.out[0] as readonly bigint[];
      if (claimId) claim = toClaim(claimId, r.out[1]);
      const rows = ids.length ? (await this.batch(ids.map((id) => hubCall(hub, "getClaim", id)))).out : [];
      leaderboard = ids.map((id, i) => ({ rank: i + 1, claim: toClaim(id, rows[i]) }));
    }
    return {
      t,
      timestamp,
      prizeBps: [...(out[1] as readonly number[])],
      entrants: Number(out[2] as bigint),
      commits: Number(out[3] as bigint),
      claims: Number(out[4] as bigint),
      legs: (out[5] as readonly Leg[]).map((l) => ({ ...l })),
      sharedSeed: t.seeded && !t.perPlayerSeed ? (out[6] as number) : null,
      leaderboard,
      cabinet: await this.cabinet(t.cabinetId),
      token: await this.token(t.token),
      player: player
        ? {
            address: player,
            entered: out[7] as boolean,
            commitment: { ...(out[8] as Commitment) },
            claimId,
            claim,
            seed: out[10] as number,
            credit: out[11] as bigint,
          }
        : null,
    };
  }

  async commitment(tid: bigint, player: Address): Promise<Commitment> {
    const { out } = await this.batch([hubCall(this.addr.hub, "commitmentOf", tid, player)]);
    return { ...(out[0] as Commitment) };
  }

  async read<T>(fn: string, ...args: unknown[]): Promise<T> {
    const { out } = await this.batch([hubCall(this.addr.hub, fn, ...args)]);
    return out[0] as T;
  }
}

function toTournament(tid: bigint, raw: unknown): Tournament {
  return { ...(raw as Omit<Tournament, "tid">), tid };
}
function toClaim(id: bigint, raw: unknown): Claim {
  const c = raw as Omit<Claim, "id">;
  return { id, tid: c.tid, player: c.player, score: c.score, nTicks: c.nTicks, status: c.status, blockNumber: c.blockNumber, commitSeq: c.commitSeq, bond: c.bond };
}

/** Cab1.seedFor: what TournamentHub.seedOf returns once the tournament is open. */
export function seedFor(t: Pick<Tournament, "tournamentSeed" | "cabinetId" | "perPlayerSeed">, player: Address | null): number {
  const b32 = { type: "bytes32" } as const;
  const u = { type: "uint256" } as const;
  const h =
    t.perPlayerSeed && player
      ? keccak256(encodeAbiParameters([b32, u, { type: "address" }], [t.tournamentSeed, t.cabinetId, player]))
      : keccak256(encodeAbiParameters([b32, u], [t.tournamentSeed, t.cabinetId]));
  return parseInt(h.slice(-4), 16);
}

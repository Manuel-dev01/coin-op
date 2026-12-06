/** Chain access: discovery by view calls, the Claimed event at one exact block, circuits, and the on-chain judge. */
import { buildCircuit, hexToBytes, type Circuit } from "@coin-op/sim";
import { CAB1, decodeOutputs } from "@coin-op/engine/cab1";
import {
  decodeEventLog, encodeEventTopics, encodeFunctionData, keccak256, numberToHex, type Address, type Hex, type PublicClient,
} from "viem";
import { hubAbi, processorAbi, verifierAbi, type Verdict } from "./abi";
import { chunkCount, chunkRange, commitmentOf, zeroState, type Claimed } from "./judge";
import type { RpcPool } from "./rpc";

/** The public RPC silently clamps eth_call to 50M gas (docs/NETLIST.md §5). We never ask for more. */
export const CALL_GAS = 50_000_000n;

/** Data the verification needs is absent or contradicts itself. Never treated as "verified". */
export class DataMissing extends Error {}

export type Tournament = {
  cabinetId: bigint; token: Address; sponsor: Address; creator: Address; platform: Address; pool: bigint; paidOut: bigint;
  start: bigint; end: bigint; revealWindow: number; bond: bigint; perPlayerSeed: boolean; seeded: boolean; finalized: boolean;
  creatorBps: number; platformBps: number; maxTicks: number; tournamentSeed: Hex;
};
export type Claim = {
  tid: bigint; player: Address; score: number; nTicks: number; status: number; blockNumber: bigint; commitSeq: number; bond: bigint; commitment: Hex;
};
export type Round = { processor: Address; circuitId: bigint; nState: number; seed: number; maxTicks: number; nTicks: number; score: number };
export type Leg = { to: Address; amount: bigint; kind: number; claimId: bigint; paid: boolean };
export type ClaimData = { claimId: bigint; claim: Claim; round: Round; event: Claimed };
export type LoadedCircuit = { circuit: Circuit; netlistHash: Hex; gateCount: number };

export type ChainJudgement = { verdict: Verdict; badChunk: number | null; stateAtChunkStart: Hex | null; score: number | null; calls: number; chunksRun: number };

const PAGE = 200n;

export class Chain {
  readonly pc: PublicClient;
  private readonly circuits = new Map<string, LoadedCircuit>();
  private readonly events = new Map<string, Claimed>();
  private verifierAddr?: Address;

  constructor(readonly pool: RpcPool, readonly hub: Address) {
    this.pc = pool.client();
  }

  private view<T>(functionName: string, args: readonly unknown[] = [], pc = this.pc): Promise<T> {
    return pc.readContract({ address: this.hub, abi: hubAbi, functionName, args } as never) as Promise<T>;
  }

  tournamentCount = () => this.view<bigint>("tournamentCount");
  tournament = (tid: bigint) => this.view<Tournament>("tournament", [tid]);
  challengeDeadline = (tid: bigint) => this.view<bigint>("challengeDeadline", [tid]);
  claimCountOf = (tid: bigint) => this.view<bigint>("claimCountOf", [tid]);
  getClaim = (id: bigint) => this.view<Claim>("getClaim", [id]);
  roundOf = (id: bigint) => this.view<Round>("roundOf", [id]);
  legsOf = (tid: bigint) => this.view<readonly Leg[]>("legsOf", [tid]);
  leaderboard = (tid: bigint) => this.view<readonly bigint[]>("leaderboard", [tid]);
  credit = (a: Address) => this.view<bigint>("credit", [a]);
  private engineAddr?: Address;
  /** The CabinetEngine's own OKB float, which pays the container fee on every payout. */
  async engineFloat(): Promise<bigint> {
    this.engineAddr ??= await this.view<Address>("engine");
    return this.pc.getBalance({ address: this.engineAddr });
  }

  async verifier(): Promise<Address> {
    return (this.verifierAddr ??= await this.view<Address>("verifier"));
  }

  async claimIds(tid: bigint): Promise<bigint[]> {
    const total = await this.claimCountOf(tid);
    const ids: bigint[] = [];
    for (let off = 0n; off < total; off += PAGE) ids.push(...(await this.view<readonly bigint[]>("claimIdsOf", [tid, off, PAGE])));
    // Claims are append-only, so fewer ids than the count means a node is behind. Never work on a short list.
    if (BigInt(ids.length) < total) throw new DataMissing(`tournament ${tid}: ${ids.length} claim ids, the hub counts ${total}`);
    return ids;
  }

  async now(): Promise<{ timestamp: bigint; block: bigint }> {
    const b = await this.pc.getBlock({ blockTag: "latest" });
    return { timestamp: b.timestamp, block: b.number };
  }

  /** The claim, its round, and its replay from the `Claimed` event, with every cross-check between them. */
  async claimData(claimId: bigint): Promise<ClaimData> {
    const claim = await this.getClaim(claimId);
    if (claim.status === 0) throw new DataMissing(`claim ${claimId} does not exist`);
    const round = await this.roundOf(claimId);
    const event = await this.claimedEvent(claimId, claim);
    if (round.score !== claim.score || round.nTicks !== claim.nTicks) throw new DataMissing(`claim ${claimId}: getClaim and roundOf disagree`);
    return { claimId, claim, round, event };
  }

  private async claimedEvent(claimId: bigint, claim: Claim): Promise<Claimed> {
    const key = `${claimId}:${claim.commitment}`;
    const cached = this.events.get(key);
    if (cached) return cached;
    const topics = encodeEventTopics({ abi: hubAbi, eventName: "Claimed", args: { claimId } as never });
    const block = numberToHex(claim.blockNumber);
    const problems: string[] = [];
    // A lagging or pruned node answers with an empty list, not an error: ask each endpoint until one has the event.
    for (let i = 0; i < this.pool.size; i++) {
      let logs: { address: Address; data: Hex; topics: [Hex, ...Hex[]] }[];
      try {
        logs = await this.pool.request("eth_getLogs", [{ address: this.hub, topics, fromBlock: block, toBlock: block }], i);
      } catch (e) {
        problems.push((e as Error).message);
        continue;
      }
      for (const l of logs ?? []) {
        if (l.address.toLowerCase() !== this.hub.toLowerCase()) continue;
        let a: { tid: bigint; claimId: bigint; player: Address; score: number; nTicks: number; inputsPacked: Hex; checkpoints: readonly Hex[] };
        try {
          const d = decodeEventLog({ abi: hubAbi, data: l.data, topics: l.topics });
          if (d.eventName !== "Claimed") continue;
          a = d.args as never;
        } catch {
          problems.push("undecodable Claimed event");
          continue;
        }
        if (a.claimId !== claimId) continue;
        if (a.tid !== claim.tid || a.player.toLowerCase() !== claim.player.toLowerCase() || a.score !== claim.score || a.nTicks !== claim.nTicks) {
          problems.push("event fields differ from the stored claim");
          continue;
        }
        if (commitmentOf(a.inputsPacked, a.checkpoints) !== claim.commitment) {
          problems.push("replay and checkpoints do not hash to Claim.commitment");
          continue;
        }
        const ev: Claimed = { score: a.score, nTicks: a.nTicks, inputsPacked: a.inputsPacked, checkpoints: a.checkpoints };
        this.events.set(key, ev);
        if (this.events.size > 6000) this.events.delete(this.events.keys().next().value!);
        return ev;
      }
      problems.push(`no matching Claimed event in block ${claim.blockNumber}`);
    }
    throw new DataMissing(`claim ${claimId}: replay not found (${[...new Set(problems)].join("; ")})`);
  }

  /** Netlist from chain, rebuilt with the simulator and checked against circuitInfo. Flat circuits only. */
  async circuit(processor: Address, circuitId: bigint, nState: number): Promise<LoadedCircuit> {
    const key = `${processor.toLowerCase()}:${circuitId}`;
    const hit = this.circuits.get(key);
    if (hit && hit.circuit.info.nState === nState) return hit;
    const nl = await this.pc.readContract({ address: processor, abi: processorAbi, functionName: "netlist", args: [circuitId] });
    const [nIn, nOut, nSt, gates] = await this.pc.readContract({ address: processor, abi: processorAbi, functionName: "circuitInfo", args: [circuitId] });
    if (nIn !== CAB1.nIn || nOut !== CAB1.nOut) throw new DataMissing(`circuit ${circuitId}: ${nIn}/${nOut} pins is not CAB-1`);
    let circuit: Circuit;
    try {
      // Without a resolver, buildCircuit refuses REF sub-circuits: only flat circuits are verified.
      circuit = buildCircuit(hexToBytes(nl), nIn, nOut);
    } catch (e) {
      throw new DataMissing(`circuit ${processor}#${circuitId}: ${(e as Error).message}`);
    }
    const i = circuit.info;
    if (i.nState !== nSt || i.gateCount !== gates || nSt !== nState)
      throw new DataMissing(`circuit ${processor}#${circuitId}: netlist gives ${i.nState} latches / ${i.gateCount} gates, circuitInfo ${nSt} / ${gates}, round nState ${nState}`);
    const out = { circuit, netlistHash: keccak256(nl), gateCount: gates };
    this.circuits.set(key, out);
    return out;
  }

  runChunkArgs(d: ClaimData, state: Hex, from: number, n: number) {
    return [d.round.processor, d.round.circuitId, state, d.event.inputsPacked, d.round.seed, BigInt(from), BigInt(n)] as const;
  }

  /** One ReplayVerifier.runChunk through eth_call. Splits in half when the node's gas cap is hit. */
  async runChunk(d: ClaimData, state: Hex, from: number, n: number, pc = this.pc): Promise<{ state: Hex; outputs: Hex; overTick: number; calls: number }> {
    const address = await this.verifier();
    try {
      const r = await pc.readContract({ address, abi: verifierAbi, functionName: "runChunk", args: this.runChunkArgs(d, state, from, n), gas: CALL_GAS } as never) as {
        state: Hex; outputs: Hex; overSeen: boolean; overTick: bigint;
      };
      return { state: r.state, outputs: r.outputs, overTick: r.overSeen ? Number(r.overTick) : 0, calls: 1 };
    } catch (e) {
      if (n <= 1 || !looksLikeGasCap(e)) throw e;
      const a = await this.runChunk(d, state, from, n >> 1, pc);
      const b = await this.runChunk(d, a.state, from + (n >> 1), n - (n >> 1), pc);
      return { state: b.state, outputs: b.outputs, overTick: a.overTick || b.overTick, calls: a.calls + b.calls };
    }
  }

  /**
   * judgeChunk for each chunk in [fromChunk, toChunk], on the processor's own step(). Never uses simulator states
   * beyond the given start, so from chunk 0 it is independent of the simulator.
   */
  async judgeChain(d: ClaimData, opts: { fromChunk?: number; startState?: Hex; toChunk?: number; pc?: PublicClient } = {}): Promise<ChainJudgement> {
    const c = d.event;
    const chunks = chunkCount(c.nTicks);
    let state = opts.startState ?? zeroState(d.round.nState);
    let calls = 0;
    let chunksRun = 0;
    let score: number | null = null;
    for (let j = opts.fromChunk ?? 0; j <= (opts.toChunk ?? chunks - 1); j++) {
      const { from, n } = chunkRange(c.nTicks, j);
      const start = state;
      const r = await this.runChunk(d, state, from, n, opts.pc);
      calls += r.calls;
      chunksRun++;
      state = canonicalState(r.state, d.round.nState);
      const bad = (verdict: Verdict): ChainJudgement => ({ verdict, badChunk: j, stateAtChunkStart: start, score, calls, chunksRun });
      const last = j === chunks - 1;
      const out = decodeOutputs(bitsOf(r.outputs, CAB1.nOut));
      if (last) score = out.score;
      if (keccak256(state) !== c.checkpoints[j]!.toLowerCase()) return bad("BadCheckpoint");
      if (r.overTick && r.overTick < c.nTicks) return bad("EarlyOver");
      if (last) {
        if (c.nTicks < d.round.maxTicks && !out.over) return bad("NotOver");
        if (out.score !== d.claim.score) return bad("WrongScore");
      }
    }
    return { verdict: "Holds", badChunk: null, stateAtChunkStart: null, score, calls, chunksRun };
  }

  /** eth_estimateGas of one runChunk (includes the 21k base and calldata). Information for receipts only. */
  async estimateChunk(d: ClaimData, state: Hex, from: number, n: number): Promise<bigint> {
    const data = encodeFunctionData({ abi: verifierAbi, functionName: "runChunk", args: this.runChunkArgs(d, state, from, n) });
    return BigInt(await this.pool.request<Hex>("eth_estimateGas", [{ to: await this.verifier(), data }]));
  }
}

function looksLikeGasCap(e: unknown): boolean {
  let text = "";
  for (let x = e as { message?: string; details?: string; cause?: unknown } | undefined; x; x = x.cause as never) text += ` ${x.message ?? ""} ${x.details ?? ""}`;
  return /out of gas|outofgas|gas cap|gas limit|gas required exceeds|exceeds .*gas/i.test(text);
}

export function bitsOf(hex: Hex, n: number): Uint8Array {
  const b = hexToBytes(hex);
  return Uint8Array.from({ length: n }, (_, i) => ((b[i >> 3] ?? 0) >> (i & 7)) & 1);
}

/** Cab1.canonicalState */
export function canonicalState(hex: Hex, nState: number): Hex {
  const src = hexToBytes(hex);
  const len = Math.ceil(nState / 8);
  let s = "0x";
  for (let i = 0; i < len; i++) {
    let v = src[i] ?? 0;
    if (i === len - 1 && nState & 7) v &= (1 << (nState & 7)) - 1;
    s += v.toString(16).padStart(2, "0");
  }
  return s as Hex;
}

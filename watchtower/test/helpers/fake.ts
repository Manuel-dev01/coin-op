/** MOCK hub for unit tests (no network). step() is the byte-level simulator API; the challenge rules are re-written here from judgeChunk. */
import { hexToBytes, step } from "@coin-op/sim";
import { packInputLog, unpackInputLog } from "@coin-op/engine/replay";
import { encodeInputs } from "@coin-op/engine/cab1";
import type { Run } from "@coin-op/engine/claim";
import { bytesToHex, decodeFunctionData, encodeFunctionResult, keccak256, type Address, type Hex, type TransactionReceipt } from "viem";
import { packBits } from "@coin-op/sim";
import { hubAbi } from "../../src/abi";
import { canonicalState, Chain, type Claim, type ClaimData, type Leg, type LoadedCircuit, type Tournament } from "../../src/chain";
import { commitmentOf } from "../../src/judge";
import { RpcPool } from "../../src/rpc";
import { chips, type Chip } from "./claims";

export const HUB = "0x00000000000000000000000000000000000000aa" as Address;
export const ME = "0x00000000000000000000000000000000000000bb" as Address;

export class FakeChain extends Chain {
  time = 1000n;
  blockNo = 10n;
  t: Tournament;
  claims: { claim: Claim; run: Run; seed: number }[] = [];
  legs: Leg[] = [];
  finalizeCalls = 0;
  challengeCalls = 0;
  /** chunk runs so far */
  runs = 0;
  /** tamper with what the "chain" answers */
  hideEvent = new Set<bigint>();
  outputsHook: ((o: Uint8Array) => void) | null = null;
  floatEmpty = false;
  sent: string[] = [];
  /** hub credit of the watchtower wallet, and the bond each successful challenge adds to it */
  creditWei = 0n;
  bondWon = 0n;

  constructor(readonly chip: Chip, readonly maxTicks = 270) {
    super(new RpcPool({ urls: ["http://127.0.0.1:1"], chainId: 196 }), HUB);
    this.t = {
      cabinetId: 1n, token: HUB, sponsor: HUB, creator: HUB, platform: HUB, pool: 100n, paidOut: 0n, start: 0n, end: 900n, revealWindow: 600, bond: 0n,
      perPlayerSeed: false, seeded: true, finalized: false, creatorBps: 0, platformBps: 0, maxTicks, tournamentSeed: "0x" + "11".repeat(32) as Hex,
    };
    (this as { pc: unknown }).pc = { call: (a: { data: Hex }) => this.call(a.data), estimateGas: async () => 1000n };
  }

  add(run: Run, seed: number): bigint {
    this.claims.push({
      run, seed,
      claim: {
        tid: 1n, player: ME, score: run.score, nTicks: run.nTicks, status: 1, blockNumber: 5n, commitSeq: this.claims.length + 1, bond: 0n,
        commitment: commitmentOf(run.inputsPacked, run.checkpoints),
      },
    });
    return BigInt(this.claims.length);
  }

  private c(id: bigint) {
    return this.claims[Number(id) - 1]!;
  }

  override credit = async () => this.creditWei;
  /** the engine's fee float, as the balance check reads it */
  floatWei = 10n ** 17n;
  override engineFloat = async () => this.floatWei;
  override tournamentCount = async () => 1n;
  override tournament = async () => ({ ...this.t });
  override challengeDeadline = async () => this.t.end + BigInt(this.t.revealWindow) + 1800n;
  override claimCountOf = async () => BigInt(this.claims.length);
  override getClaim = async (id: bigint) => ({ ...this.c(id).claim });
  override legsOf = async () => this.legs.map((l) => ({ ...l }));
  override async claimIds() {
    return this.claims.map((_, i) => BigInt(i + 1));
  }
  override async now() {
    return { timestamp: this.time, block: this.blockNo };
  }
  override async claimData(id: bigint): Promise<ClaimData> {
    if (this.hideEvent.has(id)) throw new Error("replay not found");
    const { claim, run, seed } = this.c(id);
    return {
      claimId: id, claim: { ...claim }, event: run,
      round: { processor: HUB, circuitId: 1n, nState: chips[this.chip].circuit.info.nState, seed, maxTicks: this.maxTicks, nTicks: claim.nTicks, score: claim.score },
    };
  }
  override async circuit(): Promise<LoadedCircuit> {
    const c = chips[this.chip];
    return { circuit: c.circuit, netlistHash: keccak256(c.netlist), gateCount: c.circuit.info.gateCount };
  }
  override async estimateChunk() {
    return 1n;
  }
  override async runChunk(d: ClaimData, state: Hex, from: number, n: number) {
    this.runs++;
    const c = chips[this.chip].circuit;
    const log = unpackInputLog(hexToBytes(d.event.inputsPacked), d.event.nTicks);
    let s = hexToBytes(state);
    let outputs: Uint8Array = new Uint8Array(11);
    let overTick = 0;
    for (let t = from; t < from + n; t++) {
      const r = step(c, s, packBits(t === 0 ? encodeInputs(0, true, d.round.seed) : encodeInputs(log[t - 1]!, false)));
      s = new Uint8Array(r.newState);
      outputs = r.outputs;
      this.outputsHook?.(outputs);
      if (!overTick && t >= 1 && (outputs[10]! >> 2) & 1) overTick = t; // OUT_OVER = bit 82
    }
    return { state: bytesToHex(s), outputs: bytesToHex(outputs), overTick, calls: 1 };
  }

  /** eth_call to the hub: challenge (judged here), finalize, settle, settleLeg. Does not change anything. */
  private async call(data: Hex): Promise<{ data: Hex }> {
    const d = decodeFunctionData({ abi: hubAbi, data });
    if (d.functionName === "challenge") {
      this.challengeCalls++;
      const [id, chunk, state, inputs, cps] = d.args;
      const verdict = await this.judge(id, Number(chunk), state, inputs, cps);
      if (!verdict) throw new Error("ClaimHolds");
      return { data: encodeFunctionResult({ abi: hubAbi, functionName: "challenge", result: verdict }) };
    }
    if (d.functionName === "settleLeg" && this.floatEmpty) throw new Error("FeeTooLow");
    return { data: "0x" };
  }

  private async judge(id: bigint, j: number, state: Hex, inputs: Hex, cps: readonly Hex[]): Promise<number> {
    const d = await this.claimData(id);
    const { claim } = this.c(id);
    if (claim.status !== 1) throw new Error("NotPending");
    if (this.time > (await this.challengeDeadline())) throw new Error("WindowOver");
    if (commitmentOf(inputs, cps) !== claim.commitment) throw new Error("BadCommitment");
    const nSt = d.round.nState;
    const start = j === 0 ? keccak256(canonicalState("0x", nSt)) : cps[j - 1];
    if (keccak256(canonicalState(state, nSt)) !== start) throw new Error("BadStartState");
    const total = claim.nTicks + 1;
    const r = await this.runChunk(d, state, 30 * j, Math.min(30, total - 30 * j));
    if (keccak256(canonicalState(r.state, nSt)) !== cps[j]) return 1;
    if (r.overTick && r.overTick < claim.nTicks) return 2;
    if (j < cps.length - 1) return 0;
    const out = hexToBytes(r.outputs);
    if (claim.nTicks < this.maxTicks && !((out[10]! >> 2) & 1)) return 3;
    return (out[8]! | (out[9]! << 8)) === claim.score ? 0 : 4;
  }

  /** stands in for Sender: applies the transaction to the fake state */
  sender() {
    const chain = this;
    return {
      address: ME,
      balance: async () => 10n ** 18n,
      resume: async () => null,
      send: async (tx: { label: string; data: Hex; gas: bigint }): Promise<TransactionReceipt> => {
        chain.sent.push(tx.label);
        const d = decodeFunctionData({ abi: hubAbi, data: tx.data });
        if (d.functionName === "challenge") (chain.c(d.args[0]).claim.status = 2), (chain.creditWei += chain.bondWon);
        if (d.functionName === "withdraw") chain.creditWei = 0n;
        if (d.functionName === "finalize") {
          chain.finalizeCalls++;
          chain.t.finalized = true;
          chain.legs = [{ to: ME, amount: 100n, kind: 0, claimId: 1n, paid: !chain.floatEmpty }];
        }
        if (d.functionName === "settle") chain.legs = chain.legs.map((l) => ({ ...l, paid: true }));
        return { status: "success", transactionHash: ("0x" + "ab".repeat(32)) as Hex, blockNumber: 11n, gasUsed: 123n, logs: [] } as unknown as TransactionReceipt;
      },
    };
  }
}

export const pack = packInputLog;

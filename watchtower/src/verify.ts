/** Verify one claim twice: on the simulator, and on the processor's own step() through ReplayVerifier.runChunk. */
import type { Verdict } from "./abi";
import { DataMissing, type Chain, type ChainJudgement, type ClaimData, type LoadedCircuit } from "./chain";
import { judgeSim, selfCheck, type Judgement } from "./judge";
import { hostOf } from "./rpc";

/** The judge is a parameter only so that tests can prove a broken one is caught. */
export type Judge = typeof judgeSim;

export type Simulated = { data: ClaimData; circuit: LoadedCircuit; sim: Judgement; simMs: number };
export type Verification = Simulated & {
  status: "verified" | "fraud" | "disagree";
  chain: ChainJudgement;
  chainMs: number;
  atBlock: bigint;
  /** what differed, if anything did */
  note: string | null;
};

export async function simulate(chain: Chain, data: ClaimData, judge: Judge = judgeSim): Promise<Simulated> {
  const circuit = await chain.circuit(data.round.processor, data.round.circuitId, data.round.nState);
  const t0 = performance.now();
  const sim = judge(circuit.circuit, data.event, data.round);
  const simMs = performance.now() - t0;
  const diff = selfCheck(circuit.circuit, data.event, data.round, sim.verdict);
  if (diff) throw new DataMissing(`claim ${data.claimId}: internal inconsistency: ${diff}`);
  return { data, circuit, sim, simMs };
}

/**
 * Second, independent check. `fast` (a claim the simulator already calls bad): re-run only the bad chunk on chain,
 * from the start state whose hash the claim itself commits to. That is exactly what the challenge will do.
 * Otherwise every chunk runs from the zero state, using only states returned by the chain.
 */
export async function verifyOnChain(chain: Chain, s: Simulated, fast: boolean): Promise<Verification> {
  const t0 = performance.now();
  const { block } = await chain.now();
  const same = (c: ChainJudgement) => c.verdict === s.sim.verdict && c.badChunk === s.sim.badChunk;
  const opts =
    fast && s.sim.badChunk !== null ? { fromChunk: s.sim.badChunk, toChunk: s.sim.badChunk, startState: s.sim.stateAtChunkStart! } : {};
  let judged = await chain.judgeChain(s.data, opts);
  let note: string | null = null;
  let agree = same(judged);
  if (!agree) {
    note = `simulator says ${show(s.sim.verdict, s.sim.badChunk)}, the chain says ${show(judged.verdict, judged.badChunk)}`;
    if (s.sim.verdict !== "Holds") {
      // The simulator found fraud. One honest node is enough to go on: a wrong challenge can only revert.
      for (let i = 0; i < chain.pool.size && !agree; i++) {
        const again = await chain.judgeChain(s.data, { ...opts, pc: chain.pool.client(i) }).catch(() => null);
        if (again && same(again)) {
          judged = again;
          agree = true;
          note += `; ${hostOf(chain.pool.eps[i]!.url)} agrees with the simulator`;
        }
      }
    }
  }
  const status = !agree ? "disagree" : s.sim.verdict === "Holds" ? "verified" : "fraud";
  return { ...s, status, chain: judged, chainMs: performance.now() - t0, atBlock: block, note };
}

const show = (v: Verdict, chunk: number | null) => (chunk === null ? v : `${v} in chunk ${chunk}`);

export async function verifyClaim(chain: Chain, claimId: bigint, fast = false, judge: Judge = judgeSim): Promise<Verification> {
  return verifyOnChain(chain, await simulate(chain, await chain.claimData(claimId), judge), fast);
}

/**
 * Differential test: reference simulator vs on-chain eval()/step() on the deployed processor bytecode.
 *
 *   tsx scripts/diff-onchain.ts [--rpc URL] [--n 10000] [--ids 14,12,16] [--seed 1] [--block N] [--out reports/x.json]
 *
 * Point --rpc at an anvil fork (`anvil --fork-url https://rpc.xlayer.tech --fork-block-number N`) for the full
 * 10k-vector runs, and at the public RPC for a live sample. All calls are read-only eth_call.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Address } from "viem";
import { client, CEREBR, loadCircuit, processorAbi } from "./lib/chain.js";
import { bytesToHex, packBits } from "../src/bits.js";
import { evaluate, step, type Circuit } from "../src/circuit.js";

const argv = process.argv.slice(2);
const arg = (k: string, d: string) => {
  const i = argv.indexOf(`--${k}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1]! : d;
};
const rpc = arg("rpc", process.env.XLAYER_RPC || "https://rpc.xlayer.tech");
const N = Number(arg("n", "10000"));
const ids = arg("ids", "14,12,16").split(",").map((s) => BigInt(s));
const cpu = arg("cpu", CEREBR) as Address;
const seed = Number(arg("seed", "1"));
const CONC = Number(arg("conc", "64"));

// Deterministic PRNG (xorshift32) so every run is reproducible from --seed.
let rs = seed >>> 0 || 1;
const rnd = () => ((rs ^= rs << 13), (rs ^= rs >>> 17), (rs ^= rs << 5), rs >>> 0);
const randBits = (n: number) => Array.from({ length: n }, () => rnd() & 1);
const intBits = (v: number, n: number) => Array.from({ length: n }, (_, i) => (v >>> i) & 1);

const pc = client(rpc);
const chainId = await pc.getChainId();
const block = BigInt(arg("block", (await pc.getBlockNumber()).toString()));
console.log(`rpc=${rpc} chainId=${chainId} block=${block} n=${N} seed=${seed}`);

async function pool<T>(items: T[], f: (t: T) => Promise<void>) {
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(CONC, items.length) }, async () => {
      while (i < items.length) await f(items[i++]!);
    }),
  );
}

type Vec = { state: Uint8Array; inputs: Uint8Array; kind: string };
type Mismatch = { kind: string; state: string; inputs: string; sim: [string, string]; chain: [string, string] };

async function chainStep(id: bigint, v: Vec): Promise<[string, string]> {
  return (await pc.readContract({ address: cpu, abi: processorAbi, functionName: "step", args: [id, bytesToHex(v.state), bytesToHex(v.inputs)], blockNumber: block })) as [string, string];
}
async function chainEval(id: bigint, v: Vec): Promise<string> {
  return pc.readContract({ address: cpu, abi: processorAbi, functionName: "eval", args: [id, bytesToHex(v.inputs)], blockNumber: block });
}

async function runCircuit(id: bigint) {
  const { circuit: c } = await loadCircuit(pc, cpu, id);
  const { nIn, nState } = c.info;
  const comb = nState === 0;
  const vecs: Vec[] = [];
  if (nIn + nState <= 16)
    for (let x = 0; x < 1 << (nIn + nState); x++)
      vecs.push({ inputs: packBits(intBits(x, nIn)), state: packBits(intBits(x >>> nIn, nState)), kind: "exhaustive" });
  for (let k = 0; k < N; k++) vecs.push({ inputs: packBits(randBits(nIn)), state: packBits(randBits(nState)), kind: "random" });

  const mism: Mismatch[] = [];
  let ok = 0, evalOk = 0;
  const t0 = Date.now();
  await pool(vecs, async (v) => {
    const sim = step(c, v.state, v.inputs);
    const ch = await chainStep(id, v);
    const s: [string, string] = [bytesToHex(sim.newState), bytesToHex(sim.outputs)];
    if (s[0] === ch[0] && s[1] === ch[1]) ok++;
    else mism.push({ kind: v.kind, state: bytesToHex(v.state), inputs: bytesToHex(v.inputs), sim: s, chain: ch });
    if (comb) {
      const e = await chainEval(id, v);
      if (e === bytesToHex(evaluate(c, v.inputs))) evalOk++;
      else mism.push({ kind: "eval", state: "", inputs: bytesToHex(v.inputs), sim: ["", bytesToHex(evaluate(c, v.inputs))], chain: ["", e] });
    }
  });

  // Sequential trajectories: feed newState back for many ticks (catches state-packing/order bugs).
  let trajOk = 0, trajTicks = 0;
  if (!comb) {
    const T = 100, L = Math.max(1, Math.floor(N / T));
    const trajs = Array.from({ length: L }, () => randBits(T * nIn));
    await pool(trajs, async (bits) => {
      let simS = new Uint8Array(Math.ceil(nState / 8)), chS = bytesToHex(simS);
      for (let t = 0; t < T; t++) {
        const inp = packBits(bits.slice(t * nIn, (t + 1) * nIn));
        const sim = step(c, simS, inp);
        const ch = (await pc.readContract({ address: cpu, abi: processorAbi, functionName: "step", args: [id, chS as `0x${string}`, bytesToHex(inp)], blockNumber: block })) as [string, string];
        trajTicks++;
        if (bytesToHex(sim.newState) === ch[0] && bytesToHex(sim.outputs) === ch[1]) trajOk++;
        else {
          mism.push({ kind: `trajectory@${t}`, state: chS, inputs: bytesToHex(inp), sim: [bytesToHex(sim.newState), bytesToHex(sim.outputs)], chain: ch });
          break;
        }
        simS = sim.newState;
        chS = ch[0];
      }
    });
  }
  const r = {
    id: id.toString(),
    info: c.info,
    stepVectors: vecs.length,
    stepMatches: ok,
    evalVectors: comb ? vecs.length : 0,
    evalMatches: evalOk,
    trajectoryTicks: trajTicks,
    trajectoryMatches: trajOk,
    mismatches: mism.length,
    firstMismatches: mism.slice(0, 10),
    seconds: (Date.now() - t0) / 1000,
  };
  console.log(
    `#${id} step ${ok}/${vecs.length}` + (comb ? ` eval ${evalOk}/${vecs.length}` : ` traj ${trajOk}/${trajTicks}`) + ` mismatches=${mism.length} (${r.seconds}s)`,
  );
  for (const m of r.firstMismatches.slice(0, 3)) console.log("  ", m);
  return r;
}

const results = [];
for (const id of ids) results.push(await runCircuit(id));
const report = { rpc, chainId, block: block.toString(), processor: cpu, seed, n: N, at: new Date().toISOString(), results };
const out = arg("out", "");
if (out) {
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(report, null, 2) + "\n");
  console.log(`report -> ${out}`);
}
const bad = results.reduce((a, r) => a + r.mismatches, 0);
process.exit(bad ? 1 : 0);
export type { Circuit };

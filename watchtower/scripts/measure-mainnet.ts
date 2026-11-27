/**
 * Read-only measurement on X Layer mainnet, before our contracts are deployed there: runChunk for the two real chips
 * (circuits #3 and #4) through eth_call and eth_estimateGas, with the ReplayVerifier's compiled code supplied as a state
 * override. Sends nothing. Also looks for the largest transactions of recent blocks (is there a per-transaction gas cap?).
 *   npx tsx --tsconfig tsconfig.json scripts/measure-mainnet.ts [rpcUrl]
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { decodeFunctionResult, encodeFunctionData, keccak256, type Address, type Hex } from "viem";
import { buildRun } from "@coin-op/engine/claim";
import { verifierAbi } from "../src/abi";
import { canonicalState, CALL_GAS } from "../src/chain";
import { zeroState } from "../src/judge";
import { RpcPool } from "../src/rpc";
import { chips } from "../test/helpers/claims";
import { unpackInputLog } from "@coin-op/engine/replay";
import { hexToBytes } from "@coin-op/sim";

const pool = new RpcPool({ urls: [process.argv[2] ?? "https://rpc.xlayer.tech"], chainId: 196, rps: 4 });
const code = JSON.parse(readFileSync(fileURLToPath(new URL("../.cache/forge-out/ReplayVerifier.sol/ReplayVerifier.json", import.meta.url)), "utf8")).deployedBytecode.object as Hex;
const V = "0x00000000000000000000000000000000c01109fe" as Address;
const PROCESSOR = "0xf51fb89babe6280b6a6Dc698e38B34909076DC2E" as Address;
const override = { [V]: { code } };

console.log("block", Number(await pool.request<Hex>("eth_blockNumber", [])));
for (const [chip, id] of [["carry", 3n], ["bitrain", 4n]] as const) {
  // the fixture's recorded bot round (270 ticks, all 10 chunks), from contracts/test/fixtures/cab-*.json
  const fx = chips[chip].rounds[0]!;
  const seed = fx.seed;
  const run = buildRun(chips[chip].circuit, 270, seed, unpackInputLog(hexToBytes(fx.replay), fx.nTicks));
  const nState = chips[chip].circuit.info.nState;
  let state = zeroState(nState);
  let ok = 0;
  let gas = 0n;
  const each: string[] = [];
  const t0 = Date.now();
  let callMs = 0;
  for (let j = 0; j < run.checkpoints.length; j++) {
    const n = Math.min(30, run.nTicks + 1 - 30 * j);
    const data = encodeFunctionData({ abi: verifierAbi, functionName: "runChunk", args: [PROCESSOR, id, state, run.inputsPacked, seed, BigInt(30 * j), BigInt(n)] });
    const c0 = Date.now();
    const ret = await pool.request<Hex>("eth_call", [{ to: V, data, gas: `0x${CALL_GAS.toString(16)}` }, "latest", override]);
    callMs += Date.now() - c0;
    const est = await pool.request<Hex>("eth_estimateGas", [{ to: V, data }, "latest", override]).catch((e) => (console.log(`  estimate failed: ${e.message}`), "0x0" as Hex));
    gas += BigInt(est);
    each.push(BigInt(est).toString());
    const r = decodeFunctionResult({ abi: verifierAbi, functionName: "runChunk", data: ret });
    state = canonicalState(r.state, nState);
    if (keccak256(state) === run.checkpoints[j]) ok++;
  }
  console.log(`${chip} #${id}: ${run.nTicks} ticks, score ${run.score}; ${ok}/${run.checkpoints.length} chunk states equal the simulator's; eth_call ${callMs} ms in total, wall ${Date.now() - t0} ms; gas per chunk ${each.join(", ")}; total ${gas}`);
}

let max = { gas: 0, used: 0, hash: "" };
const head = Number(await pool.request<Hex>("eth_blockNumber", []));
const N = Number(process.env.SCAN ?? 30);
for (let b = head - N; b < head; b++) {
  const block = await pool.request<{ transactions: { gas: Hex; hash: string; type: Hex; from: string }[] }>("eth_getBlockByNumber", [`0x${b.toString(16)}`, true]);
  for (const t of block.transactions) if (t.type !== "0x7e" && Number(t.gas) > max.gas) max = { gas: Number(t.gas), used: 0, hash: t.hash };
}
console.log(`largest gas limit of a user transaction in the last ${N} blocks: ${max.gas} (${max.hash}); 2^24 = ${2 ** 24}`);

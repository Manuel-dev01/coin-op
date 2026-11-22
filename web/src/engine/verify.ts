/**
 * "Verify it yourself": read a circuit straight from the X Layer processor (read-only eth_call, no wallet,
 * no keys), rebuild it with the in-browser simulator, then run a short trajectory of step() calls on chain and
 * locally and compare every newState/outputs pair. Loaded lazily so viem stays out of the main bundle.
 * Only viem's ABI codec and keccak are used; the JSON-RPC eth_call goes through fetch (keeps the chunk small).
 */
import { decodeFunctionResult, encodeFunctionData, keccak256, parseAbi, type Address, type Hex } from "viem";
import { buildCircuit, bytesToHex, hexToBytes, OP_REF, decodeNetlist, step } from "@coin-op/sim";

export const processorAbi = parseAbi([
  "function step(uint256 id, bytes state, bytes inputs) view returns (bytes, bytes)",
  "function netlist(uint256 id) view returns (bytes)",
  "function circuitInfo(uint256 id) view returns (uint32 nIn, uint32 nOut, uint32 nState, uint32 gateCount)",
]);

export type VerifyStep = {
  tick: number;
  state: `0x${string}`;
  inputs: `0x${string}`;
  sim: [`0x${string}`, `0x${string}`];
  chain: [`0x${string}`, `0x${string}`];
  match: boolean;
};

export type VerifyReport = {
  rpc: string;
  chainId: number;
  block: bigint;
  processor: Address;
  circuitId: bigint;
  netlistBytes: number;
  netlistHash: `0x${string}`;
  chainInfo: { nIn: number; nOut: number; nState: number; gateCount: number };
  simInfo: { nIn: number; nOut: number; nState: number; gateCount: number };
  infoMatch: boolean;
  steps: VerifyStep[];
  allMatch: boolean;
};

export type VerifyProgress = (msg: string, partial?: Partial<VerifyReport>) => void;

/** Inputs come from crypto.getRandomValues so every visitor checks a different trajectory. */
export async function verifyCircuitOnchain(opts: {
  rpc: string;
  processor: Address;
  circuitId: bigint;
  steps: number;
  onProgress?: VerifyProgress;
  /** delay between step calls; the public RPC rate-limits to a few requests per second per IP */
  delayMs?: number;
}): Promise<VerifyReport> {
  const p = opts.onProgress ?? (() => {});
  const rpc = jsonRpc(opts.rpc);
  const chainId = Number(await rpc<Hex>("eth_chainId", []));
  const blockHex = await rpc<Hex>("eth_blockNumber", []);
  const block = BigInt(blockHex);
  p(`block ${block}`);
  const call = async <F extends "netlist" | "circuitInfo" | "step">(functionName: F, args: readonly unknown[]) => {
    const data = encodeFunctionData({ abi: processorAbi, functionName, args } as never);
    const ret = await rpc<Hex>("eth_call", [{ to: opts.processor, data }, blockHex]);
    return decodeFunctionResult({ abi: processorAbi, functionName, data: ret } as never) as unknown;
  };
  const nl = (await call("netlist", [opts.circuitId])) as Hex;
  const info = (await call("circuitInfo", [opts.circuitId])) as readonly [number, number, number, number];
  const chainInfo = { nIn: info[0], nOut: info[1], nState: info[2], gateCount: info[3] };
  const bytes = hexToBytes(nl);
  if (decodeNetlist(bytes, chainInfo.nIn).some((e) => e.op === OP_REF))
    throw new Error("circuit uses REF sub-circuits; this panel only verifies flat circuits");
  const c = buildCircuit(bytes, chainInfo.nIn, chainInfo.nOut);
  const simInfo = { ...c.info };
  const infoMatch =
    simInfo.nIn === chainInfo.nIn && simInfo.nOut === chainInfo.nOut && simInfo.nState === chainInfo.nState && simInfo.gateCount === chainInfo.gateCount;
  const base = { rpc: opts.rpc, chainId, block, processor: opts.processor, circuitId: opts.circuitId, netlistBytes: bytes.length, netlistHash: keccak256(nl), chainInfo, simInfo, infoMatch };
  p(`netlist ${bytes.length} bytes`, base);

  const steps: VerifyStep[] = [];
  let state: Uint8Array<ArrayBufferLike> = new Uint8Array(Math.ceil(c.info.nState / 8));
  for (let t = 0; t < opts.steps; t++) {
    const inputs = new Uint8Array(Math.ceil(c.info.nIn / 8));
    crypto.getRandomValues(inputs);
    if (c.info.nIn % 8) inputs[inputs.length - 1]! &= (1 << (c.info.nIn % 8)) - 1;
    const sim = step(c, state, inputs);
    const ch = (await call("step", [opts.circuitId, bytesToHex(state), bytesToHex(inputs)])) as readonly [Hex, Hex];
    const s: [`0x${string}`, `0x${string}`] = [bytesToHex(sim.newState), bytesToHex(sim.outputs)];
    const chain: [`0x${string}`, `0x${string}`] = [ch[0].toLowerCase() as `0x${string}`, ch[1].toLowerCase() as `0x${string}`];
    const row = { tick: t, state: bytesToHex(state), inputs: bytesToHex(inputs), sim: s, chain, match: s[0] === chain[0] && s[1] === chain[1] };
    steps.push(row);
    p(`step ${t + 1}/${opts.steps}`, { ...base, steps: [...steps] });
    // Follow the chain's state so a divergence cannot hide behind the simulator's own trajectory.
    state = hexToBytes(chain[0]);
    if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
  }
  return { ...base, steps, allMatch: infoMatch && steps.every((s) => s.match) };
}

/** Minimal JSON-RPC over fetch with retry on HTTP 429/5xx (the public RPC rate-limits per IP). */
function jsonRpc(url: string) {
  let id = 0;
  return async function rpc<T>(method: string, params: unknown[]): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
      });
      if ((res.status === 429 || res.status >= 500) && attempt < 4) {
        await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
        continue;
      }
      if (!res.ok) throw new Error(`${method}: HTTP ${res.status}`);
      const j = (await res.json()) as { result?: T; error?: { message: string } };
      if (j.error) throw new Error(`${method}: ${j.error.message}`);
      return j.result as T;
    }
  };
}

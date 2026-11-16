/** Read-only chain access for the simulator's differential tests. No keys involved. */
import { createPublicClient, http, parseAbi, type Address, type PublicClient } from "viem";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildCircuit, type Circuit, type CircuitInfo } from "../../src/circuit.js";
import { decodeNetlist, OP_REF } from "../../src/netlist.js";
import { bytesToHex, hexToBytes } from "../../src/bits.js";

export const CEREBR = "0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF" as const;

export const processorAbi = parseAbi([
  "function eval(uint256 id, bytes inputs) view returns (bytes)",
  "function step(uint256 id, bytes state, bytes inputs) view returns (bytes, bytes)",
  "function netlist(uint256 id) view returns (bytes)",
  "function circuitInfo(uint256 id) view returns (uint32 nIn, uint32 nOut, uint32 nState, uint32 gateCount)",
  "function nextId() view returns (uint256)",
]);

export function client(rpc = process.env.XLAYER_RPC || "https://rpc.xlayer.tech"): PublicClient {
  return createPublicClient({ transport: http(rpc, { batch: { batchSize: 50 }, retryCount: 5, retryDelay: 400 }) });
}

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "fixtures");

export type Fixture = { cpu: Address; id: string; info: CircuitInfo; netlist: `0x${string}`; block: string };

function fixturePath(cpu: string, id: bigint) {
  return join(FIXTURES, `${cpu.toLowerCase()}-${id}.json`);
}

export async function fetchFixture(pc: PublicClient, cpu: Address, id: bigint, refresh = false): Promise<Fixture> {
  const path = fixturePath(cpu, id);
  if (!refresh && existsSync(path)) return JSON.parse(readFileSync(path, "utf8"));
  const block = await pc.getBlockNumber();
  const [nl, info] = await Promise.all([
    pc.readContract({ address: cpu, abi: processorAbi, functionName: "netlist", args: [id], blockNumber: block }),
    pc.readContract({ address: cpu, abi: processorAbi, functionName: "circuitInfo", args: [id], blockNumber: block }),
  ]);
  const fx: Fixture = {
    cpu,
    id: id.toString(),
    info: { nIn: info[0], nOut: info[1], nState: info[2], gateCount: info[3] },
    netlist: nl,
    block: block.toString(),
  };
  mkdirSync(FIXTURES, { recursive: true });
  writeFileSync(path, JSON.stringify(fx, null, 2) + "\n");
  return fx;
}

/** Load a circuit and, recursively, every REF target it uses (fixtures cached on disk). */
export async function loadCircuit(pc: PublicClient, cpu: Address, id: bigint): Promise<{ circuit: Circuit; fixtures: Fixture[] }> {
  const fixtures = new Map<string, Fixture>();
  const visit = async (c: Address, i: bigint) => {
    const key = `${c.toLowerCase()}-${i}`;
    if (fixtures.has(key)) return;
    const fx = await fetchFixture(pc, c, i);
    fixtures.set(key, fx);
    for (const e of decodeNetlist(hexToBytes(fx.netlist), fx.info.nIn)) if (e.op === OP_REF) await visit(e.cpu, e.id);
  };
  await visit(cpu, id);
  const built = new Map<string, Circuit>();
  const resolve = (c: `0x${string}`, i: bigint): Circuit => {
    const key = `${c.toLowerCase()}-${i}`;
    const hit = built.get(key);
    if (hit) return hit;
    const fx = fixtures.get(key);
    if (!fx) throw new Error(`missing fixture ${key}`);
    const circ = buildCircuit(hexToBytes(fx.netlist), fx.info.nIn, fx.info.nOut, resolve);
    built.set(key, circ);
    return circ;
  };
  return { circuit: resolve(cpu, id), fixtures: [...fixtures.values()] };
}

export { bytesToHex, hexToBytes };

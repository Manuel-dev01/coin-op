/**
 * Rebuild the on-chain cabinets from source. Compiles circuits/carry/carry.v and circuits/bitrain/bitrain.v with
 * Yosys/ABC (WebAssembly, no install) and our cell mapper, then compares the bytes with processor.netlist(id) on
 * X Layer mainnet. Read-only: no key, sends nothing. Exit code 0 when every cabinet matches byte for byte.
 *   pnpm -C compiler exec tsx scripts/rebuild-onchain.ts
 */
import { createPublicClient, http, keccak256, parseAbi, type Hex } from "viem";
import { bytesToHex } from "../../sim/src/bits.js";
import { compileVerilog } from "../src/synth.js";
import { CABINETS, cabSource } from "../test/cabinets.js";

const PROCESSOR = "0xf51fb89babe6280b6a6Dc698e38B34909076DC2E";
const CIRCUIT_ID: Record<string, bigint> = { carry: 3n, bitrain: 4n };
const abi = parseAbi(["function netlist(uint256 id) view returns (bytes)"]);
const pc = createPublicClient({ transport: http(process.env.XLAYER_RPC ?? "https://rpc.xlayer.tech") });
const block = await pc.getBlockNumber();
console.log(`X Layer block ${block}, processor ${PROCESSOR}`);

let bad = 0;
for (const cab of CABINETS) {
  const id = CIRCUIT_ID[cab.top];
  if (id === undefined) continue;
  const c = await compileVerilog(cabSource(cab), cab.top);
  const built = bytesToHex(c.netlist).toLowerCase() as Hex;
  const chain = ((await pc.readContract({ address: PROCESSOR, abi, functionName: "netlist", args: [id], blockNumber: block })) as Hex).toLowerCase() as Hex;
  const ok = built === chain;
  if (!ok) bad++;
  console.log(
    `${cab.file} -> circuit #${id}: built ${(built.length - 2) / 2} B ${keccak256(built)} · chain ${(chain.length - 2) / 2} B ${keccak256(chain)} · ${ok ? "MATCH" : "DIFFERENT"}`,
  );
}
console.log(bad ? `${bad} cabinet(s) differ` : "every cabinet on chain is exactly what this source compiles to");
process.exit(bad ? 1 : 0);

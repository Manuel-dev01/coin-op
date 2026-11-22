/**
 * S2 exit check on mainnet: for the COIN-OP processor's spike circuits, compare circuitInfo/netlist with the compiled
 * values and every recorded step row (contracts/test/fixtures/s2-spikes.json, produced by the sim) with on-chain step().
 *   tsx scripts/verify-s2.ts [--out reports/s2-mainnet.json]
 * Read-only eth_call.
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { Address, Hex } from "viem";
import { client, processorAbi } from "./lib/chain.js";
import { buildCircuit, bytesToHex, hexToBytes, step } from "../src/index.js";

const PROC = (process.env.COINOP_PROCESSOR || "0xf51fb89babe6280b6a6Dc698e38B34909076DC2E") as Address;
const fx = JSON.parse(readFileSync(new URL("../../contracts/test/fixtures/s2-spikes.json", import.meta.url), "utf8"));
const ids: Record<string, bigint> = { counter4: 1n, lfsr16: 2n };
const pc = client();
const block = await pc.getBlockNumber();
const out: Record<string, unknown> = { processor: PROC, block: block.toString(), at: new Date().toISOString() };
let bad = 0;

for (const [name, id] of Object.entries(ids)) {
  const f = fx[name];
  const [nl, info] = await Promise.all([
    pc.readContract({ address: PROC, abi: processorAbi, functionName: "netlist", args: [id], blockNumber: block }),
    pc.readContract({ address: PROC, abi: processorAbi, functionName: "circuitInfo", args: [id], blockNumber: block }),
  ]);
  const netlistOk = nl.toLowerCase() === f.netlist.toLowerCase();
  const infoOk = info[0] === f.nIn && info[1] === f.nOut && info[2] === f.nState && info[3] === f.gates;
  const circ = buildCircuit(hexToBytes(f.netlist), f.nIn, f.nOut);
  let rowsOk = 0, simOk = 0;
  for (const row of f.steps) {
    const ch = (await pc.readContract({ address: PROC, abi: processorAbi, functionName: "step", args: [id, row.state as Hex, row.inputs as Hex], blockNumber: block })) as [string, string];
    if (ch[0] === row.newState && ch[1] === row.outputs) rowsOk++;
    const s = step(circ, hexToBytes(row.state), hexToBytes(row.inputs));
    if (bytesToHex(s.newState) === ch[0] && bytesToHex(s.outputs) === ch[1]) simOk++;
  }
  // Multi-tick round trip: feed on-chain newState back for 40 ticks and compare with the sim at each tick.
  let chS = bytesToHex(new Uint8Array(Math.ceil(f.nState / 8))), simS = hexToBytes(chS), tripOk = 0;
  const inp = hexToBytes(f.steps[1]?.inputs ?? f.steps[0].inputs);
  for (let t = 0; t < 40; t++) {
    const ch = (await pc.readContract({ address: PROC, abi: processorAbi, functionName: "step", args: [id, chS as Hex, bytesToHex(inp)], blockNumber: block })) as [string, string];
    const s = step(circ, simS, inp);
    if (bytesToHex(s.newState) === ch[0] && bytesToHex(s.outputs) === ch[1]) tripOk++;
    chS = ch[0];
    simS = s.newState;
  }
  const r = { id: id.toString(), info: { nIn: info[0], nOut: info[1], nState: info[2], gateCount: info[3] }, netlistOk, infoOk, rows: f.steps.length, rowsOk, simOk, roundTripTicks: 40, roundTripOk: tripOk };
  out[name] = r;
  if (!netlistOk || !infoOk || rowsOk !== f.steps.length || simOk !== f.steps.length || tripOk !== 40) bad++;
  console.log(name, JSON.stringify(r));
}
const o = process.argv.indexOf("--out");
if (o > 0) {
  const p = process.argv[o + 1]!;
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify(out, null, 2) + "\n");
  console.log("report ->", p);
}
process.exit(bad ? 1 : 0);

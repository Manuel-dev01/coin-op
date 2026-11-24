/**
 * Mainnet check of the taped-out cabinets (read-only): netlist, circuitInfo, owner, recorded rows and a chained run
 * against the simulator.   tsx scripts/verify-cabinets.ts [--rows 40] [--ticks 60] [--out reports/x.json]
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { parseAbi, type Address, type Hex } from "viem";
import { client, processorAbi } from "./lib/chain.js";
import { buildCircuit, bytesToHex, hexToBytes, packBits, step } from "../src/index.js";

const arg = (k: string, d: string) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1]! : d;
};
const ROWS = Number(arg("rows", "40")), TICKS = Number(arg("ticks", "60"));
const P = "0xf51fb89babe6280b6a6Dc698e38B34909076DC2E" as Address;
const ownerAbi = parseAbi(["function ownerOf(uint256) view returns (address)"]);
const pc = client();
const block = await pc.getBlockNumber();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function chainStep(id: bigint, s: Hex, i: Hex) {
  await sleep(200); // public RPC: about 7 req/s
  return (await pc.readContract({ address: P, abi: processorAbi, functionName: "step", args: [id, s, i], blockNumber: block })) as [Hex, Hex];
}
let bad = 0;
const results = [];
for (const [name, id] of [["carry", 3n], ["bitrain", 4n]] as const) {
  const f = JSON.parse(readFileSync(new URL(`../../contracts/test/fixtures/cab-${name}.json`, import.meta.url), "utf8"));
  const c = buildCircuit(hexToBytes(f.netlist), f.nIn, f.nOut);
  const nl = await pc.readContract({ address: P, abi: processorAbi, functionName: "netlist", args: [id], blockNumber: block });
  const info = await pc.readContract({ address: P, abi: processorAbi, functionName: "circuitInfo", args: [id], blockNumber: block });
  const owner = await pc.readContract({ address: P, abi: ownerAbi, functionName: "ownerOf", args: [id], blockNumber: block });
  const netlistOk = nl === f.netlist;
  const infoOk = info.join() === [f.nIn, f.nOut, f.nState, f.gates].join();
  let rowsOk = 0;
  for (let k = 0; k < ROWS; k++) {
    const i = Math.floor((k * f.nRows) / ROWS); // spread over the fixture
    const [ns, out] = await chainStep(id, f.states[i], f.inputs[i]);
    if (ns === f.newStates[i] && out === f.outputs[i]) rowsOk++;
  }
  let s: Uint8Array = new Uint8Array(Math.ceil(f.nState / 8)), chS: Hex = bytesToHex(s), ticksOk = 0, x = 7;
  for (let t = 0; t < TICKS; t++) {
    x = (x * 1103515245 + 12345) >>> 0;
    const bits = Array.from({ length: 21 }, (_, b) => (t === 0 ? (b === 4 ? 1 : b > 4 ? (0xace1 >> (b - 5)) & 1 : 0) : b < 4 ? (x >> (16 + b)) & 1 : 0));
    const inp = packBits(bits);
    const r = step(c, s, inp);
    const [ns, out] = await chainStep(id, chS, bytesToHex(inp));
    if (ns === bytesToHex(r.newState) && out === bytesToHex(r.outputs)) ticksOk++;
    s = r.newState;
    chS = ns;
  }
  const r = { name, id: id.toString(), owner, gates: info[3], netlistOk, infoOk, rows: ROWS, rowsOk, ticks: TICKS, ticksOk };
  if (!netlistOk || !infoOk || rowsOk !== ROWS || ticksOk !== TICKS) bad++;
  results.push(r);
  console.log(JSON.stringify(r));
}
const o = arg("out", "");
if (o) {
  mkdirSync(dirname(o), { recursive: true });
  writeFileSync(o, JSON.stringify({ processor: P, block: block.toString(), at: new Date().toISOString(), results }, null, 2) + "\n");
}
process.exit(bad ? 1 : 0);

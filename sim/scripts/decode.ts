/** Print a decoded netlist: `pnpm --filter @coin-op/sim exec tsx scripts/decode.ts <id> [cpu]` */
import { client, CEREBR, loadCircuit } from "./lib/chain.js";
import type { Address } from "viem";

const args = process.argv.slice(2).filter((a) => !a.startsWith("-"));
const id = BigInt(args[0] ?? "14");
const cpu = (args[1] ?? CEREBR) as Address;
const { circuit, fixtures } = await loadCircuit(client(), cpu, id);
const top = fixtures[0]!;
const ops = { nand: 0, latch: 0, ref: 0 };
for (const e of circuit.elements) ops[(["nand", "latch", "ref"] as const)[e.op]]++;
console.log(`${cpu}#${id} block=${top.block} bytes=${(top.netlist.length - 2) / 2}`);
console.log(`chain circuitInfo:`, top.info);
console.log(`sim: nState=${circuit.info.nState} gateCount=${circuit.info.gateCount} elements=${circuit.elements.length} signals=${circuit.nSignals}`, ops);
if (process.argv.includes("-v"))
  for (const e of circuit.elements)
    console.log(
      e.op === 0 ? `s${e.out} = NAND(s${e.a}, s${e.b})` : e.op === 1 ? `s${e.out} = LATCH(d=s${e.d})` : `s${e.out}..s${e.out + e.nOut - 1} = REF ${e.cpu}#${e.id}(${e.ins.map((x) => "s" + x).join(",")})`,
    );
for (const f of fixtures.slice(1)) console.log(`  ref target ${f.cpu}#${f.id}:`, f.info);

#!/usr/bin/env node
/**
 * coinop build <file.v> [more.v ...] --top <name> [--clock clk] [--out out.json] [--json]
 *
 * Synthesises Verilog with YoWASP Yosys, maps it to TapeOut cells and prints the gate report.
 * --out writes { netlist, nIn, nOut, nState, gateCount, ioMap, ... } as JSON (netlist as 0x hex).
 * Run: npx tsx compiler/src/cli.ts build circuits/lib/counter.v --top counter
 */
import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { bytesToHex } from "../../sim/src/bits.js";
import { compileVerilog } from "./synth.js";
import { formatReport, gasReport } from "./report.js";
import { YosysError } from "./yosys.js";

function usage(): never {
  console.error("usage: coinop build <file.v> [more.v ...] --top <name> [--clock clk] [--out out.json] [--json]");
  process.exit(2);
}

async function main(argv: string[]) {
  const [cmd, ...rest] = argv;
  if (cmd !== "build") usage();
  const files: string[] = [];
  let top: string | undefined;
  let clock: string | undefined;
  let out: string | undefined;
  let json = false;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!;
    if (a === "--top") top = rest[++i];
    else if (a === "--clock") clock = rest[++i];
    else if (a === "--out") out = rest[++i];
    else if (a === "--json") json = true;
    else if (a.startsWith("--")) usage();
    else files.push(a);
  }
  if (!files.length || !top) usage();
  const sources = files.map((f) => ({ name: basename(f), text: readFileSync(f, "utf8") }));
  const c = await compileVerilog(sources, top, { clock });
  const artifact = {
    top,
    yosys: c.yosysVersion,
    netlist: bytesToHex(c.netlist),
    nIn: c.nIn,
    nOut: c.nOut,
    nState: c.nState,
    gateCount: c.gateCount,
    nNand: c.nNand,
    nLatch: c.nLatch,
    bytes: c.bytes,
    gas: gasReport(c),
    ioMap: c.ioMap,
    warnings: c.warnings,
  };
  if (out) writeFileSync(out, JSON.stringify(artifact, null, 2) + "\n");
  if (json) console.log(JSON.stringify(artifact, null, 2));
  else console.log(formatReport(top, c) + (out ? `\nwrote        ${out}` : ""));
}

main(process.argv.slice(2)).catch((e) => {
  if (e instanceof YosysError) console.error(e.message + "\n--- yosys log (tail) ---\n" + e.log.split("\n").slice(-30).join("\n"));
  else console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});

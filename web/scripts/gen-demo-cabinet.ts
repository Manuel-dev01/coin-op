/** Regenerate web/src/cabinets/demo-dot.json (MOCK/DEMO cabinet).  pnpm --filter @coin-op/web gen:demo */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { bytesToHex } from "../../sim/src/index.js";
import { buildDemoDot, DEMO_META } from "./demo-dot.js";

const built = buildDemoDot();
const json = {
  ...DEMO_META,
  netlistHex: bytesToHex(built.netlist),
  nIn: built.nIn,
  nOut: built.nOut,
  stats: { cells: built.gates, latches: built.nState, nands: built.gates - built.nState },
};
const out = fileURLToPath(new URL("../src/cabinets/demo-dot.json", import.meta.url));
writeFileSync(out, JSON.stringify(json, null, 2) + "\n");
console.log(`wrote ${out}: ${built.gates} cells (${built.nState} LATCH), ${built.netlist.length} netlist bytes`);

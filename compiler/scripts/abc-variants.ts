/**
 * Dev experiment: combinational cell count ($_NAND_ + $_NOT_, before our tail) for several ABC recipes.
 * "u_*" re-reads a unit-cost genlib (NOT and NAND both cost 1, matching on-chain gas) inside ABC.
 * Used to pick the 3x `abc -g NAND` in src/synth.ts.   npx tsx scripts/abc-variants.ts
 */
import { readFileSync } from "node:fs";
import { yosys, fileText } from "../src/yosys.js";

const GENLIB = `GATE ZERO 1 Y=CONST0;
GATE ONE 1 Y=CONST1;
GATE BUF 1 Y=A; PIN * NONINV 1 999 1 0 1 0
GATE NOT 1 Y=!A; PIN * INV 1 999 1 0 1 0
GATE NAND 1 Y=!(A*B); PIN * INV 1 999 1 0 1 0
`;
const G = "abc -g NAND -script +read_library,/u.genlib;";
const abcN = (n: number) => Array(n).fill("abc -g NAND").join("; ");
const variants: Record<string, string> = {
  g_x1: abcN(1),
  g_x2: abcN(2),
  g_x3: abcN(3),
  g_x4: abcN(4),
  g_x6: abcN(6),
  u_dc2: G + "strash;dc2;dch,-f;map,-a;topo",
  u_full: G + "strash;ifraig;scorr;dc2;dretime;strash;dch,-f;map,-a;topo",
  gx3_udc2: abcN(3) + "; " + G + "strash;dc2;dch,-f;map,-a;topo",
};
for (const t of ["counter", "lfsr16", "score"]) {
  const row: string[] = [t];
  for (const [k, v] of Object.entries(variants)) {
    try {
      const r = await yosys(
        { [`${t}.v`]: readFileSync(new URL(`../../circuits/lib/${t}.v`, import.meta.url), "utf8"), "u.genlib": GENLIB },
        `read_verilog ${t}.v\nsynth -flatten -top ${t}\ndfflegalize -cell $_DFF_P_ 01\n${v}\nopt_clean\ntee -q -o s.txt stat\n`,
        { quiet: true },
      );
      const s = fileText(r.files, "s.txt");
      const tot = [...s.matchAll(/^\s+(\$_NAND_|\$_NOT_)\s+(\d+)\s*$/gm)].reduce((a, m) => a + Number(m[2]), 0);
      row.push(`${k}:${tot}`);
    } catch (e) {
      row.push(`${k}:ERR ${(e as Error).message.slice(0, 80)}`);
    }
  }
  console.log(row.join("  "));
}

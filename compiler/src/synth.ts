/** Verilog → Yosys JSON restricted to $_NAND_ / $_NOT_ / $_DFF_P_ (+ constants), then → TapeOut netlist. */
import { fileText, yosys, type FileTree } from "./yosys.js";
import { mapYosys, type MapOptions, type MapResult, type YosysJson } from "./map.js";

export type Source = { name: string; text: string };

/**
 * The synthesis script. `{read}` is replaced by one read_verilog per source and `{top}` by the top module.
 *  - synth -flatten        generic synthesis, one flat module (REF is expensive on-chain, so no hierarchy)
 *  - async2sync            any async reset/set becomes synchronous (documented limitation: changes timing)
 *  - dfflegalize           every FF becomes a plain positive-edge $_DFF_P_; enables/sync resets turn into logic
 *  - abc -g NAND (×3)      map all combinational logic to 2-input NAND (+ NOT, which we encode as NAND(x,x)).
 *                          Re-running ABC on its own output shrinks some designs (score.v: 232 → 203 cells,
 *                          measured with scripts/abc-variants.ts); a 4th pass did not help.
 *  - opt_clean             drop dangling wires/cells
 *  - check -assert         fail on combinational loops, multiple drivers, etc.
 */
export const SYNTH_SCRIPT = `{read}
hierarchy -check -top {top}
synth -flatten -top {top}
async2sync
dfflegalize -cell $_DFF_P_ 01
abc -g NAND
abc -g NAND
abc -g NAND
opt_clean
check -assert
stat
write_json out.json
`;

export type CompileOptions = MapOptions & { script?: string };

export type CompileResult = MapResult & { top: string; yosysVersion: string; yosysJson: YosysJson; log: string; script: string };

export function renderScript(sources: Source[], top: string, script = SYNTH_SCRIPT): string {
  const read = sources.map((s) => `read_verilog -sv ${s.name}`).join("\n");
  return script.replaceAll("{read}", read).replaceAll("{top}", top);
}

export async function synthesize(sources: Source[], top: string, script = SYNTH_SCRIPT) {
  const files: FileTree = {};
  for (const s of sources) files[s.name] = s.text;
  const text = renderScript(sources, top, script);
  const r = await yosys(files, text);
  const json = JSON.parse(fileText(r.files, "out.json")) as YosysJson;
  return { json, log: r.log, script: text };
}

export async function compileVerilog(sources: Source[], top: string, opts: CompileOptions = {}): Promise<CompileResult> {
  const { json, log, script } = await synthesize(sources, top, opts.script);
  const mapped = mapYosys(json, top, opts);
  return { ...mapped, top, yosysVersion: json.creator ?? "unknown", yosysJson: json, log, script };
}

/**
 * Thin wrapper around YoWASP Yosys (Yosys compiled to WebAssembly, npm @yowasp/yosys).
 *
 * Pinned to 0.55.944: the 0.71 builds (release and dev) are compiled with the wasm "exnref" exception
 * proposal. Under Node 24 they need --experimental-wasm-exnref, and even with it the `abc` pass dies with an
 * uncaught WebAssembly.Exception (seen 2026-11-21). 0.55.944 runs abc fine with no flags.
 * The YoWASP build has no `sim` command, so RTL reference simulation uses `sat -seq` (see rtl.ts).
 */
import { runYosys } from "@yowasp/yosys";

export type FileTree = { [name: string]: FileTree | string | Uint8Array };

export class YosysError extends Error {
  constructor(message: string, readonly log: string) {
    super(message);
  }
}

export type YosysRun = { files: FileTree; log: string };

/**
 * Run a Yosys script (.ys text) against an in-memory file tree. Returns the resulting tree and the log.
 * `quiet` passes -q (only warnings and errors are logged).
 */
export async function yosys(files: FileTree, script: string, opts: { quiet?: boolean } = {}): Promise<YosysRun> {
  const tree: FileTree = { tmp: {}, ...files, "run.ys": script };
  let log = "";
  const dec = new TextDecoder();
  const sink = (b: Uint8Array | null) => {
    if (b) log += dec.decode(b, { stream: true });
  };
  const args = [...(opts.quiet ? ["-q"] : []), "-s", "run.ys"];
  try {
    const out = (await runYosys(args, tree, { stdout: sink, stderr: sink })) ?? {};
    return { files: out as FileTree, log };
  } catch (e) {
    const err = e as { code?: number; message?: string };
    const m = /ERROR:.*$/m.exec(log);
    throw new YosysError(`yosys failed (${err.code ?? err.message ?? String(e)}): ${m ? m[0] : "see log"}`, log);
  }
}

export function fileText(tree: FileTree, name: string): string {
  const v = tree[name];
  if (v === undefined) throw new Error(`yosys did not produce ${name}`);
  if (typeof v === "string") return v;
  if (v instanceof Uint8Array) return new TextDecoder().decode(v);
  throw new Error(`${name} is a directory`);
}

/**
 * RTL reference simulation (the "golden" model for parity A).
 *
 * iverilog is not installed and the YoWASP Yosys build has no `sim` command, so we use Yosys's SAT solver as a
 * cycle simulator: the *pre-synthesis* design (read_verilog; proc; flatten: word-level $add/$mux/$gt/$dff cells,
 * no techmap, no ABC, none of our mapper) is unrolled with `sat -seq N`, every input of every step is pinned
 * with -set-at, the initial state is zero (-set-init-zero), and the unique model is dumped as WaveJSON.
 * With all inputs and the initial state fixed the model is fully determined, so this is a simulation.
 *
 * Step semantics match the processor's step(): at step t the registers hold the state *before* tick t and the
 * outputs are the combinational function of (state_t, inputs_t). We run N+1 steps for an N-tick stream so the
 * register values at step N+1 give the state after the last tick (inputs at step N+1 are pinned to 0 and its
 * outputs are ignored).
 */
import { fileText, yosys } from "./yosys.js";
import type { Source } from "./synth.js";

export type PortValues = Record<string, bigint>;
export type RtlStream = { inputs: PortValues[] };
/** outputs[t] / regs[t] for t = 0..N-1 are the values during tick t (regs = state before tick t);
 *  finalRegs is the state after the last tick. */
export type RtlTrace = { outputs: PortValues[]; regs: PortValues[]; finalRegs: PortValues };

export type RtlPorts = { inputs: { name: string; width: number }[]; outputs: { name: string; width: number }[]; regs: string[] };

type Wave = { name: string; wave: string; data?: string[] };

/** Decode one WaveJSON signal into per-position values (null = undefined/x). Data strings are MSB-first binary. */
export function decodeWave(w: Wave): (bigint | null)[] {
  const out: (bigint | null)[] = [];
  let cur: bigint | null = null;
  let di = 0;
  for (const ch of w.wave) {
    if (ch === ".") {
      /* repeat */
    } else if (ch === "0" || ch === "1") cur = BigInt(ch);
    else if (ch === "x" || ch === "z") cur = null;
    else if (ch === "=" || (ch >= "2" && ch <= "9")) {
      const d = w.data?.[di++] ?? "";
      cur = /^[01]+$/.test(d) ? BigInt("0b" + d) : null;
    } else throw new Error(`unknown WaveJSON char ${ch} in ${w.name}`);
    out.push(cur);
  }
  return out;
}

const bin = (v: bigint, w: number) => `${w}'b${v.toString(2).padStart(w, "0")}`;

/**
 * Simulate streams on the RTL. `ports` lists the data inputs/outputs (clock excluded) and the register names to
 * record (as Yosys names them after proc/flatten, e.g. "cnt", "s").
 */
export async function rtlSimulate(sources: Source[], top: string, ports: RtlPorts, streams: RtlStream[], clock = "clk"): Promise<RtlTrace[]> {
  const files: Record<string, string> = {};
  for (const s of sources) files[s.name] = s.text;
  const lines = sources.map((s) => `read_verilog -sv ${s.name}`);
  lines.push(`hierarchy -check -top ${top}`, "proc", "flatten", "opt_clean");
  const show = [...ports.outputs.map((p) => p.name), ...ports.regs].map((n) => `-show ${n}`).join(" ");
  streams.forEach((st, k) => {
    const n = st.inputs.length;
    const sets: string[] = [];
    for (let t = 0; t <= n; t++) {
      const v = st.inputs[t];
      for (const p of ports.inputs) sets.push(`-set-at ${t + 1} ${p.name} ${bin(v ? (v[p.name] ?? 0n) : 0n, p.width)}`);
    }
    void clock;
    lines.push(`sat -seq ${n + 1} -set-init-zero ${sets.join(" ")} ${show} -dump_json w${k}.json`);
  });
  const r = await yosys(files, lines.join("\n") + "\n", { quiet: true });
  return streams.map((st, k) => {
    const j = JSON.parse(fileText(r.files, `w${k}.json`)) as { signal: Wave[] };
    const byName = new Map(j.signal.map((s) => [s.name.replace(/^\\/, ""), decodeWave(s)]));
    const n = st.inputs.length;
    const get = (name: string, pos: number): bigint => {
      const w = byName.get(name);
      if (!w) throw new Error(`stream ${k}: signal ${name} missing from SAT model`);
      const v = w[pos];
      if (v === null || v === undefined) throw new Error(`stream ${k}: ${name} undefined at step ${pos}`);
      return v;
    };
    // WaveJSON position p is SAT time step p (position 0 is the initial-state slot; inputs are blank there).
    const outputs: PortValues[] = [];
    const regs: PortValues[] = [];
    for (let t = 0; t < n; t++) {
      outputs.push(Object.fromEntries(ports.outputs.map((p) => [p.name, get(p.name, t + 1)])));
      regs.push(Object.fromEntries(ports.regs.map((r) => [r, get(r, t + 1)])));
    }
    const finalRegs = Object.fromEntries(ports.regs.map((r) => [r, get(r, n + 1)]));
    return { outputs, regs, finalRegs };
  });
}

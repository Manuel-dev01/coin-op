/**
 * Yosys JSON (after the synth script in synth.ts) → TapeOut netlist elements (docs/NETLIST.md).
 *
 * Accepted cells: $_NAND_, $_NOT_ (→ NAND(a,a)), $_BUF_ (alias), $_DFF_P_ (→ LATCH). Anything else is an error.
 * Constant bits "0"/"1" map to signals 0/1. "x"/"z" bits and undriven nets map to constant 0 (warned).
 *
 * Signal layout produced here:
 *   0, 1                      constants
 *   2 .. 2+nIn-1              input bits (IO ordering rule below)
 *   next nLatch signals       one LATCH per $_DFF_P_, in Yosys JSON cell order (= state bit order)
 *   body                      NANDs in topological (DFS post-order) order, plus pre-inverters for the tail
 *   last nOut signals         the tail: output bit j is signal nSignals-nOut+j
 *
 * IO ordering rule: input ports in declaration order (minus the clock port), each port LSB first
 * (bit i = the 2^i bit of the port's value). Outputs the same way. Ports are read from the Yosys JSON
 * `ports` object, which Yosys writes in declaration order.
 */
import { encodeNetlist, decodeNetlist, OP_LATCH, OP_NAND, type Element, type Latch, type Nand } from "../../sim/src/netlist.js";

export type YosysBit = number | "0" | "1" | "x" | "z";
export type YosysPort = { direction: "input" | "output" | "inout"; bits: YosysBit[]; offset?: number; upto?: number; signed?: number };
export type YosysCell = {
  type: string;
  hide_name?: number;
  connections: Record<string, YosysBit[]>;
  attributes?: Record<string, string>;
};
export type YosysNet = { hide_name: number; bits: YosysBit[]; offset?: number; upto?: number; attributes?: Record<string, string> };
export type YosysModule = {
  ports: Record<string, YosysPort>;
  cells: Record<string, YosysCell>;
  netnames: Record<string, YosysNet>;
};
export type YosysJson = { creator?: string; modules: Record<string, YosysModule> };

export type PortInfo = { name: string; width: number; first: number };
export type IoBit = { port: string; bit: number; index: number; signal: number };
export type StateBit = { index: number; signal: number; name: string; reg: string; bit: number; src?: string };

export type IoMap = {
  clock: string | null;
  inputs: PortInfo[]; // first = first input index of the port
  outputs: PortInfo[]; // first = first output index of the port
  inputBits: IoBit[]; // index = input bit index (signal 2+index)
  outputBits: IoBit[]; // index = output bit index
  state: StateBit[]; // index = state bit index (LATCH order)
};

/** How each output bit was terminated. direct: the driving cell itself is the tail cell (0 extra gates);
 *  duplicated: a copy of the driving NAND (1); constant: NAND(1,1)/NAND(0,0) (1); doubleInverted: NOT·NOT for
 *  inputs/latch outputs (2, or 1 when the body already has NOT(x): reusedInverters). */
export type TailStats = { direct: number; duplicated: number; constant: number; doubleInverted: number; preInverters: number; reusedInverters: number };

export type MapResult = {
  elements: Element[];
  netlist: Uint8Array;
  nIn: number;
  nOut: number;
  nState: number;
  nNand: number;
  nLatch: number;
  gateCount: number;
  bytes: number;
  ioMap: IoMap;
  tail: TailStats;
  warnings: string[];
};

export class MapError extends Error {}

export type MapOptions = {
  /** Name of the implicit clock port. Default "clk". It is excluded from the inputs. */
  clock?: string;
  /** Emit outputs as NOT·NOT pairs only (no tail optimisation). For testing the optimiser. */
  naiveTail?: boolean;
};

type Comb = { name: string; kind: "nand" | "not"; ins: YosysBit[]; y: number };

export function mapYosys(json: YosysJson, top: string, opts: MapOptions = {}): MapResult {
  const mod = json.modules[top];
  if (!mod) throw new MapError(`module ${top} not in Yosys JSON (have: ${Object.keys(json.modules).join(", ")})`);
  const warnings: string[] = [];
  const clockName = opts.clock ?? "clk";

  // ---- ports -------------------------------------------------------------------------------------------
  const portEntries = Object.entries(mod.ports);
  for (const [n, p] of portEntries) if (p.direction === "inout") throw new MapError(`inout port ${n} is not supported`);
  const clockPort = mod.ports[clockName];
  let clockNet: number | null = null;
  if (clockPort && clockPort.direction === "input") {
    if (clockPort.bits.length !== 1) throw new MapError(`clock port ${clockName} must be 1 bit`);
    const b = clockPort.bits[0]!;
    if (typeof b !== "number") throw new MapError(`clock port ${clockName} is constant`);
    clockNet = b;
  }

  const inputs: PortInfo[] = [];
  const inputBits: IoBit[] = [];
  const sigOf = new Map<number, number>(); // yosys net → signal
  let nIn = 0;
  for (const [name, p] of portEntries) {
    if (p.direction !== "input" || (clockNet !== null && name === clockName)) continue;
    inputs.push({ name, width: p.bits.length, first: nIn });
    p.bits.forEach((b, i) => {
      if (typeof b !== "number") throw new MapError(`input ${name}[${i}] is a constant`);
      const signal = 2 + nIn;
      if (sigOf.has(b)) throw new MapError(`input ${name}[${i}] aliases another input`);
      sigOf.set(b, signal);
      inputBits.push({ port: name, bit: i, index: nIn, signal });
      nIn++;
    });
  }
  const outputs: PortInfo[] = [];
  const outBits: { port: string; bit: number; net: YosysBit }[] = [];
  for (const [name, p] of portEntries) {
    if (p.direction !== "output") continue;
    outputs.push({ name, width: p.bits.length, first: outBits.length });
    p.bits.forEach((net, i) => outBits.push({ port: name, bit: i, net }));
  }
  const nOut = outBits.length;

  // ---- cells -------------------------------------------------------------------------------------------
  const alias = new Map<number, YosysBit>(); // $_BUF_ Y → A
  const comb = new Map<number, Comb>(); // driven net → cell
  const dffs: { name: string; d: YosysBit; q: number; src?: string }[] = [];
  const bad = new Map<string, number>();
  const driven = (y: YosysBit | undefined, cell: string): number => {
    if (typeof y !== "number") throw new MapError(`cell ${cell} drives a constant`);
    if (sigOf.has(y) || comb.has(y) || alias.has(y) || dffs.some((d) => d.q === y))
      throw new MapError(`net ${y} has multiple drivers (cell ${cell})`);
    return y;
  };
  for (const [name, c] of Object.entries(mod.cells)) {
    const k = c.connections;
    switch (c.type) {
      case "$_NAND_":
        comb.set(driven(k.Y?.[0], name), { name, kind: "nand", ins: [k.A![0]!, k.B![0]!], y: k.Y![0] as number });
        break;
      case "$_NOT_":
        comb.set(driven(k.Y?.[0], name), { name, kind: "not", ins: [k.A![0]!], y: k.Y![0] as number });
        break;
      case "$_BUF_":
        alias.set(driven(k.Y?.[0], name), k.A![0]!);
        break;
      case "$_DFF_P_": {
        const q = driven(k.Q?.[0], name);
        const cl = k.C![0]!;
        if (clockNet === null) throw new MapError(`DFF ${name} found but there is no input port named ${clockName}`);
        if (cl !== clockNet) throw new MapError(`DFF ${name} is clocked by net ${String(cl)}, not ${clockName}: only one clock is supported`);
        if (c.attributes?.init !== undefined) warnings.push(`DFF ${name} has init=${c.attributes.init}: ignored (on-chain state starts as the caller passes it, normally 0)`);
        dffs.push({ name, d: k.D![0]!, q, src: c.attributes?.src });
        break;
      }
      default:
        bad.set(c.type, (bad.get(c.type) ?? 0) + 1);
    }
  }
  if (bad.size) throw new MapError(`unsupported cell types: ${[...bad].map(([t, n]) => `${t}×${n}`).join(", ")}`);

  const canon = (b: YosysBit): YosysBit => {
    let guard = 0;
    while (typeof b === "number" && alias.has(b)) {
      b = alias.get(b)!;
      if (++guard > 1e6) throw new MapError("buffer loop");
    }
    return b;
  };

  // clock must only feed DFF clock pins
  if (clockNet !== null) {
    const uses = [
      ...[...comb.values()].flatMap((c) => c.ins),
      ...dffs.map((d) => d.d),
      ...outBits.map((o) => o.net),
    ].filter((b) => canon(b) === clockNet).length;
    if (uses) throw new MapError(`clock ${clockName} is used as data (${uses} uses): only DFF clock pins may use it`);
  }

  // ---- consumers (fanout) per canonical net ---------------------------------------------------------------
  const fanout = new Map<number, number>();
  const use = (b: YosysBit) => {
    const c = canon(b);
    if (typeof c === "number") fanout.set(c, (fanout.get(c) ?? 0) + 1);
  };
  for (const c of comb.values()) c.ins.forEach(use);
  dffs.forEach((d) => use(d.d));
  outBits.forEach((o) => use(o.net));

  // ---- emission ------------------------------------------------------------------------------------------
  const latches: Latch[] = [];
  let next = 2 + nIn;
  for (const d of dffs) {
    const out = next++;
    latches.push({ op: OP_LATCH, d: -1, out });
    sigOf.set(d.q, out);
  }
  const body: Nand[] = [];
  const nand = (a: number, b: number, into: Nand[]): number => {
    const out = next++;
    into.push({ op: OP_NAND, a, b, out });
    return out;
  };

  let xWarned = 0;
  const leaf = (b: YosysBit): number | null => {
    const c = canon(b);
    if (c === "0") return 0;
    if (c === "1") return 1;
    if (c === "x" || c === "z") {
      xWarned++;
      return 0;
    }
    const s = sigOf.get(c);
    if (s !== undefined) return s;
    if (!comb.has(c)) {
      warnings.push(`net ${c} is undriven: treated as constant 0`);
      sigOf.set(c, 0);
      return 0;
    }
    return null; // needs emission
  };

  const visiting = new Set<number>();
  const ensure = (root: YosysBit): number => {
    const r = leaf(root);
    if (r !== null) return r;
    const start = canon(root) as number;
    const stack: number[] = [start];
    while (stack.length) {
      const n = stack[stack.length - 1]!;
      if (sigOf.has(n)) {
        stack.pop();
        continue;
      }
      const cell = comb.get(n)!;
      if (visiting.has(n)) {
        visiting.delete(n);
        stack.pop();
        const [a, b] = cell.kind === "not" ? [leaf(cell.ins[0]!)!, leaf(cell.ins[0]!)!] : [leaf(cell.ins[0]!)!, leaf(cell.ins[1]!)!];
        sigOf.set(n, nand(a, b, body));
        continue;
      }
      visiting.add(n);
      for (const i of cell.ins) {
        if (leaf(i) !== null) continue;
        const c = canon(i) as number;
        if (visiting.has(c)) throw new MapError(`combinational loop through cell ${comb.get(c)!.name} (net ${c})`);
        stack.push(c);
      }
    }
    return sigOf.get(start)!;
  };

  // 1. next-state logic
  dffs.forEach((d) => ensure(d.d));

  // 2. plan the tail: output j must be signal nSignals-nOut+j
  const stats: TailStats = { direct: 0, duplicated: 0, constant: 0, doubleInverted: 0, preInverters: 0, reusedInverters: 0 };
  type TailCell = { a: number; b: number };
  const tail: TailCell[] = [];
  const reserved = new Set<number>();
  const preInv = new Map<number, number>();
  const notOf = new Map<number, number>(); // net x → net of an existing $_NOT_(x)
  for (const cl of comb.values()) {
    const a = canon(cl.ins[0]!);
    if (cl.kind === "not" && typeof a === "number" && !notOf.has(a)) notOf.set(a, cl.y);
  }
  for (const o of outBits) {
    const c = canon(o.net);
    if (typeof c !== "number" || (!sigOf.has(c) && !comb.has(c))) {
      // constant / x / undriven: one NAND. NAND(1,1)=0, NAND(0,0)=1.
      const one = c === "1";
      if (c === "x" || c === "z") xWarned++;
      if (typeof c === "number") warnings.push(`output ${o.port}[${o.bit}] is undriven: constant 0`);
      tail.push(one ? { a: 0, b: 0 } : { a: 1, b: 1 });
      stats.constant++;
      continue;
    }
    const cell = comb.get(c);
    if (cell && !opts.naiveTail) {
      const a = ensure(cell.ins[0]!);
      const b = cell.kind === "not" ? a : ensure(cell.ins[1]!);
      if (!sigOf.has(c) && fanout.get(c) === 1 && !reserved.has(c)) {
        // the cell's only consumer is this output: move the cell itself to the tail (0 extra gates)
        reserved.add(c);
        tail.push({ a, b });
        stats.direct++;
      } else {
        // duplicate the driving NAND (1 extra gate)
        tail.push({ a, b });
        stats.duplicated++;
      }
      continue;
    }
    // input, latch Q, or (naive mode) anything: NOT in the body, NOT in the tail (2 gates)
    const s = ensure(c);
    let inv = preInv.get(s);
    const existing = opts.naiveTail || typeof c !== "number" ? undefined : notOf.get(c);
    if (inv === undefined && existing !== undefined && sigOf.has(existing)) {
      // the body already computes NOT(x): reuse it as the pre-inverter (1 gate instead of 2)
      inv = sigOf.get(existing)!;
      preInv.set(s, inv);
      stats.reusedInverters++;
    }
    if (inv === undefined) {
      inv = nand(s, s, body);
      preInv.set(s, inv);
      stats.preInverters++;
    }
    tail.push({ a: inv, b: inv });
    stats.doubleInverted++;
  }
  if (xWarned) warnings.push(`${xWarned} x/z bit use(s) treated as constant 0`);

  const tailEls: Nand[] = [];
  for (const t of tail) nand(t.a, t.b, tailEls);

  // 3. latch D inputs (all already emitted)
  dffs.forEach((d, i) => {
    const s = leaf(d.d);
    if (s === null) throw new MapError(`internal: D of ${d.name} not emitted`);
    latches[i]!.d = s;
  });

  const unused = [...comb.keys()].filter((n) => !sigOf.has(n) && !reserved.has(n)).length;
  if (unused) warnings.push(`${unused} combinational cell(s) not reachable from outputs or state were dropped`);

  const elements: Element[] = [...latches, ...body, ...tailEls];
  const netlist = encodeNetlist(elements);
  // Round-trip through the decoder: it enforces the topological rule (NAND inputs reference earlier signals).
  decodeNetlist(netlist, nIn);
  const nSignals = next;
  const outputBits: IoBit[] = outBits.map((o, j) => ({ port: o.port, bit: o.bit, index: j, signal: nSignals - nOut + j }));

  // ---- state names -----------------------------------------------------------------------------------------
  const nameOf = new Map<number, { reg: string; bit: number; isPort: boolean }>();
  for (const [n, w] of Object.entries(mod.netnames)) {
    if (w.hide_name) continue;
    const isPort = n in mod.ports;
    w.bits.forEach((b, i) => {
      if (typeof b !== "number") return;
      const prev = nameOf.get(b);
      if (!prev || (prev.isPort && !isPort)) nameOf.set(b, { reg: n, bit: i, isPort });
    });
  }
  const state: StateBit[] = dffs.map((d, i) => {
    const nm = nameOf.get(d.q);
    const reg = nm?.reg ?? d.name;
    const bit = nm?.bit ?? 0;
    return { index: i, signal: latches[i]!.out, reg, bit, name: `${reg}[${bit}]`, src: d.src };
  });

  const nNand = body.length + tailEls.length;
  return {
    elements,
    netlist,
    nIn,
    nOut,
    nState: latches.length,
    nNand,
    nLatch: latches.length,
    gateCount: elements.length,
    bytes: netlist.length,
    ioMap: { clock: clockNet !== null ? clockName : null, inputs, outputs, inputBits, outputBits, state },
    tail: stats,
    warnings,
  };
}

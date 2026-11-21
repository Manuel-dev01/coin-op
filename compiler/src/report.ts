/** Gate / gas report for a compiled circuit. */
import type { MapResult } from "./map.js";

/**
 * Gas model (an estimate, not a measurement): GAS_PER_GATE per cell per step/eval.
 * Basis: on-chain eval(16) costs 1,405,707 gas for 590 NANDs = 2,383 gas/gate including call overhead
 * (docs/NETLIST.md §5). We round up to 2,400. Small circuits pay a larger share of fixed overhead
 * (step(14): 91,804 gas for 19 cells), so treat this as a lower bound for tiny circuits.
 * Measured per-circuit numbers for the reference circuits are in docs/COMPILER.md.
 */
export const GAS_PER_GATE = 2_400;
/** eth_call gas cap on the public X Layer RPC (docs/NETLIST.md §5). */
export const ETH_CALL_CAP = 50_000_000;

export type GasReport = {
  nand: number;
  latch: number;
  gates: number;
  bytes: number;
  nIn: number;
  nOut: number;
  nState: number;
  gasPerTick: number;
  ticksPerChunk: number;
};

export function gasReport(c: MapResult): GasReport {
  const gates = c.nNand + c.nLatch;
  const gasPerTick = gates * GAS_PER_GATE;
  return {
    nand: c.nNand,
    latch: c.nLatch,
    gates,
    bytes: c.bytes,
    nIn: c.nIn,
    nOut: c.nOut,
    nState: c.nState,
    gasPerTick,
    ticksPerChunk: Math.floor(ETH_CALL_CAP / gasPerTick),
  };
}

export function formatReport(name: string, c: MapResult): string {
  const g = gasReport(c);
  const io = (ps: { name: string; width: number; first: number }[]) =>
    ps.map((p) => (p.width === 1 ? `${p.name}@${p.first}` : `${p.name}[${p.width - 1}:0]@${p.first}..${p.first + p.width - 1}`)).join(" ");
  const regs = [...new Set(c.ioMap.state.map((s) => s.reg))]
    .map((r) => {
      const bits = c.ioMap.state.filter((s) => s.reg === r);
      return `${r}(${bits.length} bits @${bits.map((b) => b.index).join(",")})`;
    })
    .join(" ");
  const lines = [
    `circuit      ${name}`,
    `NAND         ${g.nand}`,
    `LATCH        ${g.latch}`,
    `gates        ${g.gates}   (NAND + LATCH; tail: ${c.tail.direct} direct, ${c.tail.duplicated} duplicated, ${c.tail.constant} constant, ${c.tail.doubleInverted} double-inverted)`,
    `bytes        ${g.bytes}`,
    `nIn/nOut     ${g.nIn} / ${g.nOut}`,
    `nState       ${g.nState}`,
    `inputs       ${io(c.ioMap.inputs) || "-"}${c.ioMap.clock ? `   (clock ${c.ioMap.clock} is implicit: one step() = one rising edge)` : ""}`,
    `outputs      ${io(c.ioMap.outputs) || "-"}`,
    `state        ${regs || "-"}`,
    `gas/tick     ~${g.gasPerTick.toLocaleString("en-US")}  (estimate: gates x ${GAS_PER_GATE.toLocaleString("en-US")}; basis eval(16) = 2,383 gas/gate)`,
    `ticks/chunk  ${g.ticksPerChunk}  per ${ETH_CALL_CAP / 1e6}M-gas eth_call (public RPC cap)`,
  ];
  for (const w of c.warnings) lines.push(`warning      ${w}`);
  return lines.join("\n");
}

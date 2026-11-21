/** Writes contracts/test/fixtures/s2-spikes.json: spike netlists plus sim-computed expected step results. */
import { writeFileSync } from "node:fs";
import { buildCircuit, bytesToHex, counter4, lfsr16, packBits, step } from "../src/index.js";

function trace(c: ReturnType<typeof counter4>, inputs: Uint8Array[]) {
  const circ = buildCircuit(c.netlist, c.nIn, c.nOut);
  let s: Uint8Array = new Uint8Array(Math.ceil(c.nState / 8));
  const steps = inputs.map((inp) => {
    const r = step(circ, s, inp);
    const row = { state: bytesToHex(s), inputs: bytesToHex(inp), newState: bytesToHex(r.newState), outputs: bytesToHex(r.outputs) };
    s = r.newState;
    return row;
  });
  return { netlist: bytesToHex(c.netlist), nIn: c.nIn, nOut: c.nOut, nState: c.nState, gates: c.gates, steps };
}
const seed = 0xace1;
const load = packBits([1, ...Array.from({ length: 16 }, (_, i) => (seed >> i) & 1)]);
const out = {
  counter4: trace(counter4(), Array.from({ length: 20 }, () => Uint8Array.of(1))),
  lfsr16: trace(lfsr16(), [load, ...Array.from({ length: 19 }, () => new Uint8Array(3))]),
};
writeFileSync(new URL("../../contracts/test/fixtures/s2-spikes.json", import.meta.url), JSON.stringify(out, null, 2) + "\n");
console.log("counter4 gates", out.counter4.gates, "lfsr16 gates", out.lfsr16.gates);

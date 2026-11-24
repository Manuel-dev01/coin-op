import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { bytesToHex, hexToBytes, step } from "@coin-op/sim";
import { circuitFor, normalizeCabinet } from "../src/engine/cabinet";
import { buildRun } from "../src/engine/claim";
import bitRain from "../src/cabinets/bit-rain.json";
import carry from "../src/cabinets/carry.json";

const cabs = [
  { raw: bitRain, fixture: "cab-bitrain" },
  { raw: carry, fixture: "cab-carry" },
];

describe.each(cabs)("launch cabinet $fixture", ({ raw, fixture }) => {
  const f = JSON.parse(readFileSync(new URL(`../../contracts/test/fixtures/${fixture}.json`, import.meta.url), "utf8"));
  const def = normalizeCabinet(raw);
  const circuit = circuitFor(def);

  it("is the compiled chip, not a demo, and has both languages", () => {
    expect(def.netlistHex).toBe(f.netlist);
    expect(def.demo).toBe(false);
    expect(def.name.zh && def.blurb?.zh).toBeTruthy();
  });

  it("plays a full round and produces a claim", () => {
    const run = buildRun(circuit, def.maxTicks, 0xace1, new Array(def.maxTicks).fill(0));
    expect(run.nTicks).toBeGreaterThan(0);
    expect(run.checkpoints.length).toBe(Math.ceil((run.nTicks + 1) / 30));
  });

  it("steps like the rows CabinetParityTest checks against step() on a fork", () => {
    expect(f.nRows).toBeGreaterThan(1000);
    for (let i = 0; i < f.nRows; i++) {
      const r = step(circuit, hexToBytes(f.states[i]), hexToBytes(f.inputs[i]));
      expect([bytesToHex(r.newState), bytesToHex(r.outputs)]).toEqual([f.newStates[i], f.outputs[i]]);
    }
  });
});

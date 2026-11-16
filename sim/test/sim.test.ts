import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildCircuit, bytesToHex, decodeNetlist, encodeNetlist, evaluate, hexToBytes, packBits, step, unpackBits, type Circuit } from "../src/index.js";

const FX = join(__dirname, "..", "fixtures");
const CEREBR = "0xb04eb79d1a5eecaabaaff7b77d7c27578ee693ff";
type Fixture = { cpu: string; id: string; info: { nIn: number; nOut: number; nState: number; gateCount: number }; netlist: string };
const fx = (id: number): Fixture => JSON.parse(readFileSync(join(FX, `${CEREBR}-${id}.json`), "utf8"));

const cache = new Map<string, Circuit>();
function load(id: number): Circuit {
  const k = String(id);
  if (cache.has(k)) return cache.get(k)!;
  const f = fx(id);
  const c = buildCircuit(hexToBytes(f.netlist), f.info.nIn, f.info.nOut, (_cpu, rid) => load(Number(rid)));
  cache.set(k, c);
  return c;
}

describe("bits", () => {
  it("packs LSB-first and round-trips", () => {
    expect(bytesToHex(packBits([1, 0, 0, 0, 0, 0, 0, 0, 1]))).toBe("0x0101");
    expect([...unpackBits(hexToBytes("0x0201"), 10)]).toEqual([0, 1, 0, 0, 0, 0, 0, 0, 1, 0]);
    expect([...unpackBits(new Uint8Array(0), 3)]).toEqual([0, 0, 0]); // short input reads as 0
  });
});

describe("netlist codec", () => {
  for (const id of [14, 12, 16, 9, 10, 2])
    it(`#${id} decode/encode round-trips byte-for-byte`, () => {
      const f = fx(id);
      const bytes = hexToBytes(f.netlist);
      expect(bytesToHex(encodeNetlist(decodeNetlist(bytes, f.info.nIn)))).toBe(f.netlist);
    });

  for (const id of [14, 12, 16])
    it(`#${id} nState and flattened gateCount match on-chain circuitInfo`, () => {
      const c = load(id);
      expect(c.info).toEqual(fx(id).info);
    });

  it("rejects NAND referencing a future signal", () => {
    expect(() => decodeNetlist(hexToBytes("0x00000005000002"), 1)).toThrow(/future/);
  });
});

// Golden answers recorded from mainnet eth_call at block 76076125 (see docs/NETLIST.md §5).
describe("matches recorded on-chain answers", () => {
  const steps: [number, string, string, string, string][] = [
    [14, "0x00", "0x01", "0x01", "0x00"],
    [14, "0x01", "0x01", "0x02", "0x00"],
    [14, "0x", "0x01", "0x01", "0x00"], // short state
    [14, "0x0100", "0x01", "0x02", "0x00"], // long state
    [14, "0xfd", "0x01", "0x02", "0x00"], // padding bits in state ignored
    [14, "0x01", "0xfd", "0x02", "0x00"], // padding bits in inputs ignored
    [14, "0x01", "0x", "0x01", "0x00"], // short inputs
    [16, "0x", "0x000000", "0x", "0x1000"], // step works on combinational circuits; newState empty
  ];
  for (const [id, s, i, ns, o] of steps)
    it(`step(#${id}, ${s}, ${i}) = (${ns}, ${o})`, () => {
      const r = step(load(id), hexToBytes(s), hexToBytes(i));
      expect([bytesToHex(r.newState), bytesToHex(r.outputs)]).toEqual([ns, o]);
    });

  for (const i of ["0x000000", "0x00", "0x00000000", "0x0000fc"])
    it(`eval(#16, ${i}) = 0x1000`, () => expect(bytesToHex(evaluate(load(16), hexToBytes(i)))).toBe("0x1000"));

  it("eval on a latch circuit throws like the chain", () => {
    expect(() => evaluate(load(14), hexToBytes("0x01"))).toThrow("has latch: use step");
  });
});

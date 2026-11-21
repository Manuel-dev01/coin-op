/** Mapper unit tests: IO ordering, tail strategies, constants, x, errors. */
import { describe, expect, it } from "vitest";
import { compileVerilog } from "../src/synth.js";
import { mapYosys, MapError, type YosysJson } from "../src/map.js";
import { circuitOf, packInputs, unpackOutputs } from "../src/harness.js";
import { stepBits } from "../../sim/src/circuit.js";

const v = (text: string) => [{ name: "t.v", text }];
async function comb(text: string, top = "t") {
  const c = await compileVerilog(v(text), top);
  const circ = circuitOf(c);
  return { c, f: (inp: Record<string, bigint>) => unpackOutputs(c, stepBits(circ, [], packInputs(c, inp)).outputs) };
}

describe("combinational mapping", () => {
  it("4-bit adder with carry: exhaustive, eval semantics (nState = 0)", async () => {
    const { c, f } = await comb("module t(input [3:0] a, input [3:0] b, output [4:0] y); assign y = a + b; endmodule");
    expect([c.nIn, c.nOut, c.nState]).toEqual([8, 5, 0]);
    // IO ordering rule: ports in declaration order, LSB first
    expect(c.ioMap.inputBits.map((x) => `${x.port}${x.bit}`)).toEqual(["a0", "a1", "a2", "a3", "b0", "b1", "b2", "b3"]);
    for (let a = 0n; a < 16n; a++) for (let b = 0n; b < 16n; b++) expect(f({ a, b }).y).toBe(a + b);
  }, 60_000);

  it("constant outputs cost one NAND each", async () => {
    const { c, f } = await comb("module t(input a, output [3:0] y); assign y = 4'b1010; endmodule");
    expect(c.tail.constant).toBe(4);
    expect(c.gateCount).toBe(4);
    expect(f({ a: 0n }).y).toBe(10n);
    expect(f({ a: 1n }).y).toBe(10n);
  }, 60_000);

  it("x outputs become 0 (documented) with a warning", async () => {
    const { c, f } = await comb("module t(input a, output [1:0] y); assign y = {a, 1'bx}; endmodule");
    expect(f({ a: 1n }).y).toBe(2n);
    expect(c.warnings.join(" ")).toMatch(/x\/z/);
  }, 60_000);

  it("pass-through and duplicated outputs", async () => {
    const { c, f } = await comb(
      "module t(input a, input b, output y, output z, output w, output u); assign y = a; assign z = ~(a & b); assign w = ~(a & b); assign u = a; endmodule",
    );
    for (const a of [0n, 1n]) for (const b of [0n, 1n]) expect(f({ a, b })).toEqual({ y: a, z: 1n - (a & b), w: 1n - (a & b), u: a });
    expect(c.tail.doubleInverted).toBe(2);
    expect(c.tail.preInverters + c.tail.reusedInverters).toBe(1); // y and u share one pre-inverter
  }, 60_000);

  it("naive tail (NOT·NOT everywhere) computes the same function", async () => {
    const src = "module t(input [3:0] a, input [3:0] b, output [3:0] y, output g); assign y = a ^ b; assign g = a > b; endmodule";
    const opt = await comb(src);
    const naive = await compileVerilog(v(src), "t", { naiveTail: true });
    expect(naive.gateCount).toBeGreaterThan(opt.c.gateCount);
    const nc = circuitOf(naive);
    for (let a = 0n; a < 16n; a++)
      for (let b = 0n; b < 16n; b++)
        expect(unpackOutputs(naive, stepBits(nc, [], packInputs(naive, { a, b })).outputs)).toEqual(opt.f({ a, b }));
  }, 60_000);
});

describe("sequential mapping and errors", () => {
  it("sync reset and enable become logic; state names come from the reg", async () => {
    const c = await compileVerilog(
      v("module t(input clk, input rst, input en, output reg [2:0] q); always @(posedge clk) if (rst) q <= 3'd5; else if (en) q <= q - 3'd1; endmodule"),
      "t",
    );
    expect(c.ioMap.clock).toBe("clk");
    expect(c.ioMap.inputs.map((p) => p.name)).toEqual(["rst", "en"]);
    expect(c.ioMap.state.map((s) => s.name)).toEqual(["q[0]", "q[1]", "q[2]"]);
    const circ = circuitOf(c);
    let st: Uint8Array = new Uint8Array(3);
    const seq: bigint[] = [];
    for (const [rst, en] of [[1n, 0n], [0n, 1n], [0n, 1n], [0n, 0n], [0n, 1n]] as const) {
      const r = stepBits(circ, st, packInputs(c, { rst, en }));
      seq.push(unpackOutputs(c, r.outputs).q!);
      st = r.newState;
    }
    expect(seq).toEqual([0n, 5n, 4n, 3n, 3n]);
  }, 60_000);

  it("rejects a second clock", async () => {
    await expect(
      compileVerilog(v("module t(input clk, input c2, input d, output reg q, output reg r); always @(posedge clk) q <= d; always @(posedge c2) r <= d; endmodule"), "t"),
    ).rejects.toThrow(/only one clock/);
  }, 60_000);

  it("rejects the clock used as data", async () => {
    await expect(compileVerilog(v("module t(input clk, input d, output reg q, output y); always @(posedge clk) q <= d; assign y = clk & d; endmodule"), "t")).rejects.toThrow(
      /clock clk is used as data/,
    );
  }, 60_000);

  it("detects a combinational loop (hand-made JSON)", () => {
    const j: YosysJson = {
      modules: {
        t: {
          ports: { a: { direction: "input", bits: [2] }, y: { direction: "output", bits: [4] } },
          cells: {
            n1: { type: "$_NAND_", connections: { A: [2], B: [4], Y: [3] } },
            n2: { type: "$_NOT_", connections: { A: [3], Y: [4] } },
          },
          netnames: {},
        },
      },
    };
    expect(() => mapYosys(j, "t")).toThrow(MapError);
    expect(() => mapYosys(j, "t")).toThrow(/combinational loop/);
  });

  it("rejects unsupported cells", () => {
    const j: YosysJson = {
      modules: {
        t: { ports: { a: { direction: "input", bits: [2] }, y: { direction: "output", bits: [3] } }, cells: { x: { type: "$_XOR_", connections: { A: [2], B: [2], Y: [3] } } }, netnames: {} },
      },
    };
    expect(() => mapYosys(j, "t")).toThrow(/unsupported cell types: \$_XOR_/);
  });
});

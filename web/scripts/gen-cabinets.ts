/** Writes web/src/cabinets/{bit-rain,carry}.json from the compiled chips (contracts/test/fixtures/cab-*.json). */
import { readFileSync, writeFileSync } from "node:fs";

const root = new URL("../../", import.meta.url);
const metas = [
  {
    fixture: "cab-bitrain",
    chain: { circuitId: "4", tx: "0x526008c9bef8a30f47a69760607f9463a498d698af48763b671d0aef3a2f361d" },
    id: "bit-rain",
    name: { en: "BIT RAIN", zh: "比特雨" },
    blurb: {
      en: "Catch single bits, dodge the glitch pairs. It speeds up as you score.",
      zh: "接住单个比特，躲开成对的故障块。得分越高，速度越快。",
    },
    palette: { on: "#0b0907", off: "#ffb547", glow: "#ffb547", invert: true },
    controls: { left: { en: "Move left", zh: "左移" }, right: { en: "Move right", zh: "右移" } },
  },
  {
    fixture: "cab-carry",
    chain: { circuitId: "3", tx: "0x00ea35afba58e7c51063d686539a314825ba741f6fbbf02512ea53e1fd1ecfd7" },
    id: "carry",
    name: { en: "CARRY", zh: "进位" },
    blurb: {
      en: "Press A when the pulse reaches the marked corner gate. The window shrinks as you score.",
      zh: "脉冲到达有标记的角落门时按 A。得分越高，时机越短。",
    },
    palette: { on: "#06090a", off: "#73d7f0", glow: "#73d7f0", invert: true },
    controls: { a: { en: "Carry", zh: "进位" } },
  },
];

for (const { fixture, chain, ...meta } of metas) {
  const f = JSON.parse(readFileSync(new URL(`contracts/test/fixtures/${fixture}.json`, root), "utf8"));
  const def = {
    ...meta,
    tickHz: 6,
    maxTicks: 270,
    onchain: { processor: "0xf51fb89babe6280b6a6Dc698e38B34909076DC2E", ...chain },
    source: f.source,
    nIn: f.nIn,
    nOut: f.nOut,
    netlistHex: f.netlist,
  };
  writeFileSync(new URL(`web/src/cabinets/${meta.id}.json`, root), JSON.stringify(def, null, 2) + "\n");
  console.log(meta.id, f.nNand, "NAND", f.nLatch, "LATCH", (f.netlist.length - 2) / 2, "bytes");
}

// Replays the seed-441 TEST-BOT run (the 805-byte file archived on TapeRelay, see archive-run.ts) through the BIT RAIN
// model and prints the register state before each tick (or one tick: `npx tsx scripts/bitrain-state.ts 98`).
// Source of brand/promo/state.html. The model matches the netlist with 0 mismatches (docs/CABINETS.md §5).
import { bitrainZero, bitrainStep, bitrainRegs, bitrainView } from "../../circuits/bitrain/model";
const packed = "210112110111022011102210221222002222121012100020202120121212121222100012111011001200201111212002121222012222102212212101";
const bytes = packed.match(/../g)!.map((h) => parseInt(h, 16));
const n = 119;
const nib = (t: number) => { const b = bytes[(t - 1) >> 1]!; return (t - 1) & 1 ? b >> 4 : b & 15; };
const btn = (v: number, reset = false) => ({ left: !!(v & 1), right: !!(v & 2), a: !!(v & 4), b: !!(v & 8), reset, seed: 441 });
let s = bitrainStep(bitrainZero(), btn(0, true)).next; // RESET tick
for (let t = 1; t <= n; t++) {
  const before = s;
  const r = bitrainRegs(before);
  const objs = before.rows.filter((x) => x && x.kind !== "none").length;
  if (process.argv[2] ? t === +process.argv[2] : true) console.log(t, "score", before.score, "lost", before.lost, "objs", objs, "wait", before.wait, "sfx", before.sfx, "P", before.player, "frame", bitrainView(before).frame.toString(16), JSON.stringify(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v.toString(2)]))));
  s = bitrainStep(s, btn(nib(t))).next;
}
console.log("final score", s.score, "lost", s.lost, "over", s.over);

/** Input-to-screen latency on the real chips: ticks from a button press to the first frame that differs from the
 *  same run without the press.   tsx scripts/playtest-latency.ts */
import bitRainJson from "../src/cabinets/bit-rain.json";
import carryJson from "../src/cabinets/carry.json";
import { BTN } from "../src/engine/cab1";
import { circuitFor, normalizeCabinet } from "../src/engine/cabinet";
import { Machine } from "../src/engine/machine";

function latency(json: unknown, id: string, button: number, seeds: number[], at: number[]) {
  const def = normalizeCabinet(json, id);
  const c = circuitFor(def);
  const hist: Record<number, number> = {};
  for (const seed of seeds)
    for (const t of at) {
      const a = new Machine(c, def.maxTicks, seed), b = new Machine(c, def.maxTicks, seed);
      for (let i = 0; i < t; i++) (a.tick(0), b.tick(0));
      let lag = -1;
      for (let k = 0; k < 8 && !a.finished && !b.finished; k++) {
        const fa = a.tick(k === 0 ? button : 0).frame, fb = b.tick(0).frame;
        if (fa.some((v, i) => v !== fb[i])) { lag = k; break; }
      }
      hist[lag] = (hist[lag] ?? 0) + 1;
    }
  return { cabinet: id, button, note: "lag 0 = the frame returned by the press tick already shows it; -1 = no visible change in 8 ticks", lagTicks: hist };
}
const seeds = Array.from({ length: 50 }, (_, i) => 1000 + i * 977);
console.log(JSON.stringify(latency(bitRainJson, "bit-rain", BTN.LEFT, seeds, [3, 10, 25])));
console.log(JSON.stringify(latency(carryJson, "carry", BTN.A, seeds, [3, 10, 25])));

/** Re-run replay links (from the live site) on the chip and print score/ticks/over.
 *  tsx scripts/check-replays.ts "#/replay/<cab>/<fragment>" ... */
import bitRainJson from "../src/cabinets/bit-rain.json";
import carryJson from "../src/cabinets/carry.json";
import { circuitFor, normalizeCabinet } from "../src/engine/cabinet";
import { runReplay } from "../src/engine/machine";
import { replayFromFragment } from "../src/engine/replay";

const defs = { "bit-rain": normalizeCabinet(bitRainJson, "bit-rain"), carry: normalizeCabinet(carryJson, "carry") };
for (const link of process.argv.slice(2)) {
  const [, , cab, frag] = link.replace(/^#/, "").split("/");
  const def = defs[cab as keyof typeof defs];
  const r = replayFromFragment(frag!);
  const res = runReplay(circuitFor(def), def.maxTicks, r.seed, r.log, false);
  console.log(JSON.stringify({ cab, seed: r.seed, loggedTicks: r.log.length, score: res.score, ticks: res.ticks, over: res.over }));
}

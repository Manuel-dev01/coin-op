/**
 * Score bounds of the cabinets, computed from the behavioural models.
 *   CARRY    exact: for each of the 512 seeds (LFSR and beat free-run, so they depend only on seed and tick),
 *            explore every reachable (position, A released, score) under every press choice. Misses never help.
 *   BIT RAIN upper bound: every shift from the 7th on (a row needs 6 shifts to reach the bottom) is a catch.
 *            Also a beam search (a lower bound on best play) over 20 seeds, to see whether rounds are survivable.
 *   Distinct games: number of different frame sequences over all seeds (CARRY: perfect bot, 270 ticks;
 *            BIT RAIN: the cloud row alone, 120 ticks, which shows LFSR bits and does not depend on the player).
 *   npx tsx scripts/cabinet-bounds.ts
 */
import { carryJump, carryLfsrStep, carryMoves, carryNext, carryZero, CARRY_START_POS } from "../../circuits/carry/model.js";
import { bitrainCloud, bitrainLanes, bitrainLfsrStep, bitrainNext, bitrainPeriod, bitrainZero, type BitRainState } from "../../circuits/bitrain/model.js";

const TMAX = 340;
const CAP = 80; // scores tracked; above 63 the 6-bit register would have wrapped
const best = new Array<number>(TMAX + 1).fill(0); // best[T] = max over seeds of SCORE in the outputs of tick T
const at270: number[] = [];
for (let seed = 0; seed < 512; seed++) {
  let cur = new Uint8Array(32 * CAP);
  const key = (q: number, rel: number, s: number) => s * 32 + q * 2 + rel;
  cur[key(CARRY_START_POS, 1, 0)] = 1;
  let l = seed;
  let beat = 3;
  for (let t = 1; t <= TMAX; t++) {
    let top = 0; // cur holds the states before tick t
    for (let s = CAP - 1; s >= 0; s--)
      if (cur.subarray(s * 32, s * 32 + 32).some((x) => x)) {
        top = s;
        break;
      }
    best[t] = Math.max(best[t]!, top);
    if (t === 270) {
      at270.push(top);
      if (seed === 0) console.log(`CARRY: best possible SCORE for the stuck seed (SEED[8:0] = 0): ${top}`);
    }
    const nx = new Uint8Array(cur.length);
    for (let s = 0; s <= top && s < CAP - 1; s++)
      for (let q = 0; q < 16; q++)
        for (let rel = 0; rel < 2; rel++) {
          if (!cur[key(q, rel, s)]) continue;
          const mv = carryMoves(s, beat);
          nx[key((q + +mv) % 16, 1, s)] = 1; // A up
          if (q === 0 && rel) nx[key(carryJump(l, mv), 0, s + 1)] = 1; // hit
        }
    cur = nx;
    l = carryLfsrStep(l);
    beat = (beat + 1) % 4;
  }
}
at270.sort((a, b) => a - b);
let safe = 0;
while (safe < TMAX && best[safe + 1]! <= 63) safe++;
console.log(
  `CARRY: best possible SCORE at tick 270 over all 512 seeds: min ${at270[0]}, median ${at270[256]}, max ${at270[511]}; ` +
    `the 6-bit score cannot wrap for maxTicks <= ${safe}${safe === TMAX ? " (search limit)" : ""}`,
);

/** Upper bound on SCORE in the outputs of tick T (ticks 1..T-1 have been played). */
const rainBound = (T: number) => {
  let wait = 0;
  let s = 0;
  let shifts = 0;
  for (let t = 1; t < T; t++) {
    if (wait === 0) {
      const p = bitrainPeriod(s);
      if (++shifts >= 7) s++;
      wait = p - 1;
    } else wait--;
  }
  return s;
};
let T = 1;
while (rainBound(T + 1) <= 255) T++;
console.log(`BIT RAIN: SCORE at tick 270 <= ${rainBound(270)}; the 8-bit score cannot wrap for maxTicks <= ${T}`);

// ---- distinct games ----------------------------------------------------------------------------------------
const none = { left: false, right: false, a: false, b: false, reset: false, seed: 0 };
const carryGames = new Set<string>();
for (let seed = 0; seed < 512; seed++) {
  let st = carryNext(carryZero(), { ...none, reset: true, seed });
  let trace = "";
  for (let t = 1; t <= 270; t++) {
    trace += st.pos.toString(16);
    st = carryNext(st, { ...none, a: st.pos === 0 && st.released });
  }
  carryGames.add(trace);
}
const rainGames = new Set<string>();
for (let seed = 0; seed < 65536; seed++) {
  let l = seed ^ 1;
  let trace = "";
  for (let t = 0; t < 120; t++) {
    trace += bitrainLanes(bitrainCloud(l)).join("") + ",";
    l = bitrainLfsrStep(l);
  }
  rainGames.add(trace);
}
console.log(`distinct games: CARRY ${carryGames.size} of 512 used seed values (SEED[8:0]); BIT RAIN ${rainGames.size} of 65536`);

// ---- BIT RAIN beam search -----------------------------------------------------------------------------------
const WIDTH = 400;
const scores: number[] = [];
let survived = 0;
for (let n = 0; n < 20; n++) {
  let beam: BitRainState[] = [bitrainNext(bitrainZero(), { ...none, reset: true, seed: 0x1111 * (n % 15) + n + 2 })];
  let bestScore = 0;
  for (let t = 1; t < 270; t++) {
    const seen = new Map<string, BitRainState>();
    for (const st of beam)
      for (const dir of [0, 1, 2]) {
        const x = bitrainNext(st, { ...none, left: dir === 1, right: dir === 2 });
        bestScore = Math.max(bestScore, x.score);
        if (x.lost < 3) seen.set(`${x.player}|${x.lost}|${x.score}|${x.wait}|${x.rows.map((r) => (r ? r.kind + r.pair : "-")).join()}`, x);
      }
    beam = [...seen.values()].sort((a, b) => b.score - 6 * b.lost - (a.score - 6 * a.lost)).slice(0, WIDTH);
    if (!beam.length) break;
  }
  if (beam.length) survived++;
  scores.push(bestScore);
}
scores.sort((a, b) => a - b);
console.log(`BIT RAIN beam search (width ${WIDTH}, 20 seeds, 270 ticks): survived ${survived}/20; score min ${scores[0]}, median ${scores[10]}, max ${scores[19]}`);

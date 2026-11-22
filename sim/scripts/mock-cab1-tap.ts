/**
 * MOCK / TEST ONLY. "TAP" is a tiny CAB-1-compliant test circuit for the contract tests (docs/CONTRACTS.md).
 * It is NOT a launch cabinet and must never be listed on mainnet as a game.
 *
 * Writes contracts/test/fixtures/mock-cab1-tap.json: the netlist plus sim-computed trajectories (per-tick outputs,
 * 30-tick checkpoints = keccak256(canonical state), score, nTicks) for a few fixed seeds and input streams.
 *
 *   cd sim && npx tsx scripts/mock-cab1-tap.ts
 *
 * CAB-1 v0 pins (LSB-first): inputs [0]LEFT [1]RIGHT [2]A [3]B [4]RESET [5..20]SEED;
 * outputs [0..63]FRAME [64..79]SCORE [80..81]LIVES [82]OVER [83..85]SFX.
 *
 * Game (outputs are Moore: they show the state at the start of the tick):
 *  - RESET: score = 0, lives = 3, over = 0, lfsr = SEED.
 *  - Every tick the 16-bit LFSR shifts; LEFT is XORed into its feedback.
 *  - Rising edge of A: score += 1 + (lfsr[0] XOR RIGHT)   (so the seed, LEFT and RIGHT all matter).
 *  - Rising edge of B: lives -= 1; when lives goes 1 -> 0, over = 1. While over, score and lives freeze.
 */
import { writeFileSync } from "node:fs";
import { keccak256 } from "viem";
import { Builder, ZERO, type Sig } from "../src/builder.js";
import { buildCircuit, step } from "../src/circuit.js";
import { bytesToHex, packBits, unpackBits } from "../src/bits.js";

const N_IN = 21;
const N_OUT = 86;
const CHUNK = 30;

export function mockCab1Tap() {
  const b = new Builder(N_IN);
  const L = b.input(0), R = b.input(1), A = b.input(2), B = b.input(3), RST = b.input(4);
  const seed = Array.from({ length: 16 }, (_, i) => b.input(5 + i));
  const nrst = b.not(RST);

  const prevA = b.latch(), prevB = b.latch();
  const score = Array.from({ length: 16 }, () => b.latch());
  const lives = [b.latch(), b.latch()];
  const over = b.latch();
  const lfsr = Array.from({ length: 16 }, () => b.latch());

  const go = b.not(over.q);
  const riseA = b.and(A, b.not(prevA.q));
  const riseB = b.and(B, b.not(prevB.q));
  prevA.setD(A);
  prevB.setD(B);

  // LFSR x^16 + x^14 + x^13 + x^11 + 1 (as sim/src/spikes.ts lfsr16), LEFT XORed into the feedback.
  const fb = b.xor(b.xor(b.xor(lfsr[0]!.q, lfsr[2]!.q), b.xor(lfsr[3]!.q, lfsr[5]!.q)), L);
  for (let i = 0; i < 16; i++) lfsr[i]!.setD(b.mux(RST, seed[i]!, i === 15 ? fb : lfsr[i + 1]!.q));

  // Score: add 1 or 2 on a rising edge of A while not over.
  const sel = b.xor(lfsr[0]!.q, R);
  const hit = b.and(riseA, go);
  const inc0 = b.and(hit, b.not(sel));
  const inc1 = b.and(hit, sel);
  let carry: Sig = ZERO;
  for (let i = 0; i < 16; i++) {
    const s = score[i]!.q;
    let sum: Sig;
    if (i === 0) {
      sum = b.xor(s, inc0);
      carry = b.and(s, inc0);
    } else if (i === 1) {
      const x = b.xor(s, inc1);
      sum = b.xor(x, carry);
      carry = b.or(b.and(s, inc1), b.and(x, carry));
    } else {
      sum = b.xor(s, carry);
      carry = b.and(s, carry);
    }
    score[i]!.setD(b.and(sum, nrst));
  }

  // Lives: 2-bit down-counter on a rising edge of B while not over; RESET loads 3.
  const dec = b.and(riseB, go);
  const l0 = b.xor(lives[0]!.q, dec);
  const l1 = b.xor(lives[1]!.q, b.and(dec, b.not(lives[0]!.q)));
  lives[0]!.setD(b.or(l0, RST));
  lives[1]!.setD(b.or(l1, RST));
  const lastLife = b.and(lives[0]!.q, b.not(lives[1]!.q));
  over.setD(b.and(nrst, b.or(over.q, b.and(dec, lastLife))));

  const frame: Sig[] = [];
  for (let i = 0; i < 16; i++) frame.push(lfsr[i]!.q);
  for (let i = 0; i < 16; i++) frame.push(score[i]!.q);
  for (let i = 0; i < 8; i++) frame.push(b.xor(lfsr[i]!.q, score[i]!.q));
  while (frame.length < 64) frame.push(ZERO);
  b.outputs([...frame, ...score.map((l) => l.q), lives[0]!.q, lives[1]!.q, over.q, riseA, riseB, L]);
  return b.build();
}

type Nib = number; // bit0 LEFT, bit1 RIGHT, bit2 A, bit3 B

function tickInputs(t: number, seed: number, nibs: Nib[]): Uint8Array {
  const bits = new Array(N_IN).fill(0);
  if (t === 0) {
    bits[4] = 1;
    for (let i = 0; i < 16; i++) bits[5 + i] = (seed >> i) & 1;
  } else {
    const n = nibs[t - 1]!;
    for (let i = 0; i < 4; i++) bits[i] = (n >> i) & 1;
  }
  return packBits(bits);
}

function packReplay(nibs: Nib[]): Uint8Array {
  const out = new Uint8Array(Math.ceil(nibs.length / 2));
  nibs.forEach((n, i) => (out[i >> 1]! |= (n & 15) << ((i & 1) * 4)));
  return out;
}

const field = (bits: Uint8Array, off: number, w: number) => {
  let v = 0;
  for (let i = 0; i < w; i++) v |= bits[off + i]! << i;
  return v;
};

/** Plays nibs (gameplay ticks 1..) and cuts the round at the first OVER tick or at maxTicks (CAB-1 §Round). */
function play(c: ReturnType<typeof mockCab1Tap>, seed: number, nibs: Nib[], maxTicks: number) {
  const circ = buildCircuit(c.netlist, c.nIn, c.nOut);
  let s = new Uint8Array(Math.ceil(c.nState / 8));
  const ticks: { t: number; state: string; inputs: string; outputs: string }[] = [];
  const stateHashes: string[] = [keccak256(s)];
  let nTicks = maxTicks;
  let score = 0;
  let lives = 0;
  let over = false;
  for (let t = 0; t <= maxTicks; t++) {
    const inp = tickInputs(t, seed, nibs);
    const r = step(circ, s, inp);
    ticks.push({ t, state: bytesToHex(s), inputs: bytesToHex(inp), outputs: bytesToHex(r.outputs) });
    s = r.newState;
    stateHashes.push(keccak256(s)); // hash of the state at the start of tick t+1
    const ob = unpackBits(r.outputs, N_OUT);
    score = field(ob, 64, 16);
    lives = field(ob, 80, 2);
    over = t >= 1 && ob[82] === 1;
    if (over) {
      nTicks = t;
      break;
    }
  }
  const total = nTicks + 1;
  const nChunks = Math.ceil(total / CHUNK);
  const checkpoints = Array.from({ length: nChunks }, (_, j) => stateHashes[Math.min(CHUNK * (j + 1), total)]!);
  const used = nibs.slice(0, nTicks);
  while (used.length < nTicks) used.push(0);
  return {
    seed,
    maxTicks,
    nTicks,
    over,
    score,
    lives,
    inputs: bytesToHex(packReplay(used)),
    checkpoints,
    zeroStateHash: stateHashes[0],
    ticks,
  };
}

/** Deterministic xorshift so the fixture is reproducible. */
function rng(seed: number) {
  let x = seed >>> 0 || 1;
  return () => ((x ^= x << 13), (x ^= x >>> 17), (x ^= x << 5), (x >>> 0) / 2 ** 32);
}

function randomNibs(n: number, seed: number, bAt: number[]): Nib[] {
  const r = rng(seed);
  const out: Nib[] = [];
  for (let i = 0; i < n; i++) {
    let v = 0;
    if (r() < 0.3) v |= 1; // LEFT
    if (r() < 0.3) v |= 2; // RIGHT
    if (i % 2 === 0 && r() < 0.8) v |= 4; // A pulses -> rising edges
    out.push(v);
  }
  for (const t of bAt) {
    out[t]! |= 8;
    if (t + 1 < n) out[t + 1]! &= ~8; // ensure an edge
  }
  return out;
}

const c = mockCab1Tap();
const nNand = c.gates - c.nState;
const scenarios = {
  // OVER ends the round: three B edges, the last at gameplay tick 95 -> over shows at tick 96.
  over: play(c, 0xace1, randomNibs(140, 7, [9, 40, 94]), 270),
  // Never over: the round runs to maxTicks = 75 (3 chunks: 76 ticks incl. the RESET tick).
  maxTicks: play(c, 0x1234, randomNibs(75, 11, []), 75),
  // Short round for cheap unit tests: over after 3 quick B presses.
  short: play(c, 0x0042, [4, 0, 4, 8, 0, 8, 0, 4, 8, 0, 0, 0], 270),
};
const out = {
  note: "MOCK/TEST circuit for contract tests only (sim/scripts/mock-cab1-tap.ts). Not a launch cabinet.",
  nIn: c.nIn,
  nOut: c.nOut,
  nState: c.nState,
  gates: c.gates,
  nNand,
  nLatch: c.nState,
  netlist: bytesToHex(c.netlist),
  scenarios,
};
writeFileSync(new URL("../../contracts/test/fixtures/mock-cab1-tap.json", import.meta.url), JSON.stringify(out, null, 1) + "\n");
console.log(`mock-cab1-tap: ${c.gates} cells (${nNand} NAND + ${c.nState} LATCH), netlist ${c.netlist.length} B`);
for (const [k, v] of Object.entries(scenarios))
  console.log(`  ${k}: seed ${v.seed} nTicks ${v.nTicks}/${v.maxTicks} score ${v.score} lives ${v.lives} chunks ${v.checkpoints.length}`);

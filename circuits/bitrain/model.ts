/**
 * BIT RAIN behavioural model, written from the rules in docs/CABINETS.md (not from the gate structure).
 * One call to `bitrainStep` is one tick; outputs come from the state before the tick (Moore, docs/CAB1.md).
 */
export type CabInputs = { left: boolean; right: boolean; a: boolean; b: boolean; reset: boolean; seed: number };
export type CabOutputs = { frame: bigint; score: number; lives: number; over: boolean; sfx: number };

/** One field row: an object of some kind in one of the four lane pairs. */
export type Kind = "none" | "left" | "right" | "glitch";
export type Drop = { pair: number; kind: Kind };
const KINDS: Kind[] = ["none", "left", "right", "glitch"]; // index = the two kind bits

export type BitRainState = {
  rows: (Drop | null)[]; // index 0..5 = frame rows 1..6; null = cleared by RESET
  player: number; // lane 0..7
  lfsr: number; // 16 bits
  score: number; // 0..255
  lost: number; // 0..3
  over: boolean;
  wait: number; // ticks until the next shift, 0..3
  sfx: number; // 0 none, 1 caught a bit, 2 hit by a glitch
};

export const BITRAIN_ROWS = 6;
export const BITRAIN_START_LANE = 3;
export const BITRAIN_LIVES = 3;

export function bitrainZero(): BitRainState {
  return { rows: Array(BITRAIN_ROWS).fill(null), player: 0, lfsr: 0, score: 0, lost: 0, over: false, wait: 0, sfx: 0 };
}

/** x^16 + x^14 + x^13 + x^11 + 1, shifting right: new bit 15 = bit0 ^ bit2 ^ bit3 ^ bit5. */
export function bitrainLfsrStep(l: number): number {
  return (l >> 1) | (((l ^ (l >> 2) ^ (l >> 3) ^ (l >> 5)) & 1) << 15);
}

/** The cloud (frame row 0): what the LFSR would drop on this tick. */
export function bitrainCloud(l: number): Drop {
  const bit = (i: number) => (l >> i) & 1;
  return { pair: 2 * bit(9) + bit(12), kind: KINDS[2 * bit(15) + bit(6)]! };
}

/** Lanes covered by a row. */
export function bitrainLanes(r: Drop | null): number[] {
  if (!r || r.kind === "none") return [];
  if (r.kind === "glitch") return [2 * r.pair, 2 * r.pair + 1];
  return [2 * r.pair + (r.kind === "right" ? 1 : 0)];
}

/** Ticks per field shift: 4 for scores 0..7, 3 for 8..15, 2 for 16..23, 1 from 24 on. */
export function bitrainPeriod(score: number): number {
  return Math.max(1, 4 - Math.floor(score / 8));
}

export function bitrainView(s: BitRainState): CabOutputs {
  let frame = (1n << 64n) - 1n; // reverse video: everything lit, objects and player dark
  const dark = (row: number, lane: number) => {
    frame &= ~(1n << BigInt(row * 8 + lane));
  };
  [bitrainCloud(s.lfsr), ...s.rows].forEach((r, row) => bitrainLanes(r).forEach((lane) => dark(row, lane)));
  dark(7, s.player);
  return { frame, score: s.score, lives: BITRAIN_LIVES - s.lost, over: s.over, sfx: s.sfx };
}

export function bitrainNext(s: BitRainState, i: CabInputs): BitRainState {
  if (i.reset) return { ...bitrainZero(), player: BITRAIN_START_LANE, lfsr: (i.seed & 0xffff) ^ 1 };
  // No lives left: the first such tick (OVER still 0) shuts the chip down, later ones change nothing.
  if (s.lost === BITRAIN_LIVES) return { ...s, lfsr: 0, over: true, wait: 0, sfx: 0 };
  const shift = s.wait === 0;
  const landing = shift ? s.rows[BITRAIN_ROWS - 1]! : null;
  const touched = bitrainLanes(landing).includes(s.player);
  const hurt = touched && landing!.kind === "glitch";
  const caught = touched && !hurt;
  const dir = (i.right ? 1 : 0) - (i.left ? 1 : 0);
  return {
    rows: shift ? [bitrainCloud(s.lfsr), ...s.rows.slice(0, -1)] : s.rows,
    player: Math.min(7, Math.max(0, s.player + dir)),
    lfsr: bitrainLfsrStep(s.lfsr),
    score: (s.score + (caught ? 1 : 0)) % 256,
    lost: s.lost + (hurt ? 1 : 0),
    over: false,
    wait: shift ? bitrainPeriod(s.score) - 1 : s.wait - 1,
    sfx: caught ? 1 : hurt ? 2 : 0,
  };
}

export function bitrainStep(s: BitRainState, i: CabInputs): { out: CabOutputs; next: BitRainState } {
  return { out: bitrainView(s), next: bitrainNext(s, i) };
}

/** The register encoding of circuits/bitrain/bitrain.v, for state parity. */
export function bitrainRegs(s: BitRainState): Record<string, bigint> {
  let H = 0n;
  let Lo = 0n;
  s.rows.forEach((r, i) => {
    if (!r) return;
    H |= 1n << BigInt(4 * i + r.pair);
    Lo |= BigInt(KINDS.indexOf(r.kind)) << BigInt(2 * i);
  });
  return { H, Lo, P: BigInt(s.player), l: BigInt(s.lfsr), s: BigInt(s.score), k: BigInt(s.lost), o: s.over ? 1n : 0n, d: BigInt(s.wait), f: BigInt(s.sfx) };
}

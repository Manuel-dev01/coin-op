/**
 * Replay codec. A replay is (seed, input log); the log holds 4 button bits per gameplay tick.
 *
 * Packed log ("replay bytes", the part that goes to calldata): the bit stream b[4t + k] = button k of gameplay
 * tick t (t = 0 is the first tick after RESET), packed LSB-first exactly like TapeOut IO, i.e. tick t lives in
 * byte t >> 1, low nibble for even t, high nibble for odd t. 270 ticks -> 135 bytes.
 * This matches contracts/src/Cab1.sol (inputsAt / isCanonicalReplay: tick 1 = low nibble of byte 0, zero padding).
 *
 * Share blob (URL fragment only, not calldata): version u8 = 1 · seed u16 BE · nTicks u16 BE · packed log,
 * base64url without padding.
 */
export type Replay = { seed: number; log: number[] };

export const REPLAY_VERSION = 1;

export function packInputLog(log: ArrayLike<number>): Uint8Array {
  const out = new Uint8Array(Math.ceil(log.length / 2));
  for (let t = 0; t < log.length; t++) {
    const v = log[t]!;
    if (!Number.isInteger(v) || v < 0 || v > 15) throw new RangeError(`tick ${t}: buttons ${v} is not a nibble`);
    out[t >> 1]! |= t & 1 ? v << 4 : v;
  }
  return out;
}

export function unpackInputLog(bytes: Uint8Array, nTicks: number): number[] {
  if (nTicks < 0 || Math.ceil(nTicks / 2) > bytes.length) throw new RangeError(`need ${Math.ceil(nTicks / 2)} bytes for ${nTicks} ticks, have ${bytes.length}`);
  const log: number[] = [];
  for (let t = 0; t < nTicks; t++) log.push(t & 1 ? bytes[t >> 1]! >> 4 : bytes[t >> 1]! & 15);
  return log;
}

export function encodeReplay(r: Replay): Uint8Array {
  if (!Number.isInteger(r.seed) || r.seed < 0 || r.seed > 0xffff) throw new RangeError(`seed ${r.seed} is not u16`);
  if (r.log.length > 0xffff) throw new RangeError("log too long");
  const packed = packInputLog(r.log);
  const out = new Uint8Array(5 + packed.length);
  out[0] = REPLAY_VERSION;
  out[1] = r.seed >> 8;
  out[2] = r.seed & 255;
  out[3] = r.log.length >> 8;
  out[4] = r.log.length & 255;
  out.set(packed, 5);
  return out;
}

export function decodeReplay(b: Uint8Array): Replay {
  if (b.length < 5) throw new RangeError("replay blob too short");
  if (b[0] !== REPLAY_VERSION) throw new RangeError(`unknown replay version ${b[0]}`);
  const seed = (b[1]! << 8) | b[2]!;
  const n = (b[3]! << 8) | b[4]!;
  const packed = b.subarray(5);
  if (packed.length !== Math.ceil(n / 2)) throw new RangeError(`replay length mismatch: ${packed.length} bytes for ${n} ticks`);
  if (n & 1 && packed[packed.length - 1]! >> 4) throw new RangeError("non-zero padding nibble");
  return { seed, log: unpackInputLog(packed, n) };
}

export function toBase64Url(b: Uint8Array): string {
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64Url(s: string): Uint8Array {
  const t = s.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(t + "===".slice((t.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export const replayToFragment = (r: Replay) => toBase64Url(encodeReplay(r));
export const replayFromFragment = (s: string) => decodeReplay(fromBase64Url(s));

/**
 * How many wallet addresses must be generated to get the same per-player seed as another player?
 * Mirrors Cab1.seedFor(tournamentSeed, cabinetId, player). Addresses are synthetic; no keys. `tsx scripts/seed-grind.ts`
 */
import { encodeAbiParameters, keccak256, type Address, type Hex } from "viem";

const T: Hex = keccak256("0x01");
const params = [{ type: "bytes32" }, { type: "uint256" }, { type: "address" }] as const;
const seed = (a: Address) => parseInt(keccak256(encodeAbiParameters(params, [T, 1n, a])).slice(-4), 16);
const addr = (n: number) => `0x${keccak256(`0x${n.toString(16).padStart(64, "0")}`).slice(26)}` as Address;
const target = seed("0x1111111111111111111111111111111111111111");

for (const [label, mask, runs] of [["16-bit seed", 0xffff, 5], ["9 bits (CARRY uses SEED[8:0])", 0x1ff, 40]] as const) {
  const t0 = Date.now();
  let total = 0;
  for (let r = 0; r < runs; r++) {
    let n = 1;
    while ((seed(addr(r * 1e7 + n)) & mask) !== (target & mask)) n++;
    total += n;
  }
  console.log(`${label}: mean ${Math.round(total / runs)} addresses, ${((Date.now() - t0) / 1000 / runs).toFixed(2)} s (${runs} runs)`);
}

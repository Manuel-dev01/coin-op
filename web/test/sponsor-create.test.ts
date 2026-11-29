// Sponsor calculator follows TournamentHub's rules; the creator check uses the real CAB-1 and listing limits.
import { describe, expect, it } from "vitest";
import { cabinets } from "../src/cabinets";
import { legs, splitOk } from "../src/ui/pages/Sponsor";
import { lintCabinet } from "../src/ui/pages/Create";

describe("sponsor calculator", () => {
  it("legs always sum to the pool, amounts round down, the rest goes back to the sponsor", () => {
    for (const pool of [1n, 7n, 50_000_000n, 123_456_789n]) {
      const L = legs(pool, [5000, 2500, 1000], 1000, 500);
      expect(L.prizes.reduce((a, b) => a + b, 0n) + L.creator + L.platform + L.refund).toBe(pool);
      expect(L.prizes[0]).toBe((pool * 5000n) / 10000n);
      expect(L.refund >= 0n).toBe(true);
    }
  });
  it("splitOk mirrors createTournament's BadParams checks", () => {
    expect(splitOk([5000, 2500, 1000], 1000, 500)).toBe(true);
    expect(splitOk([], 0, 0)).toBe(false);
    expect(splitOk(Array(11).fill(100), 0, 0)).toBe(false);
    expect(splitOk([0], 0, 0)).toBe(false);
    expect(splitOk([9000], 1000, 1)).toBe(false);
    expect(splitOk([9000], 1000, 0)).toBe(true);
  });
});

describe("creator check", () => {
  it("passes the launch cabinets", () => {
    for (const d of cabinets.filter((c) => !c.demo)) {
      const r = lintCabinet(d);
      expect(r.def?.id).toBe(d.id);
      expect(r.lints.every((l) => l.ok)).toBe(true);
    }
  });
  it("rejects non-CAB-1 files and over-limit rounds", () => {
    expect(lintCabinet({ netlistHex: "0x", nIn: 3, nOut: 2 }).def).toBeNull();
    expect(lintCabinet("hello").def).toBeNull();
    const br = cabinets.find((c) => c.id === "bit-rain")!;
    const r = lintCabinet({ ...br, maxTicks: 5000 });
    expect(r.def).toBeNull();
    expect(r.lints.some((l) => !l.ok && /5000/.test(l.text))).toBe(true);
  });
});

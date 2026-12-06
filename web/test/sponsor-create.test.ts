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

import { decodeFunctionData, encodeEventTopics, encodeAbiParameters, type Address, type Hex } from "viem";
import { createData, DURATIONS, erc20Abi, GUARDED_BOND, nextStep, planParams, sponsorAbi, tidFromReceipt, USDT0, approveData } from "../src/lib/sponsorFlow";

describe("sponsor funding flow", () => {
  const HUB = "0x5751d48dBdda49bAC6360f14186842E77B5D3Fd5" as Address;
  const ME = "0x1c300168D7B743b38c2a17B28aC944910C71Af13" as Address;
  const ok = { paused: false, allowed: true, balance: 50_000_000n, allowance: 0n, okb: 10n ** 16n, now: 1_796_600_000n };

  it("plans exactly what createTournament accepts: free entry, guarded bond, 0% creator and platform", () => {
    const p = planParams({ cabinetId: 1n, pool: 25_000_000n, prizeBps: [5000, 3000, 2000], duration: "h24", now: ok.now });
    expect(p).toMatchObject({ cabinetId: 1n, token: USDT0, pool: 25_000_000n, entryFee: 0n, start: ok.now, end: ok.now + 86_400n, bond: GUARDED_BOND, creatorBps: 0, platformBps: 0, perPlayerSeed: false });
    for (const d of Object.values(DURATIONS)) {
      expect(d.reveal).toBeGreaterThanOrEqual(600); // MIN_REVEAL_WINDOW
      expect(d.reveal).toBeLessThanOrEqual(2 * 86_400); // MAX_REVEAL_WINDOW
      expect(d.secs).toBeLessThanOrEqual(30n * 86_400n); // MAX_DURATION
    }
    expect(splitOk(p.prizeBps, p.creatorBps, p.platformBps)).toBe(true);
  });

  it("round-trips the createTournament and approve calldata", () => {
    const p = planParams({ cabinetId: 2n, pool: 7n, prizeBps: [10000], duration: "h1", now: 100n });
    const d = decodeFunctionData({ abi: sponsorAbi, data: createData(p) });
    expect(d.functionName).toBe("createTournament");
    expect((d.args![0] as { pool: bigint; end: bigint }).end).toBe(3700n);
    const a = decodeFunctionData({ abi: erc20Abi, data: approveData(HUB, 7n) });
    expect(a.args).toEqual([HUB, 7n]);
  });

  it("picks the next step: connect, blockers, approve, then create", () => {
    expect(nextStep(null, null, 1n)).toBe("connect");
    expect(nextStep({ ...ok, paused: true }, ME, 1n)).toBe("paused");
    expect(nextStep({ ...ok, allowed: false }, ME, 1n)).toBe("notAllowed");
    expect(nextStep(ok, ME, null)).toBe("noPool");
    expect(nextStep(ok, ME, 0n)).toBe("noPool");
    expect(nextStep(ok, ME, 60_000_000n)).toBe("short");
    expect(nextStep({ ...ok, okb: 0n }, ME, 1n)).toBe("gas");
    expect(nextStep(ok, ME, 1n)).toBe("approve");
    expect(nextStep({ ...ok, allowance: 1n }, ME, 1n)).toBe("create");
  });

  it("reads the new tournament id from the receipt, only from the hub's own event", () => {
    const topics = encodeEventTopics({ abi: sponsorAbi, eventName: "TournamentCreated", args: { tid: 3n, cabinetId: 1n, sponsor: ME } }) as Hex[];
    const data = encodeAbiParameters([{ type: "address" }, { type: "uint256" }, { type: "uint64" }, { type: "uint64" }, { type: "address" }], [USDT0, 5n, 1n, 2n, ME]);
    const log = { address: HUB.toLowerCase(), topics, data };
    expect(tidFromReceipt(HUB, { status: "0x1", logs: [log] })).toBe(3n);
    expect(tidFromReceipt(HUB, { status: "0x1", logs: [{ ...log, address: USDT0 }] })).toBeNull();
  });
});

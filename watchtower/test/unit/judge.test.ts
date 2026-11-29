import { describe, expect, it } from "vitest";
import { hexToBytes } from "@coin-op/sim";
import { buildRun } from "@coin-op/engine/claim";
import { unpackInputLog } from "@coin-op/engine/replay";
import { buildCircuit } from "@coin-op/sim";
import { keccak256 } from "viem";
import { checkShape, chunkCount, chunkRange, judgeSim, MalformedClaim, selfCheck, zeroState } from "../../src/judge";
import { asExecuted, chips, CHIPS, forge, honestRun, logOf, randomLog, tap, type Forgery } from "../helpers/claims";

const MAX = 270;
const FORGERIES: Forgery[] = ["BadCheckpoint", "EarlyOver", "NotOver", "WrongScore"];

describe.each(CHIPS)("%s", (chip) => {
  const { circuit, rounds } = chips[chip];
  const round = (seed: number) => ({ seed, maxTicks: MAX, nState: circuit.info.nState });

  it("accepts the recorded rounds of the fixture", () => {
    for (const r of rounds) {
      const run = buildRun(circuit, MAX, r.seed, unpackInputLog(hexToBytes(r.replay), r.nTicks));
      const j = judgeSim(circuit, run, round(r.seed));
      expect(j.verdict).toBe("Holds");
      expect(j.score).toBe(run.score);
      expect(j.states).toHaveLength(j.chunks + 1);
      expect(keccak256(j.states[1]!)).toBe(run.checkpoints[0]);
      expect(selfCheck(circuit, run, round(r.seed), "Holds")).toBeNull();
    }
  });

  it("accepts 60 random honest games", () => {
    for (let i = 0; i < 60; i++) {
      const run = buildRun(circuit, MAX, i * 977, randomLog(i, MAX));
      expect(judgeSim(circuit, run, round(i * 977)).verdict).toBe("Holds");
    }
  });

  it.each(FORGERIES)("refutes a %s forgery, at the right chunk and start state", (kind) => {
    for (const seed of [2, 4242, 65535]) {
      const run = honestRun(circuit, MAX, seed, { dies: true, from: seed });
      const bad = forge(circuit, seed, run, kind);
      const j = judgeSim(circuit, bad, round(seed));
      expect(j.verdict).toBe(kind);
      const expected = kind === "BadCheckpoint" ? 1 : kind === "EarlyOver" ? Math.floor(run.nTicks / 30) : chunkCount(bad.nTicks) - 1;
      expect(j.badChunk).toBe(expected);
      const start = expected === 0 ? keccak256(zeroState(circuit.info.nState)) : bad.checkpoints[expected - 1];
      expect(keccak256(j.stateAtChunkStart!)).toBe(start);
      expect(selfCheck(circuit, bad, round(seed), j.verdict)).toBeNull();
    }
  });

  it("finds one wrong checkpoint anywhere", () => {
    const run = honestRun(circuit, MAX, 7, { tries: 20 });
    run.checkpoints.forEach((h, k) => {
      const cps = [...run.checkpoints];
      cps[k] = keccak256(h);
      const j = judgeSim(circuit, { ...run, checkpoints: cps }, round(7));
      expect([j.verdict, j.badChunk]).toEqual(["BadCheckpoint", k]);
    });
  });

  it("refutes a score that is off by one, in both directions, and the run of another seed", () => {
    const run = honestRun(circuit, MAX, 9, { dies: true });
    for (const d of [-1, 1]) expect(judgeSim(circuit, { ...run, score: run.score + d }, round(9)).verdict).toBe("WrongScore");
    expect(judgeSim(circuit, run, round(10)).verdict).not.toBe("Holds");
  });

  it("refutes a replay with one changed button that matters", () => {
    const run = honestRun(circuit, MAX, 21, { dies: true });
    const log = logOf(run);
    let changed = 0;
    for (let t = 0; t < log.length; t += 10) {
      const other = [...log];
      other[t]! ^= 15;
      const forged = { ...asExecuted(circuit, 21, other, run.nTicks), score: run.score, checkpoints: run.checkpoints };
      const same = asExecuted(circuit, 21, other, run.nTicks).checkpoints.every((h, i) => h === run.checkpoints[i]);
      if (same) continue; // the button was ignored at that moment
      changed++;
      expect(judgeSim(circuit, forged, round(21)).verdict).toBe("BadCheckpoint");
    }
    expect(changed).toBeGreaterThan(0);
  });

  it("EarlyOver beats a wrong score; a game that ends on the last tick or at maxTicks holds", () => {
    const run = honestRun(circuit, MAX, 33, { dies: true });
    const late = { ...asExecuted(circuit, 33, logOf(run), run.nTicks + 1), score: 1 };
    expect(judgeSim(circuit, late, round(33)).verdict).toBe("EarlyOver");
    // the same game under a shorter maxTicks: it stops before OVER, and that is fine
    const n = run.nTicks - 3;
    const cut = asExecuted(circuit, 33, logOf(run), n);
    expect(judgeSim(circuit, cut, { ...round(33), maxTicks: n }).verdict).toBe("Holds");
    expect(judgeSim(circuit, cut, { ...round(33), maxTicks: n + 1 }).verdict).toBe("NotOver");
  });

  it("chunk edges: rounds of 1, 28, 29, 30, 59, 60 and 270 ticks", () => {
    for (const n of [1, 28, 29, 30, 59, 60, 270]) {
      const run = asExecuted(circuit, 5, [], n);
      const j = judgeSim(circuit, run, { ...round(5), maxTicks: n });
      const dies = buildRun(circuit, n, 5, new Array(n).fill(0)).nTicks < n;
      expect(j.verdict).toBe(dies ? "EarlyOver" : "Holds");
      expect(chunkCount(n)).toBe(Math.floor(n / 30) + 1);
      const last = chunkRange(n, chunkCount(n) - 1);
      expect(last.from + last.n).toBe(n + 1);
    }
  });

  it("rejects malformed shapes instead of judging them", () => {
    const run = honestRun(circuit, MAX, 3, { dies: true });
    const bad = [
      { ...run, nTicks: 0 }, { ...run, nTicks: MAX + 1 }, { ...run, inputsPacked: (run.inputsPacked + "00") as `0x${string}` },
      { ...run, inputsPacked: "0x" as const }, { ...run, checkpoints: run.checkpoints.slice(1) }, { ...run, checkpoints: [...run.checkpoints, run.checkpoints[0]!] },
    ];
    for (const b of bad) expect(() => judgeSim(circuit, b, round(3))).toThrow(MalformedClaim);
    expect(() => checkShape({ ...asExecuted(circuit, 3, [], 1), inputsPacked: "0x10" }, round(3))).toThrow(/padding/);
    expect(() => judgeSim(circuit, run, { ...round(3), nState: 5 })).toThrow(MalformedClaim);
  });

  it("rejects an overlong replay even when its byte and checkpoint counts are consistent", () => {
    const overlong = asExecuted(circuit, 3, [], MAX + 1);
    expect(() => checkShape(overlong, round(3))).toThrow(/nTicks/);
  });
});

it("selfCheck notices a judge that says the wrong thing", () => {
  const { circuit } = chips.carry;
  const r = { seed: 3, maxTicks: MAX, nState: circuit.info.nState };
  const run = honestRun(circuit, MAX, 3, { dies: true });
  expect(selfCheck(circuit, { ...run, score: run.score + 1 }, r, "Holds")).toMatch(/different claim/);
  expect(selfCheck(circuit, run, r, "WrongScore")).toMatch(/rebuilds exactly/);
  for (const k of FORGERIES) expect(selfCheck(circuit, forge(circuit, 3, run, k), r, "Holds")).toMatch(/different claim/);
});

it("agrees with the checkpoints the contract tests use (MOCK TAP circuit)", () => {
  const j = tap();
  const circuit = buildCircuit(hexToBytes(j.netlist), 21, 86);
  for (const name of ["short", "over", "maxTicks"]) {
    const s = j.scenarios[name];
    const claim = { score: s.score, nTicks: s.nTicks, inputsPacked: s.inputs, checkpoints: s.checkpoints };
    expect(judgeSim(circuit, claim, { seed: s.seed, maxTicks: s.maxTicks, nState: circuit.info.nState }).verdict).toBe("Holds");
  }
});

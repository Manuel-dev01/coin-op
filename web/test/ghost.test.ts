import { describe, expect, it } from "vitest";
import { circuitFor, normalizeCabinet } from "../src/engine/cabinet";
import { bitRainBot, lookaheadBot } from "../src/engine/bots";
import { Machine, runReplay } from "../src/engine/machine";
import { encodeReplay, fromBase64Url, replayFromFragment, replayToFragment, toBase64Url } from "../src/engine/replay";
import { cleanGhostName, ghostHash, GhostError, GhostRunner, ghostUrl, LOBBY_URL, parseGhost, scoreGhost } from "../src/engine/ghost";
import { getGhosts, recordGhost, recordGhostAttempt, resetGhostCache } from "../src/lib/ghosts";
import { parseHash } from "../src/lib/router";
import bitRain from "../src/cabinets/bit-rain.json";
import carry from "../src/cabinets/carry.json";

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => ((s ^= s << 13), (s ^= s >>> 17), (s ^= s << 5), (s >>> 0) / 2 ** 32);
}

const cabs = [normalizeCabinet(bitRain), normalizeCabinet(carry)];

/** A live round as PlaySession plays it: one Machine fed button presses tick by tick until it finishes. */
function play(def: (typeof cabs)[number], seed: number, r: () => number) {
  const c = circuitFor(def);
  const m = new Machine(c, def.maxTicks, seed);
  while (!m.finished) m.tick(def.id === "bit-rain" ? bitRainBot(m.out.frame, !!def.palette.invert, r) : r() < 0.85 ? lookaheadBot(m, c) : r() < 0.5 ? 1 : 0);
  return m;
}

describe.each(cabs)("ghost on $id", (def) => {
  it("round-trips a fragment and recomputes the played score", () => {
    for (const seed of [1, 0x2b1d, 0xffff, 40000]) {
      const m = play(def, seed, rng(seed));
      const fragment = replayToFragment({ seed: m.seed, log: [...m.log] });
      const g = parseGhost(def, fragment);
      expect(g.replay).toEqual({ seed: m.seed, log: [...m.log] });
      expect(g.score).toBe(m.score);
      expect(g.nTicks).toBe(m.log.length);
      expect(g.over).toBe(m.out.over);
      expect(replayToFragment(g.replay)).toBe(fragment);
    }
  });

  it("scores any well-formed edit by running the chip, never by trusting it", () => {
    const m = play(def, 777, rng(3));
    const log = [...m.log];
    const i = Math.min(5, log.length - 1);
    log[i] = log[i]! ^ 0b1011;
    const r = runReplay(circuitFor(def), def.maxTicks, 777, log, false);
    const cut = log.slice(0, r.ticks);
    expect(scoreGhost(def, { seed: 777, log: cut }).score).toBe(r.score);
  });

  it("rejects tampered or non-canonical fragments", () => {
    const m = play(def, 9, rng(9));
    const good = encodeReplay({ seed: 9, log: [...m.log] });
    const bad = (b: Uint8Array) => () => parseGhost(def, toBase64Url(b));
    const v = good.slice();
    v[0] = 2;
    expect(bad(v)).toThrow(GhostError); // unknown version
    expect(bad(good.slice(0, good.length - 1))).toThrow(GhostError); // truncated
    expect(() => parseGhost(def, "%%%")).toThrow(GhostError); // not base64url
    expect(() => parseGhost(def, toBase64Url(new Uint8Array([1, 0, 9])))).toThrow(GhostError); // too short
    // inputs after the round ended
    if (def.id === "bit-rain") {
      const o = play(def, 4242, rng(42)); // ends on OVER at tick 131 (bot run)
      expect(o.out.over).toBe(true);
      expect(scoreGhost(def, { seed: 4242, log: [...o.log] }).over).toBe(true);
      expect(() => scoreGhost(def, { seed: 4242, log: [...o.log, 0] })).toThrow(/after the round ended/);
    }
    // a round that stops before it ended
    expect(() => scoreGhost(def, { seed: 9, log: m.log.slice(0, 3) })).toThrow(/before the round ended/);
    expect(() => scoreGhost(def, { seed: 9, log: [] })).toThrow(GhostError);
    expect(() => scoreGhost(def, { seed: 9, log: new Array(def.maxTicks + 1).fill(0) })).toThrow(/at most/);
  });

  it("GhostRunner steps the ghost's Machine in lockstep and restarts for a rematch", () => {
    const m = play(def, 4242, rng(42));
    const g = parseGhost(def, replayToFragment({ seed: 4242, log: [...m.log] }));
    const ref = runReplay(circuitFor(def), def.maxTicks, 4242, g.replay.log, true).history;
    const r = new GhostRunner(def, g);
    for (let t = 0; t <= g.nTicks; t++) {
      expect([...r.outAt(t)!.frame]).toEqual([...ref[t]!.out.frame]);
      expect(r.scoreAt(t)).toBe(ref[t]!.out.score);
    }
    expect(r.outBy(g.nTicks)).toBe(false);
    if (g.nTicks < def.maxTicks) {
      expect(r.outAt(g.nTicks + 1)).toBeNull();
      expect(r.outBy(def.maxTicks)).toBe(true);
      expect(r.scoreAt(def.maxTicks)).toBe(g.score);
    }
    expect([...r.outAt(0)!.frame]).toEqual([...ref[0]!.out.frame]); // back to the start
    expect([...r.outAt(3)!.frame]).toEqual([...ref[3]!.out.frame]);
  });
});

describe("ghost links", () => {
  const frag = replayToFragment({ seed: 5, log: [1, 2, 3] });

  it("routes as #/ghost/<cabinet>/<fragment> and parses back", () => {
    expect(ghostHash("bit-rain", frag)).toBe(`#/ghost/bit-rain/${frag}`);
    const r = parseHash(ghostHash("carry", frag, "Ada 林"));
    expect(r.parts).toEqual(["ghost", "carry", frag]);
    expect(r.query.get("n")).toBe("Ada 林");
    expect(replayFromFragment(r.parts[2]!)).toEqual({ seed: 5, log: [1, 2, 3] });
  });

  it("builds absolute links outside a browser from the lobby site, or from a given base", () => {
    expect(LOBBY_URL).toBe("https://1-2-441.tapekit.org/");
    expect(ghostUrl("bit-rain", frag)).toBe(`https://1-2-441.tapekit.org/#/ghost/bit-rain/${frag}`);
    expect(ghostUrl("bit-rain", frag, null, "https://x.example/a/#/old")).toBe(`https://x.example/a/#/ghost/bit-rain/${frag}`);
  });

  it("cleans untrusted names: no control or bidi characters, at most 16 characters", () => {
    expect(cleanGhostName("  a‮b\u0007 c  ")).toBe("ab c");
    expect(cleanGhostName("x".repeat(40))).toBe("x".repeat(16));
    expect(cleanGhostName("🎮".repeat(20))).toBe("🎮".repeat(16));
    expect(cleanGhostName("​")).toBeNull();
    expect(cleanGhostName(null)).toBeNull();
    expect(ghostHash("carry", frag, "\u0000")).toBe(`#/ghost/carry/${frag}`);
  });

  it("base64url fragments contain no route separators", () => {
    const m = play(cabs[0]!, 1234, rng(1));
    const f = replayToFragment({ seed: 1234, log: [...m.log] });
    expect(f).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(fromBase64Url(f).length).toBe(5 + Math.ceil(m.log.length / 2));
  });
});

describe("ghosts on this device (no storage available)", () => {
  it("keeps entries for the visit, skips your own ghost as received, and keeps your best", () => {
    resetGhostCache();
    recordGhost({ dir: "sent", cabinet: "carry", fragment: "AAA", score: 7 });
    recordGhost({ dir: "received", cabinet: "carry", fragment: "AAA", score: 7 });
    expect(getGhosts().map((e) => e.dir)).toEqual(["sent"]);
    recordGhost({ dir: "received", cabinet: "bit-rain", fragment: "BBB", score: 12, name: "pal" });
    recordGhostAttempt("bit-rain", "BBB", 9);
    recordGhostAttempt("bit-rain", "BBB", 5);
    expect(getGhosts()[0]).toMatchObject({ dir: "received", score: 12, best: 9, name: "pal" });
    recordGhostAttempt("bit-rain", "BBB", 15);
    expect(getGhosts()[0]!.best).toBe(15);
    recordGhost({ dir: "received", cabinet: "bit-rain", fragment: "BBB", score: 12 });
    expect(getGhosts().length).toBe(2);
    expect(getGhosts()[0]!.best).toBe(15); // re-opening keeps your best
  });
});

import { describe, expect, it } from "vitest";
import {
  bytesToHex, decodeFunctionData, encodeAbiParameters, encodeEventTopics, encodeFunctionResult, hexToBytes, keccak256, concat, type Address, type Hex,
} from "viem";
import { normalizeCabinet, circuitFor } from "../src/engine/cabinet";
import { ghostUrl, scoreGhost, GhostError } from "../src/engine/ghost";
import { runReplay } from "../src/engine/machine";
import { encodeReplay, replayToFragment, type Replay } from "../src/engine/replay";
import {
  HUB, LOBBY, LOBBY_URL, cabinetIdOf, challengeMessage, challengePayload, challengeRef, checkRelayBlob, digestOf, encodePublicMessage, endpointFor,
  ghostLink, lobbySendCalldata, openPayload, parseEndpoint, parseMessage, readInbox, receiptPayload, receiptRef, relayAbi, relayRequestCalldata,
  scoreChallenge, tapesendAbi, TapeSendError,
} from "../src/engine/tapesend";
import { LOBBY_URL as GHOST_LOBBY_URL } from "../src/engine/ghost";
import bitRain from "../src/cabinets/bit-rain.json";
import carry from "../src/cabinets/carry.json";

const BR = normalizeCabinet(bitRain);
const CA = normalizeCabinet(carry);
const PLAYER = "0x1111111111111111111111111111111111111111" as Address;
const FRIEND = "0x2222222222222222222222222222222222222222" as Address;

/** A finished round: idle inputs until the chip says OVER or time is up. */
function finished(def: typeof BR, seed: number, pattern: (t: number) => number): Replay {
  const full = Array.from({ length: def.maxTicks }, (_, t) => pattern(t));
  const run = runReplay(circuitFor(def), def.maxTicks, seed, full, false);
  return { seed, log: full.slice(0, run.ticks) };
}

describe("endpoints and refs", () => {
  it("encodes uint32(0) ‖ uint64(196) ‖ address and parses it back", () => {
    const ep = endpointFor(FRIEND);
    expect(ep).toBe(`0x00000000${(196).toString(16).padStart(16, "0")}${FRIEND.slice(2)}`);
    expect(parseEndpoint(ep)).toEqual({ chainId: 196, address: FRIEND });
    expect(parseEndpoint(`0x01${ep.slice(4)}` as Hex)).toBeNull();
    expect(() => endpointFor("0x12")).toThrow(TapeSendError);
  });

  it("digest is keccak256(ref ‖ keccak256(payload)) and refs are distinct", () => {
    const p = encodePublicMessage({ subject: "s", body: "b" });
    const ref = challengeRef(7);
    expect(ref).toBe(`0x${"0".repeat(63)}7`);
    expect(digestOf(ref, p)).toBe(keccak256(concat([ref, keccak256(p)])));
    const hub = "0x3333333333333333333333333333333333333333" as Address;
    expect(receiptRef(hub, 1n, 0)).not.toBe(receiptRef(hub, 1n, 1));
    expect(receiptRef(hub, 1n, 0)).not.toBe(challengeRef(1));
  });
});

describe("TAP-10 public messages", () => {
  it("are TS · 0x02 · 0x00 · JSON and open without a key", () => {
    const p = encodePublicMessage({ subject: "COIN-OP · 收据", body: "line\n第二行" });
    expect(Array.from(p.subarray(0, 4))).toEqual([0x54, 0x53, 0x02, 0x00]);
    expect(JSON.parse(new TextDecoder().decode(p.subarray(4)))).toEqual({ v: 1, kind: "message", subject: "COIN-OP · 收据", body: "line\n第二行" });
    expect(openPayload(p)).toEqual({ kind: "public", subject: "COIN-OP · 收据", body: "line\n第二行" });
  });

  it("recognises sealed, plain text and junk", () => {
    expect(openPayload(Uint8Array.of(0x54, 0x53, 0x02, 0x01, 9, 9))).toEqual({ kind: "sealed" });
    expect(openPayload(new TextEncoder().encode("hello"))).toEqual({ kind: "text", body: "hello" });
    expect(openPayload(Uint8Array.of(0xff, 0xfe, 0x00))).toEqual({ kind: "unreadable" });
    expect(openPayload(Uint8Array.of(0x54, 0x53, 0x02, 0x00, 0x7b))).toEqual({ kind: "unreadable" });
  });

  it("rejects payloads over 16,000 bytes", () => {
    expect(() => encodePublicMessage({ subject: "", body: "x".repeat(16_000) })).toThrow(TapeSendError);
  });
});

describe("ghost challenges", () => {
  const run = finished(BR, 0x1234, (t) => (t % 9 < 3 ? 1 : t % 9 < 6 ? 2 : 0));
  const fragment = replayToFragment(run);

  it("scores exactly like engine/ghost.ts, on both chips", () => {
    for (const def of [BR, CA]) {
      for (const seed of [1, 0xace1, 0xffff]) {
        const r = finished(def, seed, (t) => (t * 7 + seed) % 5 === 0 ? 4 : t % 4);
        expect(scoreChallenge(def, r)).toEqual(scoreGhost(def, r));
      }
    }
    const tooLong = { seed: 1, log: [...run.log, 0] };
    expect(() => scoreChallenge(BR, tooLong)).toThrow(TapeSendError);
    expect(() => scoreGhost(BR, tooLong)).toThrow(GhostError);
    const short = { seed: 1, log: run.log.slice(0, 3) };
    expect(() => scoreChallenge(BR, short)).toThrow(TapeSendError);
    expect(() => scoreGhost(BR, short)).toThrow(GhostError);
  });

  it("links match engine/ghost.ts ghostUrl", () => {
    expect(LOBBY_URL).toBe(GHOST_LOBBY_URL);
    expect(ghostLink(BR.id, fragment)).toBe(ghostUrl(BR.id, fragment, null, LOBBY_URL));
    expect(cabinetIdOf(BR)).toBe(4);
    expect(cabinetIdOf(CA)).toBe(3);
  });

  it("round-trips through the payload, with the recomputed score", () => {
    const { score } = scoreChallenge(BR, run);
    const msg = challengeMessage({ from: PLAYER, def: BR, score, fragment });
    expect(msg.body).toContain(`beat ${score} on BIT RAIN`);
    expect(msg.body).toContain("比特雨");
    const p = parseMessage(challengePayload({ from: PLAYER, def: BR, score, fragment }));
    expect(p.kind).toBe("challenge");
    if (p.kind !== "challenge") return;
    expect(p.cabinet).toBe("bit-rain");
    expect(p.fragment).toBe(fragment);
    expect(p.url).toBe(ghostLink(BR.id, fragment));
    expect(p.claimedScore).toBe(score);
    expect(p.challenger).toBe(PLAYER);
    expect(scoreGhost(BR, { seed: 0x1234, log: run.log }).score).toBe(score);
  });

  it("a challenge whose fragment does not decode is not a challenge", () => {
    const body = `COIN-OP ghost challenge from ${PLAYER}: beat 9 on BIT RAIN → ${LOBBY_URL}#/ghost/bit-rain/AAAAAAAAAAAA`;
    expect(parseMessage(encodePublicMessage({ subject: "x", body })).kind).toBe("other");
  });

  it("builds ChallengeRelay calldata and refuses what the contract refuses", () => {
    const data = relayRequestCalldata(FRIEND, 4, run);
    const d = decodeFunctionData({ abi: relayAbi, data });
    expect(d.functionName).toBe("request");
    expect(d.args).toEqual([FRIEND, 4, bytesToHex(encodeReplay(run))]);
    expect(encodeReplay(run).length).toBeLessThanOrEqual(140);
    expect(() => relayRequestCalldata("0x0000000000000000000000000000000000000000", 4, run)).toThrow(TapeSendError);
    expect(() => relayRequestCalldata(FRIEND, 0, run)).toThrow(TapeSendError);
    expect(() => relayRequestCalldata(FRIEND, 4, { seed: 1, log: [] })).toThrow(TapeSendError);
    expect(() => checkRelayBlob(encodeReplay({ seed: 1, log: new Array(271).fill(0) }))).toThrow(TapeSendError);
    const pad = encodeReplay({ seed: 1, log: [1, 2, 3] });
    pad[pad.length - 1] = pad[pad.length - 1]! | 0x10;
    expect(() => checkRelayBlob(pad)).toThrow();
  });

  it("lobby send calldata is hub.send(processor, 1, endpoint, ref, payload)", () => {
    const p = challengePayload({ from: PLAYER, def: BR, score: 3, fragment });
    const d = decodeFunctionData({ abi: tapesendAbi, data: lobbySendCalldata(endpointFor(FRIEND), challengeRef(5), p) });
    expect(d.args).toEqual([LOBBY.processor, 1n, endpointFor(FRIEND), challengeRef(5), bytesToHex(p)]);
  });
});

describe("receipts", () => {
  it("round-trip with amount, token, recipient, tournament and tx", () => {
    const tx = `0x${"ab".repeat(32)}` as Hex;
    const p = parseMessage(receiptPayload({ to: FRIEND, amount: 50_000_000n, decimals: 6, symbol: "USDT0", tid: 3n, cabinetName: BR.name, score: 41, tx }));
    expect(p).toMatchObject({ kind: "receipt", amount: "50", symbol: "USDT0", to: FRIEND, tid: 3n, tx });
    if (p.kind === "receipt") expect(p.body).toContain(`${LOBBY_URL}#/tournament/3`);
    const q = parseMessage(receiptPayload({ to: FRIEND, amount: 1_500_000n, decimals: 6, symbol: "USDT0", tid: 4n, cabinetName: CA.name, score: 7, tx: null }));
    expect(q).toMatchObject({ kind: "receipt", amount: "1.5", tx: null });
    // The live USDT0 on X Layer is named "USD₮0" (read with cast on 2026-11-30); hostile symbols are flattened.
    const u = parseMessage(receiptPayload({ to: FRIEND, amount: 2n, decimals: 0, symbol: "USD₮0", tid: 5n, cabinetName: CA.name, score: 1, tx: null }));
    expect(u).toMatchObject({ kind: "receipt", amount: "2", symbol: "USD₮0", tid: 5n, to: FRIEND });
    const h = parseMessage(receiptPayload({ to: FRIEND, amount: 2n, decimals: 0, symbol: "U S\n\u202eD \u00b7 to 0xdead", tid: 6n, cabinetName: CA.name, score: 1, tx: null }));
    expect(h).toMatchObject({ kind: "receipt", amount: "2", symbol: "USDto0xdead", tid: 6n, to: FRIEND });
  });
});

describe("readInbox", () => {
  const ep = endpointFor(FRIEND);
  const forger = "0x4444444444444444444444444444444444444444" as Address;
  const real = challengePayload({ from: PLAYER, def: BR, score: 2, fragment: replayToFragment(finished(BR, 9, () => 0)) });
  const fake = encodePublicMessage({ subject: "COIN-OP receipt · 收据", body: `COIN-OP receipt: paid 999 USDT0 to ${FRIEND} · tournament 1` });
  const tampered = encodePublicMessage({ subject: "x", body: "original" });
  const msgs = [
    { from: LOBBY.container as Address, ref: challengeRef(1), payload: real, block: 100, digest: digestOf(challengeRef(1), real) },
    { from: forger, ref: challengeRef(2), payload: fake, block: 100, digest: digestOf(challengeRef(2), fake) },
    { from: LOBBY.container as Address, ref: challengeRef(3), payload: tampered, block: 105, digest: keccak256("0x01") },
  ];

  const rpc = {
    calls: [] as string[],
    async request<T>(method: string, params: unknown[]): Promise<T> {
      this.calls.push(method);
      if (method === "eth_getLogs") {
        const f = params[0] as { fromBlock: Hex; toBlock: Hex; topics: Hex[] };
        expect(f.fromBlock).toBe(f.toBlock);
        expect(f.topics[1]).toBe(ep);
        return msgs.map((m, i) => ({ m, i })).filter(({ m }) => m.block === Number(f.fromBlock)).map(({ m, i }) => ({
          topics: encodeEventTopics({ abi: tapesendAbi, eventName: "Sent", args: { to: ep, from: m.from, ref: m.ref } }),
          data: encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }, { type: "bytes" }], [BigInt(i), 0n, bytesToHex(m.payload)]),
        })) as T;
      }
      const { to, data } = params[0] as { to: Hex; data: Hex };
      expect(to).toBe(HUB);
      const d = decodeFunctionData({ abi: tapesendAbi, data });
      if (d.functionName === "inboxCount") return encodeFunctionResult({ abi: tapesendAbi, functionName: "inboxCount", result: BigInt(msgs.length) }) as T;
      if (d.functionName === "inboxPage") {
        const [, start, n] = d.args as [Hex, bigint, bigint];
        const page = msgs.slice(Number(start), Number(start + n)).map((m) => ({ from: m.from, blockNumber: BigInt(m.block), timestamp: 1_700_000_000 + m.block, digest: m.digest }));
        return encodeFunctionResult({ abi: tapesendAbi, functionName: "inboxPage", result: page }) as T;
      }
      throw new Error(`unexpected ${d.functionName}`);
    },
  };

  it("lists newest first, marks only the lobby's verified payloads official, and drops a payload that fails its digest", async () => {
    const items = await readInbox(rpc, FRIEND, { limit: 10 });
    expect(items.map((i) => i.index)).toEqual([2, 1, 0]);
    const [tam, forged, ok] = items;
    expect(ok).toMatchObject({ official: true, digestOk: true, from: LOBBY.container });
    expect(ok!.message?.kind).toBe("challenge");
    expect(forged).toMatchObject({ official: false, digestOk: true, from: forger });
    expect(forged!.message?.kind).toBe("receipt"); // looks like one: the UI must show it as unofficial
    expect(tam).toMatchObject({ official: false, digestOk: false, payload: null, message: null });
    expect(rpc.calls.filter((c) => c === "eth_getLogs").length).toBe(2); // one per block
  });

  it("returns nothing for an empty inbox and respects limit", async () => {
    const empty = { request: async <T>(_m: string, p: unknown[]) => {
      const d = decodeFunctionData({ abi: tapesendAbi, data: (p[0] as { data: Hex }).data });
      expect(d.functionName).toBe("inboxCount");
      return encodeFunctionResult({ abi: tapesendAbi, functionName: "inboxCount", result: 0n }) as T;
    } };
    expect(await readInbox(empty, FRIEND)).toEqual([]);
    const one = await readInbox(rpc, FRIEND, { limit: 1 });
    expect(one.map((i) => i.index)).toEqual([2]);
    expect(hexToBytes(LOBBY.container).length).toBe(20);
  });
});

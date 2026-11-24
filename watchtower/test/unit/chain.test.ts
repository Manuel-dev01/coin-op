import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { encodeAbiParameters, encodeEventTopics, encodeFunctionResult, type Address, type Hex } from "viem";
import { hubAbi, processorAbi } from "../../src/abi";
import { canonicalState, Chain, DataMissing, type Claim } from "../../src/chain";
import { commitmentOf } from "../../src/judge";
import { addSecret, errText, Log, redact } from "../../src/log";
import { RpcPool } from "../../src/rpc";
import { accountFromKey } from "../../src/sender";
import { Store, toJson } from "../../src/store";
import { chips, honestRun } from "../helpers/claims";

const HUB = "0x00000000000000000000000000000000000000aa" as Address;
const PLAYER = "0x00000000000000000000000000000000000000cc" as Address;
const run = honestRun(chips.carry.circuit, 270, 5, { tries: 5 });
const claim: Claim = {
  tid: 1n, player: PLAYER, score: run.score, nTicks: run.nTicks, status: 1, blockNumber: 77n, commitSeq: 1, bond: 0n,
  commitment: commitmentOf(run.inputsPacked, run.checkpoints),
};

function claimedLog(over: Partial<{ id: bigint; tid: bigint; player: Address; score: number; inputs: Hex; cps: Hex[]; address: Address }> = {}) {
  return {
    address: over.address ?? HUB,
    topics: encodeEventTopics({ abi: hubAbi, eventName: "Claimed", args: { tid: over.tid ?? 1n, claimId: over.id ?? 3n, player: over.player ?? PLAYER } }),
    data: encodeAbiParameters(
      [{ type: "uint16" }, { type: "uint32" }, { type: "uint16" }, { type: "bytes" }, { type: "bytes32[]" }],
      [over.score ?? run.score, run.nTicks, 5, over.inputs ?? run.inputsPacked, over.cps ?? run.checkpoints],
    ),
  };
}

/** A chain whose endpoints answer eth_getLogs with the given lists (an Error = the request fails). */
function chainWith(answers: (unknown[] | Error)[]) {
  const pool = new RpcPool({ urls: answers.map((_, i) => `http://node${i}`), chainId: 196 });
  const asked: unknown[] = [];
  pool.request = (async (method: string, params: unknown[], only?: number) => {
    if (method !== "eth_getLogs") throw new Error(method);
    asked.push(params[0]);
    const a = answers[only!]!;
    if (a instanceof Error) throw a;
    return a;
  }) as never;
  const c = new Chain(pool, HUB);
  c.getClaim = async () => claim;
  c.roundOf = async () => ({ processor: HUB, circuitId: 1n, nState: 27, seed: 5, maxTicks: 270, nTicks: run.nTicks, score: run.score });
  return { c, asked };
}

describe("Claimed event", () => {
  it("is read from exactly the claim's block and filtered by claim", async () => {
    const { c, asked } = chainWith([[claimedLog()]]);
    const d = await c.claimData(3n);
    expect(d.event).toMatchObject({ score: run.score, inputsPacked: run.inputsPacked, checkpoints: run.checkpoints });
    expect(asked[0]).toMatchObject({ fromBlock: "0x4d", toBlock: "0x4d", address: HUB });
  });

  it("is found among others, and on the second endpoint when the first has nothing or fails", async () => {
    const noise = [{ address: HUB, topics: ["0x" + "00".repeat(32)], data: "0x" }, claimedLog({ id: 4n })];
    for (const first of [[], noise, new Error("down")]) {
      const { c } = chainWith([first, [...noise, claimedLog()]]);
      expect((await c.claimData(3n)).event.nTicks).toBe(run.nTicks);
    }
  });

  it.each([
    ["is missing", []],
    ["comes from another contract", [claimedLog({ address: PLAYER })]],
    ["has another replay", [claimedLog({ inputs: (run.inputsPacked.slice(0, -2) + "05") as Hex })]],
    ["has other checkpoints", [claimedLog({ cps: run.checkpoints.map(() => run.checkpoints[0]!).reverse().concat(run.checkpoints[0]!) })]],
    ["has another score", [claimedLog({ score: run.score + 1 })]],
    ["has another player", [claimedLog({ player: HUB })]],
    ["has another tournament", [claimedLog({ tid: 2n })]],
  ] as [string, unknown[]][])("throws when it %s", async (_, logs) => {
    await expect(chainWith([logs]).c.claimData(3n)).rejects.toBeInstanceOf(DataMissing);
  });

  it("throws when roundOf contradicts getClaim, or the claim does not exist", async () => {
    const { c } = chainWith([[claimedLog()]]);
    const r = await c.roundOf(3n);
    c.roundOf = async () => ({ ...r, score: r.score + 1 });
    await expect(c.claimData(3n)).rejects.toBeInstanceOf(DataMissing);
    c.getClaim = async () => ({ ...claim, status: 0 });
    await expect(c.claimData(3n)).rejects.toBeInstanceOf(DataMissing);
  });
});

describe("circuit", () => {
  const chainFor = (netlist: Hex, info: [number, number, number, number]) => {
    const c = new Chain(new RpcPool({ urls: ["http://x"], chainId: 196 }), HUB);
    (c as { pc: unknown }).pc = { readContract: async (a: { functionName: string }) => (a.functionName === "netlist" ? netlist : info) };
    return c;
  };
  const nl = chips.carry.netlist;
  it("is rebuilt from the chain's netlist", async () => {
    expect((await chainFor(nl, [21, 86, 27, 277]).circuit(HUB, 3n, 27)).gateCount).toBe(277);
  });
  it.each([
    ["nState", [21, 86, 28, 277], 27, nl], ["gateCount", [21, 86, 27, 276], 27, nl], ["pins", [20, 86, 27, 277], 27, nl],
    ["the round's nState", [21, 86, 27, 277], 26, nl], ["a truncated netlist", [21, 86, 27, 277], 27, nl.slice(0, -2)],
    ["an empty netlist", [21, 86, 27, 277], 27, "0x"], ["a REF", [21, 86, 27, 277], 27, nl + "02" + "11".repeat(20) + "00".repeat(8) + "0001"],
  ] as [string, [number, number, number, number], number, Hex][])("throws on a mismatch of %s", async (_, info, nState, netlist) => {
    await expect(chainFor(netlist, info).circuit(HUB, 3n, nState)).rejects.toBeInstanceOf(DataMissing);
  });
});

it("a short list of claim ids is refused", async () => {
  const c = new Chain(new RpcPool({ urls: ["http://x"], chainId: 196 }), HUB);
  const page = (ids: bigint[]) => ({ readContract: async (a: { functionName: string; args: bigint[] }) => (a.functionName === "claimCountOf" ? 250n : ids.slice(Number(a.args[1]), Number(a.args[1]! + a.args[2]!))) });
  const all = Array.from({ length: 250 }, (_, i) => BigInt(i + 1));
  (c as { pc: unknown }).pc = page(all);
  expect(await c.claimIds(1n)).toEqual(all);
  (c as { pc: unknown }).pc = page(all.slice(0, 249));
  await expect(c.claimIds(1n)).rejects.toBeInstanceOf(DataMissing);
});

it("a chunk over the node's gas cap is split; a revert is not", async () => {
  const c = new Chain(new RpcPool({ urls: ["http://x"], chainId: 196 }), HUB);
  (c as unknown as { verifierAddr: Address }).verifierAddr = HUB;
  const sizes: number[] = [];
  const answer = (msg: string) => ({
    readContract: async (a: { args: unknown[]; gas: bigint }) => {
      expect(a.gas).toBeLessThanOrEqual(50_000_000n);
      const n = Number(a.args[6]);
      sizes.push(n);
      if (n > 10) throw new Error(msg);
      return { state: "0x00", outputs: "0x00", overSeen: Number(a.args[5]) === 14, overTick: 14n };
    },
  });
  const d = { round: {}, event: {} } as never;
  (c as { pc: unknown }).pc = answer("out of gas");
  expect(await c.runChunk(d, "0x", 0, 30, c.pc)).toMatchObject({ calls: 4 });
  expect(sizes).toEqual([30, 15, 7, 8, 15, 7, 8]);
  (c as { pc: unknown }).pc = answer("execution reverted: no circuit");
  await expect(c.runChunk(d, "0x", 0, 30, c.pc)).rejects.toThrow(/no circuit/);
});

it("canonicalState masks, pads and cuts like Cab1", () => {
  expect(canonicalState("0xffffffff", 27)).toBe("0xffffff07");
  expect(canonicalState("0xff", 27)).toBe("0xff000000");
  expect(canonicalState("0xffffffffff", 16)).toBe("0xffff");
});

describe("secrets and files", () => {
  const dirs: string[] = [];
  afterEach(() => {
    vi.restoreAllMocks();
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });
  const dir = () => (dirs.push(mkdtempSync(join(tmpdir(), "wt-"))), dirs[dirs.length - 1]!);

  it("a registered key never appears in text, errors, JSON or alerts", () => {
    const key = "ab12".repeat(16);
    const out: string[] = [];
    vi.spyOn(console, "error").mockImplementation((s) => void out.push(String(s)));
    vi.spyOn(console, "log").mockImplementation((s) => void out.push(String(s)));
    expect(accountFromKey(`0x${key}`).address).toMatch(/^0x/);
    const log = new Log();
    log.info(`key ${key}`);
    log.alert("critical", "k", `key 0x${key.toUpperCase()}`);
    const all = [...out, redact(`x 0x${key} y`), errText(new Error(key)), toJson({ key })].join("\n");
    expect(all.toLowerCase()).not.toContain(key);
    expect(all).toContain("***");
  });

  it("a bad key is refused without being repeated", () => {
    for (const bad of ["zz".repeat(32), "1234567890abcdef", "00".repeat(32)]) {
      let msg = "";
      try {
        accountFromKey(bad);
      } catch (e) {
        msg = String(e);
      }
      expect(msg).toMatch(/WATCHTOWER_PK/);
      expect(msg).not.toContain(bad.slice(0, 12));
    }
    addSecret(""); // must not turn every string into ***
    expect(redact("hello")).toBe("hello");
  });

  it("the store refuses a live lock, takes a stale one, and survives a damaged in-flight file", () => {
    const d = dir();
    const s = new Store(d, 196, HUB);
    s.lock();
    s.lock(); // same process
    writeFileSync(join(s.dir, "lock"), String(process.ppid));
    expect(() => s.lock()).toThrow(/another watchtower/);
    writeFileSync(join(s.dir, "lock"), "999999999"); // no such process: crashed
    s.lock();
    writeFileSync(join(s.dir, "inflight.json"), "{");
    expect(s.inFlight()).toBeNull();
  });
});

it("the ABI matches the compiled hub (selectors used by the watchtower)", () => {
  // encodeFunctionResult is enough to prove the tuple layouts decode; selectors are exercised on the fork (test:e2e).
  expect(() => encodeFunctionResult({ abi: processorAbi, functionName: "circuitInfo", result: [21, 86, 27, 277] })).not.toThrow();
  expect(hubAbi.filter((x) => x.type === "function").length).toBeGreaterThan(15);
});

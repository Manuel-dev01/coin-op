import { describe, expect, it } from "vitest";
import { decodeFunctionData, hexToBytes, type Address } from "viem";
import { normalizeCabinet, circuitFor } from "../src/engine/cabinet";
import { runReplay } from "../src/engine/machine";
import { replayToFragment, encodeReplay } from "../src/engine/replay";
import { relayAbi } from "../src/engine/tapesend";
import { TAPESEND_RELAY, CONTRACTS, CHAIN } from "../src/config/deployments";
import { deployment } from "../src/lib/deployment";
import { Rpc } from "../src/engine/rpc";
import { parseRecipient, requestCalldata } from "../src/lib/tapesendFlow";
import carry from "../src/cabinets/carry.json";

const CA = normalizeCabinet(carry);
const USER = "0x1c300168D7B743b38c2a17B28aC944910C71Af13" as Address;

describe("tapesendFlow", () => {
  it("accepts 0x and XKO addresses, any case, and rejects bad ones", () => {
    expect(parseRecipient("XKO1c300168d7b743b38c2a17b28ac944910c71af13")).toBe(USER);
    expect(parseRecipient("  xko1c300168d7b743b38c2a17b28ac944910c71af13 ")).toBe(USER);
    expect(parseRecipient(USER.toLowerCase())).toBe(USER);
    expect(parseRecipient(USER)).toBe(USER);
    expect(parseRecipient("0x1C300168D7B743b38c2a17B28aC944910C71Af13")).toBeNull(); // wrong checksum
    expect(parseRecipient("0x" + "0".repeat(40))).toBeNull();
    expect(parseRecipient("0x1234")).toBeNull();
    expect(parseRecipient("")).toBeNull();
  });

  it("builds ChallengeRelay.request(to, circuit id, replay blob) from a ghost fragment", () => {
    const full = Array.from({ length: CA.maxTicks }, (_, t) => (t % 9 === 0 ? 1 : 0));
    const run = runReplay(circuitFor(CA), CA.maxTicks, 77, full, false);
    const replay = { seed: 77, log: full.slice(0, run.ticks) };
    const data = requestCalldata(CA, replayToFragment(replay), USER);
    const d = decodeFunctionData({ abi: relayAbi, data });
    expect(d.functionName).toBe("request");
    expect(d.args[0]).toBe(USER);
    expect(d.args[1]).toBe(3);
    expect(hexToBytes(d.args[2] as `0x${string}`)).toEqual(encodeReplay(replay));
  });

  it("points at the deployed relay and lists it on the proof page", () => {
    expect(TAPESEND_RELAY).toBe("0xda55eb83a9801Cb29E4b33277990D9C408FaEc35");
    expect(CONTRACTS.some((c) => c.address === TAPESEND_RELAY)).toBe(true);
  });

  it("talks to the mainnet contracts over three RPC operators", () => {
    expect(deployment()).toEqual({
      rpc: CHAIN.rpcs, local: false,
      hub: "0x5751d48dBdda49bAC6360f14186842E77B5D3Fd5", engine: "0xbC719517ee2093c1486C4e0D0De38A88467426aF", verifier: "0x769ce8134685757d59621Cd5a9c52163aBE8bB12",
    });
    expect(CHAIN.rpcs.length).toBeGreaterThanOrEqual(3);
  });

  it("Rpc falls over to the next endpoint and sticks with the one that answered", async () => {
    const hits: string[] = [];
    const fetch = (async (url: string) => {
      hits.push(url);
      if (url === "http://a") throw new TypeError("fetch failed");
      if (url === "http://b") return new Response("busy", { status: 503 });
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x10" }), { status: 200 });
    }) as unknown as typeof globalThis.fetch;
    const rpc = new Rpc(["http://a", "http://b", "http://c"], { fetch, minIntervalMs: 0, sleep: async () => {} });
    expect(await rpc.request("eth_blockNumber", [])).toBe("0x10");
    expect(hits).toEqual(["http://a", "http://b", "http://c"]);
    expect(rpc.url).toBe("http://c");
    hits.length = 0;
    await rpc.request("eth_blockNumber", []);
    expect(hits).toEqual(["http://c"]);
  });
});

import { describe, expect, it } from "vitest";
import { decodeFunctionData, hexToBytes, type Address } from "viem";
import { normalizeCabinet, circuitFor } from "../src/engine/cabinet";
import { runReplay } from "../src/engine/machine";
import { replayToFragment, encodeReplay } from "../src/engine/replay";
import { relayAbi } from "../src/engine/tapesend";
import { TAPESEND_RELAY, CONTRACTS } from "../src/config/deployments";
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
});

import { decodeFunctionResult, encodeFunctionResult } from "viem";
import { expect, it } from "vitest";
import { verifierAbi } from "../../src/abi";
import { lieAboutChunk } from "../helpers/rpc-lie";

it("the MOCK lying RPC changes state without corrupting the ABI or other fields", () => {
  const chunk = { state: "0x01020304" as const, outputs: "0x0000000000000000000000" as const, overSeen: false, overTick: 0n, scoreAtOver: 0 };
  const data = encodeFunctionResult({ abi: verifierAbi, functionName: "runChunk", result: chunk });
  const altered = decodeFunctionResult({ abi: verifierAbi, functionName: "runChunk", data: lieAboutChunk(data) });
  expect(altered.state).not.toBe(chunk.state);
  expect(altered.state.length).toBe(chunk.state.length);
  expect({ ...altered, state: chunk.state }).toEqual(chunk);
});

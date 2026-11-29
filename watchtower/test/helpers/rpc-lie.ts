import { bytesToHex, decodeFunctionResult, encodeFunctionResult, hexToBytes, type Hex } from "viem";
import { verifierAbi } from "../../src/abi";

/** MOCK RPC response used only to test disagreement with the real processor. */
export function lieAboutChunk(data: Hex): Hex {
  const chunk = decodeFunctionResult({ abi: verifierAbi, functionName: "runChunk", data });
  const state = hexToBytes(chunk.state);
  if (!state.length) throw new Error("MOCK lying RPC needs a nonempty state");
  state[0] = state[0]! ^ 1;
  return encodeFunctionResult({ abi: verifierAbi, functionName: "runChunk", result: { ...chunk, state: bytesToHex(state) } });
}

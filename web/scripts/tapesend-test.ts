/**
 * TapeSend step 2 (docs/TAPESEND.md §7): one test message from the lobby container to a wallet.
 *   tsx scripts/tapesend-test.ts <to>            dry run: prints the message, calldata and a gas estimate
 *   tsx scripts/tapesend-test.ts <to> --send     sends with LOBBY_PK (the lobby holder's key; never printed)
 * Afterwards it reads the recipient's inbox back with readInbox (the same code the lobby UI uses).
 */
import { createPublicClient, createWalletClient, getAddress, http, keccak256, toBytes, toHex, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { CHAIN, DEWEB } from "../src/config/deployments";
import { encodePublicMessage, endpointFor, HUB, LOBBY, LOBBY_URL, lobbySendCalldata, readInbox } from "../src/engine/tapesend";

const to = getAddress(process.argv[2] ?? "");
const send = process.argv.includes("--send");
const chain = { id: 196, name: "X Layer", nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 }, rpcUrls: { default: { http: [CHAIN.rpc] } } } as const;
const pc = createPublicClient({ chain, transport: http(CHAIN.rpc) });

const msg = {
  subject: "COIN-OP · TapeSend test / 测试",
  body: [
    "Test message from the COIN-OP lobby container (circuit #1 on the COIN-OP processor). If you can read this, TapeSend delivery from the arcade works.",
    "这是 COIN-OP 大厅容器发出的测试消息。能看到它，说明街机的 TapeSend 投递正常。",
    LOBBY_URL,
  ].join("\n"),
};
const payload = encodePublicMessage(msg);
const ref = keccak256(toBytes("coin-op:tapesend-test:1")) as Hex; // not a ChallengeRelay id (those are small integers)
const endpoint = endpointFor(to);
const data = lobbySendCalldata(endpoint, ref, payload);
const holder = await pc.readContract({ address: LOBBY.processor, abi: [{ type: "function", name: "ownerOf", stateMutability: "view", inputs: [{ type: "uint256" }], outputs: [{ type: "address" }] }], functionName: "ownerOf", args: [LOBBY.tokenId] });
console.log({ lobby: LOBBY, lobbySiteId: DEWEB.lobbySiteId, holder, to, endpoint, ref, payloadBytes: payload.length, calldataBytes: (data.length - 2) / 2 });
console.log("subject:", msg.subject);
console.log(msg.body);
const gas = await pc.estimateGas({ account: holder, to: HUB, data });
const price = await pc.getGasPrice();
console.log("estimated gas", gas, "≈ OKB", Number(gas * price) / 1e18);

if (send) {
  const pk = process.env.LOBBY_PK as Hex | undefined;
  if (!pk) throw new Error("LOBBY_PK not set");
  const account = privateKeyToAccount(pk);
  if (account.address !== holder) throw new Error(`LOBBY_PK is ${account.address}, the lobby holder is ${holder}`);
  const wc = createWalletClient({ account, chain, transport: http(CHAIN.rpc) });
  const hash = await wc.sendTransaction({ to: HUB, data, gas: (gas * 13n) / 10n });
  console.log("tx", hash);
  const r = await pc.waitForTransactionReceipt({ hash });
  console.log("status", r.status, "block", r.blockNumber, "gasUsed", r.gasUsed);
}
const inbox = await readInbox({ request: (method, params) => pc.request({ method: method as never, params: params as never }) }, to, { limit: 5 });
console.log("inbox of", to, JSON.stringify(inbox, (_k, v) => (typeof v === "bigint" ? v.toString() : v instanceof Uint8Array ? toHex(v) : v), 2).slice(0, 2500));

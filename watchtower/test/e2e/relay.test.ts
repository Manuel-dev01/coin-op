/**
 * TapeSend relay end to end on an anvil fork of X Layer (port 8548): the real TapeSend hub, the real lobby container
 * (circuit #1, opened on mainnet), ChallengeRelay deployed on the fork, a real tournament payout from a cabinet's coin box,
 * and `coinop relay` as a separate process. The lobby NFT is moved ON THE FORK ONLY from the deployer (impersonated,
 * no key) to anvil's public dev account, so the relay signs with a well-known dev key. Nothing can reach mainnet.
 * E2E_BLOCK=<block> pnpm test:e2e test/e2e/relay.test.ts
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { encodeFunctionData, getAddress, keccak256, parseAbi, toHex, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { circuitFor } from "@coin-op/engine/cabinet";
import { bitRainBot } from "@coin-op/engine/bots";
import { Machine } from "@coin-op/engine/machine";
import { replayFromFragment } from "@coin-op/engine/replay";
import { endpointFor, LOBBY, readInbox, relayRequestCalldata, scoreChallenge, tapesendAbi, HUB } from "@coin-op/engine/tapesend";
import { hubAbi } from "../../src/abi";
import { loadCabinets } from "../../src/relay";
import { chips, honestRun } from "../helpers/claims";
import {
  ANVIL, chainTime, cli, client, commit, createTournament, deploy, enter, reveal, rpc, seedOf, startAnvil, stopAnvil, tmp, tx, warpTo,
  who, WT, type World,
} from "./harness";

const DEPLOYER = "0xc3fa98E6e276f840B636fB2D979d2a3F37585938" as Address; // public address; impersonated on the fork
/** Fork-only relay key, derived from a public string (anvil's dev address has code on X Layer, so it cannot receive the NFT). */
const RELAY_KEY = keccak256(toHex("coin-op e2e relay key (fork only)"));
const RELAY_ADDR = privateKeyToAccount(RELAY_KEY).address;
const erc721 = parseAbi(["function safeTransferFrom(address,address,uint256)", "function ownerOf(uint256) view returns (address)"]);
const BR = loadCabinets().get(4)!;
const inbox = { request: <T>(m: string, p: unknown[]) => rpc(m, p) as Promise<T> };
const report: Record<string, unknown> = {};

let w: World;
let relay: Address;
let data: string;
let forkBlock = 0;
const player = getAddress(who("relay player"));
const friend = getAddress(who("relay friend"));
const nonce = () => client.getTransactionCount({ address: RELAY_ADDR });
const args = (...more: string[]) => ["relay", "--once", "--relay", relay, "--rpc", ANVIL, "--data", data, "--rps", "40", ...more];

function scoringRun(seed: number) {
  let x = seed;
  const rnd = () => ((x = (x * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const m = new Machine(circuitFor(BR), BR.maxTicks, seed);
  while (!m.finished) m.tick(bitRainBot(m.out.frame, true, rnd));
  return { seed, log: [...m.log] };
}
const RUN = scoringRun(0x5eed);
const SCORE = scoreChallenge(BR, RUN).score;

async function sendHash(from: Address, to: Address, input: Hex): Promise<Hex> {
  await rpc("anvil_impersonateAccount", [from]);
  await rpc("anvil_setBalance", [from, "0x8ac7230489e80000"]);
  const h = (await rpc("eth_sendTransaction", [{ from, to, data: input, gas: "0x1c9c380" }])) as Hex;
  const r = await client.waitForTransactionReceipt({ hash: h });
  if (r.status !== "success") throw new Error(`fork tx ${h} reverted`);
  return h;
}

async function run(more: string[], env: Record<string, string> = {}) {
  const c = cli(args(...more), env);
  const code = await c.exit;
  return { code, out: c.out() };
}

beforeAll(async () => {
  ({ forkBlock } = await startAnvil());
  w = await deploy();
  const bc = JSON.parse(readFileSync(join(WT, ".cache/forge-out/ChallengeRelay.sol/ChallengeRelay.json"), "utf8")).bytecode.object as Hex;
  const d = await tx(who("relay deployer"), null, bc);
  relay = d.contractAddress!;
  report.relayDeployGas = d.gasUsed.toString();
  // Fork only: hand the lobby NFT to the fork-only relay key.
  await tx(DEPLOYER, LOBBY.processor, encodeFunctionData({ abi: erc721, functionName: "safeTransferFrom", args: [DEPLOYER, RELAY_ADDR, 1n] }));
  await rpc("anvil_setBalance", [RELAY_ADDR, toHex(10n ** 18n)]);
  data = tmp();
}, 1_800_000);

afterAll(async () => {
  await stopAnvil();
  mkdirSync(join(WT, ".cache"), { recursive: true });
  writeFileSync(join(WT, ".cache/relay-e2e-report.json"), JSON.stringify({ forkBlock, ...report }, null, 2) + "\n");
});

describe("TapeSend relay on a fork", () => {
  let finalizeTx: Hex;
  let winner: Address;
  let tid: bigint;

  it("a player asks for a challenge; a malformed run is asked for too", async () => {
    expect(await client.readContract({ address: LOBBY.processor, abi: erc721, functionName: "ownerOf", args: [1n] })).toBe(RELAY_ADDR);
    expect(SCORE).toBeGreaterThan(0);
    const r1 = await tx(player, relay, relayRequestCalldata(friend, 4, RUN));
    report.requestGas = r1.gasUsed.toString();
    report.ticks = RUN.log.length;
    await tx(player, relay, relayRequestCalldata(who("relay other"), 4, { seed: RUN.seed, log: RUN.log.slice(0, 20) })); // round not finished
  });

  it("a prize tournament on BIT RAIN pays its winner from the coin box", async () => {
    tid = await createTournament(w, "bitrain", 100_000_000n, who("relay sponsor"));
    winner = getAddress(who("relay winner"));
    await enter(w, tid, winner);
    const seed = await seedOf(w, tid, winner);
    const r = await commit(w, tid, winner, honestRun(chips.bitrain.circuit, 270, seed, { dies: true }));
    const t = await client.readContract({ address: w.hub, abi: hubAbi, functionName: "tournament", args: [tid] });
    await warpTo(Number(t.end) + 1);
    await reveal(w, tid, winner, r);
    const dl = Number(await client.readContract({ address: w.hub, abi: hubAbi, functionName: "challengeDeadline", args: [tid] }));
    await warpTo(Math.max(dl + 1, (await chainTime()) + 1));
    await rpc("anvil_setBalance", [w.engine, "0xb1a2bc2ec50000"]); // 0.05 OKB fee float for the container's execute fee, fork only
    finalizeTx = await sendHash(who("relay keeper"), w.hub, encodeFunctionData({ abi: hubAbi, functionName: "finalize", args: [tid] }));
    const legs = await client.readContract({ address: w.hub, abi: hubAbi, functionName: "legsOf", args: [tid] });
    expect(legs.filter((l) => l.kind === 0).every((l) => l.paid)).toBe(true);
    expect(legs[0]!.to).toBe(winner);
  });

  it("dry run: decides both requests and the receipt, sends nothing, writes no state", async () => {
    const n0 = await nonce();
    const { code, out } = await run(["--hub", w.hub]);
    expect(code, out).toBe(0);
    expect(out).toContain("DRY RUN: would send challenge 1");
    expect(out).toMatch(/request 2 from .*: dropped \(not a finished round on bit-rain/);
    expect(out).toContain(`DRY RUN: would send receipt ${tid}:0`);
    expect(await nonce()).toBe(n0);
    expect(existsSync(join(data, `196-${relay.toLowerCase()}`, "relay-state.json"))).toBe(false);
  });

  it("--send: the friend gets the ghost challenge and the winner the receipt, both from the lobby container", async () => {
    const n0 = await nonce();
    const { code, out } = await run(["--send", "--hub", w.hub], { LOBBY_PK: RELAY_KEY });
    expect(code, out).toBe(0);
    expect(out).not.toContain(RELAY_KEY.slice(2));
    expect(await nonce()).toBe(n0 + 2);

    const fi = await readInbox(inbox, friend);
    expect(fi).toHaveLength(1);
    expect(fi[0]).toMatchObject({ official: true, digestOk: true, from: LOBBY.container });
    const m = fi[0]!.message!;
    expect(m.kind).toBe("challenge");
    if (m.kind !== "challenge") return;
    expect(m.cabinet).toBe("bit-rain");
    expect(m.claimedScore).toBe(SCORE);
    expect(m.challenger).toBe(player);
    expect(scoreChallenge(BR, replayFromFragment(m.fragment)).score).toBe(SCORE); // the friend's browser re-run
    const entry = await client.readContract({ address: HUB, abi: parseAbi(["struct Entry { address from; uint56 blockNumber; uint40 timestamp; bytes32 digest; }", "function inboxAt(bytes32,uint256) view returns (Entry)"]), functionName: "inboxAt", args: [endpointFor(friend), 0n] });
    expect(entry.from).toBe(LOBBY.container);

    const wi = await readInbox(inbox, winner);
    expect(wi).toHaveLength(1);
    expect(wi[0]!.official).toBe(true);
    expect(wi[0]!.message).toMatchObject({ kind: "receipt", amount: "50", symbol: "USD₮0", to: winner, tid, tx: finalizeTx }); // the live token's symbol
    expect(await readInbox(inbox, who("relay other"))).toEqual([]);

    const st = JSON.parse(readFileSync(join(data, `196-${relay.toLowerCase()}`, "relay-state.json"), "utf8"));
    expect(st.next).toBe("3");
    expect(st.records["1"].status).toBe("sent");
    expect(st.records["2"].status).toBe("dropped");
    expect(st.receipts[`${tid}:0`].status).toBe("sent");
    for (const [k, h] of [["challengeSendGas", st.records["1"].tx], ["receiptSendGas", st.receipts[`${tid}:0`].tx]] as const) {
      const r = await client.getTransactionReceipt({ hash: h });
      report[k] = r.gasUsed.toString();
      report[`${k}CalldataBytes`] = (await client.getTransaction({ hash: h })).input.length / 2 - 1;
    }
  });

  it("running again sends nothing twice", async () => {
    const n0 = await nonce();
    const { code, out } = await run(["--send", "--hub", w.hub], { LOBBY_PK: RELAY_KEY });
    expect(code, out).toBe(0);
    expect(await nonce()).toBe(n0);
    expect(await readInbox(inbox, friend)).toHaveLength(1);
    expect(await readInbox(inbox, winner)).toHaveLength(1);
  });

  it("a key that no longer holds the lobby sends nothing and says so", async () => {
    await tx(RELAY_ADDR, LOBBY.processor, encodeFunctionData({ abi: erc721, functionName: "safeTransferFrom", args: [RELAY_ADDR, DEPLOYER, 1n] }));
    await tx(player, relay, relayRequestCalldata(who("relay late"), 4, RUN));
    const n0 = await nonce();
    const { code, out } = await run(["--send"], { LOBBY_PK: RELAY_KEY });
    expect(code, out).toBe(0);
    expect(out).toContain("[relay:holder]");
    expect(await nonce()).toBe(n0);
    expect(await readInbox(inbox, who("relay late"))).toEqual([]);
    const st = JSON.parse(readFileSync(join(data, `196-${relay.toLowerCase()}`, "relay-state.json"), "utf8"));
    expect(st.next).toBe("3");
  });
});

void tapesendAbi;

/**
 * Browser side of TapeSend (docs/TAPESEND.md), loaded on demand so viem stays out of the main bundle.
 * The player's wallet sends ChallengeRelay.request; the COIN-OP relay re-runs the replay on the chip and delivers it from
 * the lobby container. Here: build that request, find its id in the receipt, check delivery, and read an inbox.
 */
import { decodeEventLog, getAddress, isAddress, type Address, type Hex } from "viem";
import { CHAIN, TAPESEND_RELAY } from "../config/deployments";
import type { CabinetDef } from "../engine/cabinet";
import { Rpc } from "../engine/rpc";
import { cabinetIdOf, challengeRef, fragmentToBlob, readInbox, relayAbi, relayRequestCalldata, type InboxItem } from "../engine/tapesend";
import { leakGuard } from "./app";

let rpcInstance: Rpc | null = null;
const rpc = () => (rpcInstance ??= new Rpc(CHAIN.rpcs, { guard: (b) => leakGuard.check(b) }));

/** "0x…" or the X Layer display form "XKO…" → checksummed address; null if it is not one (or the checksum is wrong). */
export function parseRecipient(s: string): Address | null {
  const t = s.trim().replace(/^xko/i, "0x");
  return isAddress(t) && BigInt(t) !== 0n ? getAddress(t) : null;
}

/** Calldata for ChallengeRelay.request(to, cabinetId, replayBlob) from a ghost link's fragment. */
export function requestCalldata(def: CabinetDef, fragment: string, to: Address): Hex {
  const id = cabinetIdOf(def);
  if (id === null) throw new Error(`${def.id} is not on chain`);
  return relayRequestCalldata(to, id, fragmentToBlob(fragment));
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Receipt = { status: Hex; logs: { address: string; topics: Hex[]; data: Hex }[] };

/** Wait for the request transaction; returns its ChallengeRelay id. Throws if it reverted or never showed up. */
export async function waitRequestId(hash: Hex, timeoutMs = 120_000): Promise<bigint> {
  const relay = TAPESEND_RELAY?.toLowerCase();
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const r = await rpc().request<Receipt | null>("eth_getTransactionReceipt", [hash]).catch(() => null);
    if (r) {
      if (r.status !== "0x1") throw new Error("the request transaction reverted");
      for (const l of r.logs) {
        if (l.address.toLowerCase() !== relay) continue;
        try {
          const ev = decodeEventLog({ abi: relayAbi, data: l.data, topics: l.topics as [Hex, ...Hex[]] });
          if (ev.eventName === "ChallengeRequested") return ev.args.id;
        } catch {
          /* another event */
        }
      }
      throw new Error("no ChallengeRequested event in the receipt");
    }
    await sleep(2000);
  }
  throw new Error("the transaction was not mined in time; check it in the explorer");
}

/** The official inbox entry that delivered request `id` to `to`, if the relay has sent it. */
export async function findDelivery(to: Address, id: bigint): Promise<InboxItem | null> {
  const ref = challengeRef(id).toLowerCase();
  const items = await readInbox(rpc(), to, { limit: 10 });
  return items.find((i) => i.official && i.ref?.toLowerCase() === ref) ?? null;
}

/** The newest messages to `address` (newest first). */
export const inbox = (address: Address, limit = 10): Promise<InboxItem[]> => readInbox(rpc(), address, { limit });

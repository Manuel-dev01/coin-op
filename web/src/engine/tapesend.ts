/**
 * TapeSend messages from the COIN-OP lobby container (docs/TAPESEND.md): ghost challenges and payout receipts.
 *
 * Wire format: a TAP-10 v2 PUBLIC message, the format the official TapeSend client opens without a key:
 *   "TS" (0x54 0x53) · version 0x02 · kind 0x00 (public) · UTF-8 JSON {"v":1,"kind":"message","subject","body"}
 * The body is plain bilingual text with a link, so any client can show it; this module also reads the link back.
 *
 * Trust: anyone holding an opened TapeOut container can send any text to any endpoint. A message is OFFICIAL only when
 * the hub's inbox entry says it came from the lobby container (`from === LOBBY.container`) and its payload hashes to the
 * entry's digest. Scores in a challenge's text are informational: open the ghost link and the browser re-runs the chip.
 *
 * Shared by the browser (inbox screen) and the watchtower relay (`coinop relay`), so both build the same bytes.
 * Pure: no React, no window. Reads go through any `{ request(method, params) }` JSON-RPC client.
 */
import {
  bytesToHex, concat, decodeEventLog, decodeFunctionResult, encodeAbiParameters, encodeFunctionData, formatUnits, getAddress,
  hexToBytes, isAddress, keccak256, pad, parseAbi, toHex, type Address, type Hex,
} from "viem";
import { circuitFor, type CabinetDef } from "./cabinet";
import { runReplay } from "./machine";
import { decodeReplay, encodeReplay, fromBase64Url, replayFromFragment, toBase64Url, type Replay } from "./replay";

/** TapeSend DeWebHub proxy (same address on every chain; docs/S4.md §3.1). */
export const HUB: Address = "0xe61A9C7213a6Aa616C246a2B569e555B417b25ee";
export const CHAIN_ID = 196;
/** The lobby: circuit #1 on the COIN-OP processor; its container sends every official message. */
export const LOBBY = {
  processor: "0xf51fb89babe6280b6a6Dc698e38B34909076DC2E" as Address,
  tokenId: 1n,
  container: "0x996907b94e58d33C469Fc6ac572C0a212D06b507" as Address,
} as const;
/** Lobby site origin (DeWEB site 1 of processor 441), used for links built outside a browser. */
export const LOBBY_URL = "https://1-2-441.tapekit.org/";

export const MAX_PAYLOAD = 16_000;
const MAGIC_T = 0x54;
const MAGIC_S = 0x53;
const TAP_VERSION = 0x02;
const KIND_PUBLIC = 0x00;
const KIND_SEALED = 0x01;
const SUBJECT_MAX = 200;

export const tapesendAbi = parseAbi([
  "struct Entry { address from; uint56 blockNumber; uint40 timestamp; bytes32 digest; }",
  "struct OutEntry { bytes32 to; uint32 inboxIndex; uint56 blockNumber; uint40 timestamp; bytes32 digest; }",
  "function send(address circuits, uint256 tokenId, bytes32 to, bytes32 ref, bytes payload) returns (uint256)",
  "function inboxCount(bytes32 to) view returns (uint256)",
  "function inboxPage(bytes32 to, uint256 start, uint256 n) view returns (Entry[])",
  "function outboxCount(address from) view returns (uint256)",
  "function outboxPage(address from, uint256 start, uint256 n) view returns (OutEntry[])",
  "function accountOf(address circuits, uint256 tokenId) view returns (address)",
  "event Sent(bytes32 indexed to, address indexed from, bytes32 indexed ref, uint256 inboxIndex, uint256 outboxIndex, bytes payload)",
]);

export const relayAbi = parseAbi([
  "function request(address to, uint16 cabinetId, bytes replayBlob) returns (uint256 id)",
  "function count() view returns (uint256)",
  "function blockOf(uint256 id) view returns (uint64)",
  "function maxBlobLength() pure returns (uint256)",
  "event ChallengeRequested(uint256 indexed id, address indexed from, address indexed to, uint16 cabinetId, bytes replayBlob)",
  "error ZeroRecipient()",
  "error BadCabinet()",
  "error BadBlob()",
]);

export class TapeSendError extends Error {}

// ------------------------------------------------------------------ endpoints, refs, digests

/** TapeSend endpoint of an address on this chain: uint32(0) ‖ uint64(chainId) ‖ address. Wallets and containers alike. */
export function endpointFor(address: string, chainId = CHAIN_ID): Hex {
  if (!isAddress(address, { strict: false })) throw new TapeSendError(`not an address: ${address}`);
  return toHex((BigInt(chainId) << 160n) | BigInt(address), { size: 32 });
}

export function parseEndpoint(ep: Hex): { chainId: number; address: Address } | null {
  if (!/^0x[0-9a-fA-F]{64}$/.test(ep)) return null;
  const v = BigInt(ep);
  if (v >> 224n !== 0n) return null;
  const chainId = Number((v >> 160n) & ((1n << 64n) - 1n));
  const addr = v & ((1n << 160n) - 1n);
  if (!chainId || !addr) return null;
  return { chainId, address: getAddress(toHex(addr, { size: 20 })) };
}

/** keccak256(ref ‖ keccak256(payload)), as the hub records it. */
export const digestOf = (ref: Hex, payload: Uint8Array | Hex): Hex =>
  keccak256(concat([ref, keccak256(typeof payload === "string" ? payload : bytesToHex(payload))]));

/** ref of the relayed challenge for ChallengeRelay request `id`. */
export const challengeRef = (id: bigint | number): Hex => pad(toHex(BigInt(id)), { size: 32 });

/** ref of the receipt for one paid prize leg. */
export const receiptRef = (tournamentHub: Address, tid: bigint, legIndex: number | bigint): Hex =>
  keccak256(encodeAbiParameters([{ type: "string" }, { type: "address" }, { type: "uint256" }, { type: "uint256" }], ["coinop.receipt.v1", tournamentHub, tid, BigInt(legIndex)]));

// ------------------------------------------------------------------ TAP-10 public messages

const utf8 = new TextEncoder();

/** TAP-10 v2 public payload with {v:1, kind:"message", subject, body}. */
export function encodePublicMessage(m: { subject: string; body: string }): Uint8Array {
  if ([...m.subject].length > SUBJECT_MAX) throw new TapeSendError(`subject longer than ${SUBJECT_MAX} characters`);
  const content = utf8.encode(JSON.stringify({ v: 1, kind: "message", subject: m.subject, body: m.body }));
  const out = new Uint8Array(4 + content.length);
  out.set([MAGIC_T, MAGIC_S, TAP_VERSION, KIND_PUBLIC]);
  out.set(content, 4);
  if (out.length > MAX_PAYLOAD) throw new TapeSendError(`payload ${out.length} B is over ${MAX_PAYLOAD}`);
  return out;
}

export type Opened =
  | { kind: "public"; subject: string; body: string }
  | { kind: "sealed" } // encrypted to the recipient's key: not ours to read here
  | { kind: "text"; body: string } // not TAP-10: shown as plain UTF-8 if it decodes
  | { kind: "unreadable" };

/** Open a payload without a key: TAP-10 public messages, or plain UTF-8 text. Never throws. */
export function openPayload(payload: Uint8Array): Opened {
  if (payload.length >= 4 && payload[0] === MAGIC_T && payload[1] === MAGIC_S && payload[2] === TAP_VERSION) {
    if (payload[3] === KIND_SEALED) return { kind: "sealed" };
    if (payload[3] !== KIND_PUBLIC) return { kind: "unreadable" };
    try {
      const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(payload.subarray(4));
      const v = JSON.parse(text) as Record<string, unknown>;
      if (!v || typeof v !== "object" || Array.isArray(v) || v.v !== 1 || v.kind !== "message" || typeof v.body !== "string") return { kind: "unreadable" };
      const subject = typeof v.subject === "string" ? [...v.subject].slice(0, SUBJECT_MAX).join("") : "";
      return { kind: "public", subject, body: v.body };
    } catch {
      return { kind: "unreadable" };
    }
  }
  try {
    return { kind: "text", body: new TextDecoder("utf-8", { fatal: true }).decode(payload) };
  } catch {
    return { kind: "unreadable" };
  }
}

// ------------------------------------------------------------------ COIN-OP messages

/** Same link format as engine/ghost.ts ghostHash (lib/router href): base + "#/ghost/<cabinet slug>/<fragment>". */
export function ghostLink(cabinetSlug: string, fragment: string, base = LOBBY_URL): string {
  return `${base.replace(/#.*$/, "")}#/ghost/${encodeURIComponent(cabinetSlug)}/${encodeURIComponent(fragment)}`;
}

/** Circuit id of a cabinet on the COIN-OP processor (the ChallengeRelay `cabinetId`), or null if not on chain. */
export function cabinetIdOf(def: CabinetDef): number | null {
  const id = Number(def.onchain?.circuitId);
  return Number.isInteger(id) && id > 0 && id < 65536 ? id : null;
}

/**
 * Score a replay exactly as engine/ghost.ts scoreGhost does (web/test/tapesend.test.ts checks they agree): one finished
 * round, at least one tick, at most maxTicks, no inputs after the round ended.
 */
export function scoreChallenge(def: CabinetDef, replay: Replay): { score: number; nTicks: number; over: boolean } {
  const n = replay.log.length;
  if (n < 1) throw new TapeSendError("the run has no ticks");
  if (n > def.maxTicks) throw new TapeSendError(`the run has ${n} ticks; ${def.id} rounds have at most ${def.maxTicks}`);
  const run = runReplay(circuitFor(def), def.maxTicks, replay.seed, replay.log, false);
  if (run.ticks !== n) throw new TapeSendError(`inputs continue after the round ended at tick ${run.ticks}`);
  if (!run.over && run.ticks < def.maxTicks) throw new TapeSendError(`the run stops at tick ${run.ticks} before the round ended`);
  return { score: run.score, nTicks: run.ticks, over: run.over };
}

export type ChallengeInput = {
  /** who asked (ChallengeRelay `from`): a wallet address */
  from: Address;
  def: CabinetDef;
  /** recomputed on the chip by the caller (scoreChallenge), never taken from a request */
  score: number;
  /** replay fragment (engine/replay.ts replayToFragment) */
  fragment: string;
  base?: string;
};

export function challengeMessage(c: ChallengeInput): { subject: string; body: string } {
  const url = ghostLink(c.def.id, c.fragment, c.base);
  const from = getAddress(c.from);
  return {
    subject: "COIN-OP ghost challenge · 幽灵挑战",
    body:
      `COIN-OP ghost challenge from ${from}: beat ${c.score} on ${c.def.name.en} → ${url}\n` +
      `幽灵挑战，来自 ${from}：在《${c.def.name.zh}》中超过 ${c.score} 分 → ${url}\n` +
      `Score recomputed on the chip by the COIN-OP relay; your browser re-runs it when you open the link. ` +
      `分数由 COIN-OP 中继在芯片上重新计算，打开链接时你的浏览器会再算一遍。`,
  };
}

export const challengePayload = (c: ChallengeInput): Uint8Array => encodePublicMessage(challengeMessage(c));

export type ReceiptInput = {
  to: Address;
  amount: bigint;
  decimals: number;
  symbol: string;
  tid: bigint;
  cabinetName: { en: string; zh: string };
  score: number;
  /** the payout transaction, when known */
  tx: Hex | null;
  base?: string;
};

/** A token symbol from chain, made safe for one line of text: no whitespace or control characters, at most 16. */
export const cleanSymbol = (s: string): string =>
  Array.from(s.replace(/[\s\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff\u00b7]/g, "")).slice(0, 16).join("") || "?";

export function receiptMessage(r: ReceiptInput): { subject: string; body: string } {
  const amount = formatUnits(r.amount, r.decimals);
  const symbol = cleanSymbol(r.symbol);
  const to = getAddress(r.to);
  const proof = `${(r.base ?? LOBBY_URL).replace(/#.*$/, "")}#/tournament/${r.tid}`;
  return {
    subject: "COIN-OP receipt · 收据",
    body:
      `COIN-OP receipt: paid ${amount} ${symbol} to ${to} · tournament ${r.tid} · ${r.cabinetName.en} score ${r.score} · tx ${r.tx ?? "see proof"} · proof ${proof}\n` +
      `收据：已向 ${to} 支付 ${amount} ${symbol} · 锦标赛 ${r.tid} · 《${r.cabinetName.zh}》得分 ${r.score} · 交易 ${r.tx ?? "见证明页"} · 证明 ${proof}`,
  };
}

export const receiptPayload = (r: ReceiptInput): Uint8Array => encodePublicMessage(receiptMessage(r));

export type Parsed =
  | { kind: "challenge"; cabinet: string; fragment: string; url: string; claimedScore: number | null; challenger: Address | null; subject: string; body: string }
  | { kind: "receipt"; tid: bigint | null; to: Address | null; amount: string | null; symbol: string | null; tx: Hex | null; subject: string; body: string }
  | { kind: "other"; subject: string; body: string }
  | { kind: "sealed" }
  | { kind: "unreadable" };

const GHOST_RE = /(https?:\/\/[^\s#]*)?#\/ghost\/([a-z0-9-]{1,64})\/([A-Za-z0-9_-]{8,400})/;

/**
 * Read a payload as a COIN-OP message. The challenge's score and challenger come from text (anyone can write that
 * text): show them as claims, and re-run the fragment before showing a verified score.
 */
export function parseMessage(payload: Uint8Array): Parsed {
  const o = openPayload(payload);
  if (o.kind === "sealed" || o.kind === "unreadable") return { kind: o.kind };
  const subject = o.kind === "public" ? o.subject : "";
  const body = o.body;
  const g = GHOST_RE.exec(body);
  if (g && /COIN-OP ghost challenge/.test(body)) {
    let fragment: string | null = g[3]!;
    try {
      replayFromFragment(fragment);
    } catch {
      fragment = null;
    }
    if (fragment) {
      const score = /beat (\d{1,5}) on /.exec(body);
      const who = /challenge from (0x[0-9a-fA-F]{40})/.exec(body);
      return {
        kind: "challenge", cabinet: g[2]!, fragment, url: `${g[1] ?? ""}#/ghost/${g[2]}/${fragment}`,
        claimedScore: score ? Number(score[1]) : null, challenger: who ? getAddress(who[1]!) : null, subject, body,
      };
    }
  }
  if (/^COIN-OP receipt:/.test(body)) {
    const m = /paid ([0-9.]+) (\S{1,16}) to (0x[0-9a-fA-F]{40}) · tournament (\d+)/u.exec(body);
    const tx = /· tx (0x[0-9a-fA-F]{64})/.exec(body);
    return {
      kind: "receipt", amount: m?.[1] ?? null, symbol: m?.[2] ?? null, to: m ? getAddress(m[3]!) : null, tid: m ? BigInt(m[4]!) : null,
      tx: (tx?.[1] as Hex | undefined) ?? null, subject, body,
    };
  }
  return { kind: "other", subject, body };
}

// ------------------------------------------------------------------ ChallengeRelay requests

/** Check a replay blob the way ChallengeRelay.request does (plus a full decode). */
export function checkRelayBlob(blob: Uint8Array, maxTicks = 270): Replay {
  const r = decodeReplay(blob);
  if (r.log.length < 1 || r.log.length > maxTicks) throw new TapeSendError(`the run has ${r.log.length} ticks (1..${maxTicks})`);
  return r;
}

/** Calldata for ChallengeRelay.request(to, cabinetId, replayBlob). The player's wallet sends it. */
export function relayRequestCalldata(to: Address, cabinetId: number, replay: Replay | Uint8Array): Hex {
  if (!isAddress(to, { strict: false }) || BigInt(to) === 0n) throw new TapeSendError("recipient must be a non-zero address");
  if (!Number.isInteger(cabinetId) || cabinetId < 1 || cabinetId > 0xffff) throw new TapeSendError(`bad cabinet id ${cabinetId}`);
  const blob = replay instanceof Uint8Array ? replay : encodeReplay(replay);
  checkRelayBlob(blob);
  return encodeFunctionData({ abi: relayAbi, functionName: "request", args: [getAddress(to), cabinetId, bytesToHex(blob)] });
}

export const blobToFragment = (blob: Uint8Array | Hex): string => toBase64Url(typeof blob === "string" ? hexToBytes(blob) : blob);
export const fragmentToBlob = (fragment: string): Uint8Array => fromBase64Url(fragment);

/** Calldata for the holder's hub.send from the lobby container. */
export const lobbySendCalldata = (to: Hex, ref: Hex, payload: Uint8Array): Hex =>
  encodeFunctionData({ abi: tapesendAbi, functionName: "send", args: [LOBBY.processor, LOBBY.tokenId, to, ref, bytesToHex(payload)] });

// ------------------------------------------------------------------ inbox

export type JsonRpc = { request<T>(method: string, params: unknown[]): Promise<T> };

export type InboxItem = {
  index: number;
  from: Address;
  blockNumber: number;
  timestamp: number;
  ref: Hex | null;
  /** payload bytes from the Sent event; null if the log could not be found */
  payload: Uint8Array | null;
  /** the payload hashes to the hub's digest for this entry */
  digestOk: boolean;
  /** sent by the COIN-OP lobby container (and digestOk) */
  official: boolean;
  message: Parsed | null;
};

const SENT_TOPIC = keccak256(utf8.encode("Sent(bytes32,address,bytes32,uint256,uint256,bytes)"));

async function call<T>(rpc: JsonRpc, to: Address, functionName: string, args: readonly unknown[]): Promise<T> {
  const data = encodeFunctionData({ abi: tapesendAbi, functionName, args } as never);
  const ret = await rpc.request<Hex>("eth_call", [{ to, data }, "latest"]);
  return decodeFunctionResult({ abi: tapesendAbi, functionName, data: ret } as never) as T;
}

/**
 * The newest `limit` messages to `address`'s endpoint (newest first). Lists come from the hub's storage; each payload
 * comes from a one-block eth_getLogs (X Layer caps log ranges at 100 blocks) and is checked against the stored digest.
 */
export async function readInbox(rpc: JsonRpc, address: string, o: { limit?: number; hub?: Address; chainId?: number } = {}): Promise<InboxItem[]> {
  const hub = o.hub ?? HUB;
  const to = endpointFor(address, o.chainId ?? CHAIN_ID);
  const total = Number(await call<bigint>(rpc, hub, "inboxCount", [to]));
  const n = Math.min(Math.max(1, o.limit ?? 20), 200, total);
  if (!n) return [];
  const start = total - n;
  const entries = await call<readonly { from: Address; blockNumber: bigint; timestamp: number | bigint; digest: Hex }[]>(rpc, hub, "inboxPage", [to, BigInt(start), BigInt(n)]);
  const byBlock = new Map<number, Map<number, { ref: Hex; from: Address; payload: Hex }>>();
  for (const b of new Set(entries.map((e) => Number(e.blockNumber)))) {
    const logs = await rpc.request<{ topics: Hex[]; data: Hex }[]>("eth_getLogs", [{ address: hub, fromBlock: toHex(b), toBlock: toHex(b), topics: [SENT_TOPIC, to] }]);
    const m = new Map<number, { ref: Hex; from: Address; payload: Hex }>();
    for (const l of logs) {
      try {
        const ev = decodeEventLog({ abi: tapesendAbi, eventName: "Sent", topics: l.topics as [Hex, ...Hex[]], data: l.data });
        m.set(Number(ev.args.inboxIndex), { ref: ev.args.ref, from: ev.args.from, payload: ev.args.payload });
      } catch {
        /* not a Sent log */
      }
    }
    byBlock.set(b, m);
  }
  const items: InboxItem[] = entries.map((e, i) => {
    const index = start + i;
    const log = byBlock.get(Number(e.blockNumber))?.get(index);
    const fromOk = !!log && log.from.toLowerCase() === e.from.toLowerCase();
    const digestOk = !!log && fromOk && digestOf(log.ref, log.payload) === e.digest;
    const payload = digestOk ? hexToBytes(log!.payload) : null;
    return {
      index, from: getAddress(e.from), blockNumber: Number(e.blockNumber), timestamp: Number(e.timestamp), ref: log?.ref ?? null,
      payload, digestOk, official: digestOk && e.from.toLowerCase() === LOBBY.container.toLowerCase(), message: payload ? parseMessage(payload) : null,
    };
  });
  return items.reverse();
}

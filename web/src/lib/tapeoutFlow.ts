/**
 * Tape out and list a cabinet from the browser (App 3 · 24, steps 04 and 05), from the creator's own wallet:
 *   1. approve BEM to the transistors contract, 2. mint the missing NAND / LATCH transistors,
 *   3. processor.tapeout{TAPEOUT_FEE}(netlist, 21, 86) → a new circuit NFT, read back bit-exact,
 *   4. (optional) safeTransferFrom the NFT to CabinetEngine, 5. engine.listCabinet{opener FEE} → a cabinet and its coin box.
 * Same steps as contracts/script/Cabinets.s.sol. Loaded on demand (viem). The pure parts are exported for tests.
 */
import { decodeEventLog, encodeFunctionData, keccak256, parseAbi, type Address, type Hex } from "viem";
import { CHAIN, DEWEB, PROCESSOR } from "../config/deployments";
import { Rpc } from "../engine/rpc";
import { leakGuard, store } from "./app";

/** BEM on X Layer (8 decimals): what transistors are minted with (docs/RESEARCH.md §8). */
export const BEM: Address = "0x60e62Efa9405d6873C5deaBD4E6CC91c25363952";
export const BEM_DECIMALS = 8;
/** TapeOut's ERC-6551 container opener: listCabinet pays its FEE once per cabinet. */
export const OPENER: Address = "0x536adD8F30f03b69f6fbF29d425A816A0dC50106";
export const CAB1 = { nIn: 21, nOut: 86 } as const;
/** OKB kept back for gas on top of the fees (tape-out of a ~500-cell netlist is a few million gas at ~0.02 gwei). */
export const GAS_MARGIN = 5n * 10n ** 14n;

export const tapeAbi = parseAbi([
  "function transistors() view returns (address)",
  "function TAPEOUT_FEE() view returns (uint256)",
  "function tapeout(bytes nl, uint32 nIn, uint32 nOut) payable returns (uint256 id)",
  "function netlist(uint256 id) view returns (bytes)",
  "function ownerOf(uint256 id) view returns (address)",
  "function safeTransferFrom(address from, address to, uint256 id)",
  "event Transfer(address indexed from, address indexed to, uint256 indexed id)",
  "function mint(uint256 id, uint256 amount)",
  "function balanceOf(address who, uint256 id) view returns (uint256)",
  "function mintPrice() view returns (uint256)",
  "function protocolFee() view returns (uint256)",
  "function FEE() view returns (uint256)",
]);
export const bemAbi = parseAbi([
  "function balanceOf(address who) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
]);
export const engineListAbi = parseAbi([
  "struct CabinetMeta { uint16 tickHz; uint32 maxTicks; uint16 version; address creator; string siteName; }",
  "function listCabinet(address processor, uint256 circuitId, CabinetMeta meta) payable returns (uint256 cabinetId)",
  "function cabinetOf(address processor, uint256 circuitId) view returns (uint256)",
  "function depositorOf(address processor, uint256 circuitId) view returns (address)",
  "event CabinetListed(uint256 indexed cabinetId, address indexed processor, uint256 indexed circuitId, address container, address creator)",
]);

export type Cells = { nand: number; latch: number };
export type TapeState = {
  transistors: Address; mintPrice: bigint; protocolFee: bigint; tapeFee: bigint;
  bem: bigint; bemAllowance: bigint; haveNand: bigint; haveLatch: bigint; okb: bigint;
};
export type TapePlan = { mintNand: bigint; mintLatch: bigint; bemCost: bigint };

/** Mint only what is missing; one protocol fee per mint call (Cabinets.s.sol). */
export function planTapeout(c: Cells, s: Pick<TapeState, "mintPrice" | "protocolFee" | "haveNand" | "haveLatch">): TapePlan {
  const miss = (need: number, have: bigint) => (BigInt(need) > have ? BigInt(need) - have : 0n);
  const mintNand = miss(c.nand, s.haveNand);
  const mintLatch = miss(c.latch, s.haveLatch);
  const calls = (mintNand > 0n ? 1n : 0n) + (mintLatch > 0n ? 1n : 0n);
  return { mintNand, mintLatch, bemCost: (mintNand + mintLatch) * s.mintPrice + s.protocolFee * calls };
}

export type TapeStep = "connect" | "shortBem" | "gas" | "approve" | "mintNand" | "mintLatch" | "tapeout";

/** What the one button does next. */
export function nextTapeStep(s: TapeState | null, account: Address | null, c: Cells): TapeStep {
  if (!account || !s) return "connect";
  const p = planTapeout(c, s);
  if (s.bem < p.bemCost) return "shortBem";
  if (s.okb < s.tapeFee + GAS_MARGIN) return "gas";
  if (p.bemCost > 0n && s.bemAllowance < p.bemCost) return "approve";
  if (p.mintNand > 0n) return "mintNand";
  if (p.mintLatch > 0n) return "mintLatch";
  return "tapeout";
}

export type ListState = { owner: Address; depositor: Address; cabinetId: bigint; openFee: bigint; okb: bigint };
export type ListStep = "transfer" | "gas" | "list" | "listed" | "notOwner";

export function nextListStep(s: ListState, account: Address, engine: Address): ListStep {
  if (s.cabinetId > 0n) return "listed";
  const owner = s.owner.toLowerCase();
  if (owner === account.toLowerCase()) return "transfer";
  if (owner !== engine.toLowerCase() || s.depositor.toLowerCase() !== account.toLowerCase()) return "notOwner";
  return s.okb < s.openFee + GAS_MARGIN ? "gas" : "list";
}

let rpcInstance: Rpc | null = null;
const rpc = () => (rpcInstance ??= new Rpc(CHAIN.rpcs, { guard: (b) => leakGuard.check(b) }));
const call = (to: Address, data: Hex) => rpc().request<Hex>("eth_call", [{ to, data }, "latest"]);
const word = (r: Hex) => BigInt(r.slice(0, 66));
const addr = (r: Hex) => `0x${r.slice(26, 66)}` as Address;
const okbOf = (a: Address) => rpc().request<Hex>("eth_getBalance", [a, "latest"]).then((h) => BigInt(h));

export async function readTapeState(account: Address): Promise<TapeState> {
  const enc = (fn: "transistors" | "TAPEOUT_FEE" | "mintPrice" | "protocolFee") => encodeFunctionData({ abi: tapeAbi, functionName: fn });
  const [transistors, tapeFee] = await Promise.all([call(PROCESSOR, enc("transistors")).then(addr), call(PROCESSOR, enc("TAPEOUT_FEE")).then(word)]);
  const bal = (id: bigint) => call(transistors, encodeFunctionData({ abi: tapeAbi, functionName: "balanceOf", args: [account, id] })).then(word);
  const [mintPrice, protocolFee, bem, bemAllowance, haveNand, haveLatch, okb] = await Promise.all([
    call(transistors, enc("mintPrice")).then(word),
    call(transistors, enc("protocolFee")).then(word),
    call(BEM, encodeFunctionData({ abi: bemAbi, functionName: "balanceOf", args: [account] })).then(word),
    call(BEM, encodeFunctionData({ abi: bemAbi, functionName: "allowance", args: [account, transistors] })).then(word),
    bal(0n),
    bal(1n),
    okbOf(account),
  ]);
  return { transistors, mintPrice, protocolFee, tapeFee, bem, bemAllowance, haveNand, haveLatch, okb };
}

export async function readListState(engine: Address, circuitId: bigint, account: Address): Promise<ListState> {
  const e = (fn: "cabinetOf" | "depositorOf") => encodeFunctionData({ abi: engineListAbi, functionName: fn, args: [PROCESSOR, circuitId] });
  const [owner, depositor, cabinetId, openFee, okb] = await Promise.all([
    call(PROCESSOR, encodeFunctionData({ abi: tapeAbi, functionName: "ownerOf", args: [circuitId] })).then(addr),
    call(engine, e("depositorOf")).then(addr),
    call(engine, e("cabinetOf")).then(word),
    call(OPENER, encodeFunctionData({ abi: tapeAbi, functionName: "FEE" })).then(word),
    okbOf(account),
  ]);
  return { owner, depositor, cabinetId, openFee, okb };
}

/** The netlist the processor stores for a circuit, for the bit-exact read-back. */
export async function readNetlist(circuitId: bigint): Promise<Hex> {
  const r = await call(PROCESSOR, encodeFunctionData({ abi: tapeAbi, functionName: "netlist", args: [circuitId] }));
  const len = Number(BigInt(`0x${r.slice(66, 130)}`));
  return `0x${r.slice(130, 130 + len * 2)}` as Hex;
}
export const sameNetlist = (a: Hex, b: Hex) => a.toLowerCase() === b.toLowerCase();

export const approveBemData = (spender: Address, amount: bigint): Hex => encodeFunctionData({ abi: bemAbi, functionName: "approve", args: [spender, amount] });
export const mintData = (id: 0n | 1n, amount: bigint): Hex => encodeFunctionData({ abi: tapeAbi, functionName: "mint", args: [id, amount] });
export const tapeoutData = (netlist: Hex): Hex => encodeFunctionData({ abi: tapeAbi, functionName: "tapeout", args: [netlist, CAB1.nIn, CAB1.nOut] });
export const transferData = (from: Address, engine: Address, id: bigint): Hex =>
  encodeFunctionData({ abi: tapeAbi, functionName: "safeTransferFrom", args: [from, engine, id] });
/** DeWEB name the way our launch cabinets carry it: "<circuitId>.2.<processor number>.tape". */
export const siteNameFor = (circuitId: bigint) => `${circuitId}.2.${DEWEB.processorNumber}.tape`;
export const listData = (circuitId: bigint, m: { tickHz: number; maxTicks: number; creator: Address }): Hex =>
  encodeFunctionData({
    abi: engineListAbi,
    functionName: "listCabinet",
    args: [PROCESSOR, circuitId, { tickHz: m.tickHz, maxTicks: m.maxTicks, version: 1, creator: m.creator, siteName: siteNameFor(circuitId) }],
  });

type Log = { address: string; topics: Hex[]; data: Hex };

/** The circuit id minted to `to` by a tapeout receipt (the processor's ERC-721 Transfer from address 0). */
export function circuitIdFromLogs(logs: Log[], to: Address): bigint | null {
  for (const l of logs) {
    if (l.address.toLowerCase() !== PROCESSOR.toLowerCase()) continue;
    try {
      const ev = decodeEventLog({ abi: tapeAbi, data: l.data, topics: l.topics as [Hex, ...Hex[]] });
      if (ev.eventName === "Transfer" && BigInt(ev.args.from) === 0n && ev.args.to.toLowerCase() === to.toLowerCase()) return ev.args.id;
    } catch {
      /* another event */
    }
  }
  return null;
}

export function cabinetIdFromLogs(logs: Log[], engine: Address): bigint | null {
  for (const l of logs) {
    if (l.address.toLowerCase() !== engine.toLowerCase()) continue;
    try {
      const ev = decodeEventLog({ abi: engineListAbi, data: l.data, topics: l.topics as [Hex, ...Hex[]] });
      if (ev.eventName === "CabinetListed") return ev.args.cabinetId;
    } catch {
      /* another event */
    }
  }
  return null;
}

/** Remember the creator's last tape-out (per wallet and netlist) so a reload can still list it. Only ids, no secrets. */
const memKey = (account: Address) => `coinop.tapeout.${account.toLowerCase()}`;
export function rememberTapeout(account: Address, netlist: Hex, circuitId: bigint, tx: Hex) {
  try {
    store?.setItem(memKey(account), JSON.stringify({ nl: keccak256(netlist), id: circuitId.toString(), tx }));
  } catch {
    /* storage unavailable: the ids are on chain anyway */
  }
}
export function recallTapeout(account: Address, netlist: Hex): { circuitId: bigint; tx: Hex } | null {
  try {
    const r = JSON.parse(store?.getItem(memKey(account)) ?? "null") as { nl: Hex; id: string; tx: Hex } | null;
    return r && r.nl === keccak256(netlist) ? { circuitId: BigInt(r.id), tx: r.tx } : null;
  } catch {
    return null;
  }
}

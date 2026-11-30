/**
 * Payout receipts over TapeSend (docs/TAPESEND.md §3). For every PAID prize leg of a finalized tournament, send one
 * receipt from the lobby container to the winner's endpoint, ref = receiptRef(hub, tid, leg). The payout transaction is
 * looked up in LegPaid logs (100-block windows) from the last block at which the leg was seen unpaid; if it cannot be
 * found, the receipt says "see proof" instead of inventing a hash.
 */
import { parseAbi, parseAbiItem, type Address, type Hex, type PublicClient } from "viem";
import type { CabinetDef } from "@coin-op/engine/cabinet";
import { LOBBY, receiptPayload, receiptRef } from "@coin-op/engine/tapesend";
import type { Chain, Leg } from "./chain";
import { errText, type Log } from "./log";
import type { Relay, RelayState } from "./relay";

const PRIZE = 0;
const WINDOW = 100n;
const legPaid = parseAbiItem("event LegPaid(uint256 indexed tid, uint256 indexed legIndex, address indexed to, uint256 amount)");
const erc20 = parseAbi(["function symbol() view returns (string)", "function decimals() view returns (uint8)"]);

export type ReceiptsOptions = {
  /** the TournamentHub reader (watchtower Chain) */
  hubChain: Chain; pc: PublicClient; relay: Relay; state: RelayState; log: Log; cabinets: Map<number, CabinetDef>;
  /** how far back to look for a payout seen for the first time already paid (blocks) */
  maxBackBlocks?: bigint;
  tids?: bigint[];
  base?: string;
};

export class Receipts {
  private readonly tokens = new Map<string, { symbol: string; decimals: number }>();
  constructor(private readonly o: ReceiptsOptions) {}

  private get s() {
    return this.o.state.d;
  }

  private async token(t: Address): Promise<{ symbol: string; decimals: number }> {
    const k = t.toLowerCase();
    let m = this.tokens.get(k);
    if (!m) {
      m = BigInt(t) === 0n
        ? { symbol: "OKB", decimals: 18 }
        : {
            symbol: await this.o.pc.readContract({ address: t, abi: erc20, functionName: "symbol" }),
            decimals: Number(await this.o.pc.readContract({ address: t, abi: erc20, functionName: "decimals" })),
          };
      this.tokens.set(k, m);
    }
    return m;
  }

  /** The LegPaid transaction, searched in 100-block windows from `from` to `head`. null when not found. */
  async payoutTx(tid: bigint, leg: number, to: Address, from: bigint, head: bigint): Promise<Hex | null> {
    for (let a = from < 0n ? 0n : from; a <= head; a += WINDOW) {
      const b = a + WINDOW - 1n > head ? head : a + WINDOW - 1n;
      const logs = await this.o.pc.getLogs({ address: this.o.hubChain.hub, event: legPaid, args: { tid, legIndex: BigInt(leg), to }, fromBlock: a, toBlock: b });
      if (logs[0]?.transactionHash) return logs[0].transactionHash;
    }
    return null;
  }

  /** One pass over the tournaments. Returns the number of receipts delivered (or that would be, in dry-run). */
  async pass(head: bigint, sending: boolean): Promise<number> {
    const hub = this.o.hubChain.hub;
    const count = await this.o.hubChain.tournamentCount();
    const tids = this.o.tids ?? Array.from({ length: Number(count) }, (_, i) => BigInt(i + 1));
    let n = 0;
    for (const tid of tids) {
      if (tid > count || this.s.closed.includes(tid.toString())) continue;
      const t = await this.o.hubChain.tournament(tid);
      if (!t.finalized) {
        this.s.watch[tid.toString()] = head.toString();
        continue;
      }
      const legs: readonly Leg[] = await this.o.hubChain.legsOf(tid);
      let open = false;
      for (let i = 0; i < legs.length; i++) {
        const l = legs[i]!;
        if (l.kind !== PRIZE) continue;
        const key = `${tid}:${i}`;
        const rec = this.s.receipts[key];
        if (rec && rec.status !== "would-send") continue;
        if (rec?.status === "would-send" && !sending) continue; // already reported in this dry run
        if (!l.paid) {
          this.s.watch[tid.toString()] = head.toString();
          open = true;
          continue;
        }
        try {
          const claim = await this.o.hubChain.getClaim(l.claimId);
          const round = await this.o.hubChain.roundOf(l.claimId);
          const def = round.processor.toLowerCase() === LOBBY.processor.toLowerCase() ? this.o.cabinets.get(Number(round.circuitId)) : undefined;
          const name = def?.name ?? { en: `cabinet #${round.circuitId}`, zh: `机台 #${round.circuitId}` };
          const { symbol, decimals } = await this.token(t.token);
          const w = this.s.watch[tid.toString()];
          const from = w ? BigInt(w) : head - (this.o.maxBackBlocks ?? 2000n);
          const tx = await this.payoutTx(tid, i, l.to, from, head);
          const payload = receiptPayload({ to: l.to, amount: l.amount, decimals, symbol, tid, cabinetName: name, score: claim.score, tx, base: this.o.base });
          const res = await this.o.relay.deliver(`receipt ${key}`, l.to, receiptRef(hub, tid, i), payload, sending);
          this.s.receipts[key] = { status: res.already ? "already-sent" : res.done ? "sent" : "would-send", tx: res.tx, score: claim.score, at: new Date().toISOString() };
          if (!res.done) open = true;
          this.o.state.save();
          n++;
        } catch (e) {
          open = true;
          this.o.log.alert("warn", `receipt:${key}`, `receipt for tournament ${tid} leg ${i}: ${errText(e)}`);
        }
      }
      if (!open && legs.every((l) => l.paid)) {
        this.s.closed.push(tid.toString());
        this.o.state.save();
      }
    }
    return n;
  }
}

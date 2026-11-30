/** MOCK chain and messenger (no network): the relay's decisions, limits, dedupe, dry-run and receipts. */
import { mkdtempSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { bytesToHex, decodeFunctionData, getAddress, hexToBytes, keccak256, type Address, type Hex, type TransactionReceipt } from "viem";
import { circuitFor } from "@coin-op/engine/cabinet";
import { bitRainBot } from "@coin-op/engine/bots";
import { Machine } from "@coin-op/engine/machine";
import { encodeReplay, type Replay } from "@coin-op/engine/replay";
import { challengeRef, digestOf, endpointFor, HUB, LOBBY, openPayload, parseMessage, receiptRef, scoreChallenge, tapesendAbi } from "@coin-op/engine/tapesend";
import { Log } from "../../src/log";
import { Receipts } from "../../src/receipts";
import { DataMissing, loadCabinets, Relay, RelayState, type Messenger, type OutEntry, type RelayChain, type Request } from "../../src/relay";

const CABS = loadCabinets();
const BR = CABS.get(4)!;
const CA = CABS.get(3)!;
const RELAY = "0x00000000000000000000000000000000000000cc" as Address;
const KEY = "0x00000000000000000000000000000000000000dd" as Address; // the relay's "key" address
const P = (n: number) => getAddress(`0x${n.toString(16).padStart(40, "0")}`);

/** A real scoring BIT RAIN round (the attract bot with a fixed random stream). */
function scoringRun(seed: number): Replay {
  let x = seed;
  const rnd = () => ((x = (x * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const m = new Machine(circuitFor(BR), BR.maxTicks, seed);
  while (!m.finished) m.tick(bitRainBot(m.out.frame, true, rnd));
  return { seed, log: [...m.log] };
}
const RUN = scoringRun(0x1234);
const SCORE = scoreChallenge(BR, RUN).score;

class FakeChain implements RelayChain {
  block = 1000n;
  time = 1_800_000_000n;
  reqs: Request[] = [];
  hidden = new Set<bigint>();
  outboxE: OutEntry[] = [];
  owner: Address = KEY;
  bal = 10n ** 18n;
  netlists = new Map<number, Hex>([[3, keccak256(CA.netlistHex)], [4, keccak256(BR.netlistHex)]]);
  async head() {
    return { block: this.block, timestamp: this.time };
  }
  async relayCount() {
    return BigInt(this.reqs.length);
  }
  async request(id: bigint) {
    return this.hidden.has(id) ? null : this.reqs[Number(id) - 1] ?? null;
  }
  async outbox() {
    return this.outboxE;
  }
  async holder() {
    return this.owner;
  }
  async netlistHash(id: number) {
    return this.netlists.get(id) ?? ("0x" + "00".repeat(32)) as Hex;
  }
  async balance() {
    return this.bal;
  }
  async estimateGas() {
    return 150_000n;
  }
  add(from: Address, to: Address, cabinetId: number, blob: Uint8Array | Hex, dt = 10): bigint {
    this.time += BigInt(dt);
    this.block += 1n;
    const id = BigInt(this.reqs.length + 1);
    this.reqs.push({ id, from, to, cabinetId, blob: typeof blob === "string" ? blob : bytesToHex(blob), block: this.block, timestamp: this.time });
    return id;
  }
}

class FakeMessenger implements Messenger {
  readonly address = KEY;
  sent: { label: string; to: Address; data: Hex; gas: bigint }[] = [];
  constructor(private readonly chain: FakeChain) {}
  async send(tx: { label: string; to: Address; data: Hex; gas: bigint }): Promise<TransactionReceipt> {
    this.sent.push(tx);
    const d = decodeFunctionData({ abi: tapesendAbi, data: tx.data });
    const [, , to, ref, payload] = d.args as [Address, bigint, Hex, Hex, Hex];
    this.chain.outboxE.push({ to, digest: digestOf(ref, payload) });
    return { status: "success", transactionHash: keccak256(tx.data), gasUsed: 90_000n } as unknown as TransactionReceipt;
  }
}

function setup(o: { send?: boolean; limits?: { perSender: number; perPair: number; perHour: number } } = {}) {
  const chain = new FakeChain();
  const dir = mkdtempSync(join(tmpdir(), "relay-"));
  const messenger = o.send === false ? undefined : new FakeMessenger(chain);
  const state = new RelayState(dir, 196, RELAY, !!messenger);
  const log = new Log({ quiet: true });
  const relay = new Relay({ chain, state, log, cabinets: CABS, relay: RELAY, messenger, limits: o.limits });
  return { chain, dir, messenger, state, log, relay };
}

const payloadOf = (data: Hex) => hexToBytes((decodeFunctionData({ abi: tapesendAbi, data }).args as [Address, bigint, Hex, Hex, Hex])[4]);

describe("relay", () => {
  it("loads the two launch cabinets by circuit id", () => {
    expect([...CABS.keys()].sort()).toEqual([3, 4]);
    expect(SCORE).toBeGreaterThan(0);
  });

  it("delivers a valid request from the lobby container with the score it recomputed", async () => {
    const { chain, messenger, relay, state, dir } = setup();
    const friend = P(0xf1);
    const id = chain.add(P(0xa1), friend, 4, encodeReplay(RUN));
    expect(await relay.pass()).toBe(1);
    expect(messenger!.sent).toHaveLength(1);
    const tx = messenger!.sent[0]!;
    expect(tx.to).toBe(HUB);
    expect(tx.label).toBe("challenge 1");
    expect(tx.gas).toBe(150_000n * 3n / 2n + 30_000n);
    const args = decodeFunctionData({ abi: tapesendAbi, data: tx.data }).args as [Address, bigint, Hex, Hex, Hex];
    expect(args.slice(0, 4)).toEqual([LOBBY.processor, 1n, endpointFor(friend), challengeRef(id)]);
    const m = parseMessage(hexToBytes(args[4]));
    expect(m).toMatchObject({ kind: "challenge", cabinet: "bit-rain", claimedScore: SCORE, challenger: P(0xa1) });
    expect(state.d.next).toBe("2");
    expect(state.d.records["1"]).toMatchObject({ status: "sent", score: SCORE });
    expect(JSON.parse(readFileSync(join(dir, "relay-state.json"), "utf8")).next).toBe("2");
    expect(await relay.pass()).toBe(0); // nothing new
  });

  it("drops what it must not deliver, with a reason, and sends nothing", async () => {
    const { chain, messenger, relay, state } = setup();
    const a = P(0xa1);
    chain.add(a, P(0xf1), 9, encodeReplay(RUN)); // unknown cabinet
    const pad = encodeReplay({ seed: 1, log: [1, 2, 3] });
    pad[pad.length - 1] = pad[pad.length - 1]! | 0x10;
    chain.add(a, P(0xf2), 4, pad); // non-canonical padding
    chain.add(a, P(0xf3), 4, encodeReplay({ seed: RUN.seed, log: RUN.log.slice(0, 5) })); // round not finished
    chain.add(a, P(0xf4), 4, encodeReplay({ seed: RUN.seed, log: [...RUN.log, 0] })); // inputs after the end
    chain.add(a, LOBBY.container, 4, encodeReplay(RUN)); // to the lobby itself
    const zeroRun = (() => { const m = new Machine(circuitFor(BR), BR.maxTicks, 7); while (!m.finished) m.tick(0); return { seed: 7, log: [...m.log] }; })();
    if (scoreChallenge(BR, zeroRun).score === 0) chain.add(a, P(0xf5), 4, encodeReplay(zeroRun)); // nothing to beat
    const n = chain.reqs.length;
    expect(await relay.pass()).toBe(n);
    expect(messenger!.sent).toHaveLength(0);
    const reasons = Object.values(state.d.records).map((r) => `${r.status}: ${r.reason}`);
    expect(reasons[0]).toMatch(/dropped: unknown cabinet 9/);
    expect(reasons[1]).toMatch(/dropped: bad replay/);
    expect(reasons[2]).toMatch(/dropped: not a finished round/);
    expect(reasons[3]).toMatch(/dropped: not a finished round.*after the round ended/);
    expect(reasons[4]).toMatch(/dropped: recipient is the lobby/);
    if (n === 6) expect(reasons[5]).toMatch(/dropped: score 0/);
  });

  it("limits each sender, each pair and the whole relay per hour of chain time", async () => {
    const { chain, messenger, relay, state } = setup({ limits: { perSender: 3, perPair: 1, perHour: 5 } });
    const blob = encodeReplay(RUN);
    const a = P(0xa1);
    chain.add(a, P(0xf1), 4, blob);
    chain.add(a, P(0xf1), 4, blob); // same pair: dropped
    chain.add(a, P(0xf1), 3 /* other cabinet */, encodeReplay(RUN)); // CARRY can't play a BIT RAIN log
    chain.add(a, P(0xf2), 4, blob);
    chain.add(a, P(0xf3), 4, blob);
    chain.add(a, P(0xf4), 4, blob); // 4th from a: dropped (perSender 3)
    chain.add(P(0xa2), P(0xf1), 4, blob);
    chain.add(P(0xa3), P(0xf1), 4, blob);
    chain.add(P(0xa4), P(0xf1), 4, blob); // 6th accepted would exceed perHour 5
    await relay.pass();
    const st = Object.entries(state.d.records).map(([id, r]) => `${id}:${r.status}${r.reason ? `(${r.reason.split(":")[0]})` : ""}`);
    expect(st).toEqual([
      "1:sent", "2:dropped(pair limit)", "3:dropped(not a finished round on carry)", "4:sent", "5:sent", "6:dropped(sender limit)",
      "7:sent", "8:sent", "9:dropped(relay limit)",
    ]);
    expect(messenger!.sent).toHaveLength(5);
    chain.add(a, P(0xf1), 4, blob, 3601); // an hour later the pair may play again
    await relay.pass();
    expect(state.d.records["10"]!.status).toBe("sent");
  });

  it("does not resend what is already in the lobby's outbox", async () => {
    const { chain, messenger, relay, state } = setup();
    chain.add(P(0xa1), P(0xf1), 4, encodeReplay(RUN));
    await relay.pass();
    const first = messenger!.sent[0]!;
    // Crash after the broadcast, before the state was written: the outbox has it, the state does not.
    state.d.next = "1";
    state.d.records = {};
    state.d.accepted = [];
    await relay.pass();
    expect(messenger!.sent).toHaveLength(1);
    expect(state.d.records["1"]!.status).toBe("already-sent");
    expect(chain.outboxE[0]!.digest).toBe(digestOf(challengeRef(1), payloadOf(first.data)));
  });

  it("stops on a request it cannot read, and never skips it", async () => {
    const { chain, messenger, relay, state } = setup();
    chain.add(P(0xa1), P(0xf1), 4, encodeReplay(RUN));
    chain.add(P(0xa2), P(0xf2), 4, encodeReplay(RUN));
    chain.hidden.add(1n);
    await expect(relay.pass()).rejects.toThrow(DataMissing);
    expect(state.d.next).toBe("1");
    expect(messenger!.sent).toHaveLength(0);
    chain.hidden.clear();
    expect(await relay.pass()).toBe(2);
  });

  it("sends nothing when the key no longer holds the lobby, or is low on gas", async () => {
    const { chain, messenger, relay, state, log } = setup();
    chain.add(P(0xa1), P(0xf1), 4, encodeReplay(RUN));
    chain.owner = P(0xee);
    expect(await relay.pass()).toBe(0);
    expect(log.recent.at(-1)?.key).toBe("relay:holder");
    chain.owner = KEY;
    chain.bal = 0n;
    const low = new Relay({ chain, state, log, cabinets: CABS, relay: RELAY, messenger, minBalanceWei: 1n });
    expect(await low.pass()).toBe(0);
    expect(log.recent.at(-1)?.key).toBe("relay:balance");
    expect(messenger!.sent).toHaveLength(0);
    expect(state.d.next).toBe("1");
  });

  it("dry run: decides everything, writes nothing, sends nothing", async () => {
    const { chain, relay, state, dir } = setup({ send: false });
    chain.add(P(0xa1), P(0xf1), 4, encodeReplay(RUN));
    chain.add(P(0xa1), P(0xf1), 4, encodeReplay(RUN));
    expect(await relay.pass()).toBe(2);
    expect(state.d.records["1"]!.status).toBe("would-send");
    expect(state.d.records["2"]!.status).toBe("dropped");
    expect(existsSync(join(dir, "relay-state.json"))).toBe(false);
  });

  it("refuses to start if a bundled netlist is not the one on chain", async () => {
    const { chain, relay } = setup();
    chain.netlists.set(4, keccak256("0x01"));
    chain.add(P(0xa1), P(0xf1), 4, encodeReplay(RUN));
    await expect(relay.pass()).rejects.toThrow(/bit-rain: bundled netlist differs/);
  });

  it("resumes a challenge left in flight", async () => {
    const { chain, state, log } = setup();
    chain.add(P(0xa1), P(0xf1), 4, encodeReplay(RUN));
    const m = new FakeMessenger(chain);
    (m as Messenger).resume = async () => ({ label: "challenge 1", receipt: { status: "success", transactionHash: "0xab" } as unknown as TransactionReceipt });
    const relay = new Relay({ chain, state, log, cabinets: CABS, relay: RELAY, messenger: m });
    await relay.resume();
    expect(state.d.records["1"]).toMatchObject({ status: "sent", tx: "0xab" });
    expect(state.d.next).toBe("2");
  });
});

describe("receipts", () => {
  const THUB = "0x00000000000000000000000000000000000000aa" as Address;
  const USDT = "0x779Ded0c9e1022225f8E0630b35a9b54bE713736" as Address;
  const WIN = P(0xb1);
  const PAYTX = ("0x" + "77".repeat(32)) as Hex;

  function world() {
    const s = setup();
    const t = { finalized: false, token: USDT };
    const legs = [
      { to: WIN, amount: 50_000_000n, kind: 0, claimId: 7n, paid: false },
      { to: P(0xc1), amount: 5_000_000n, kind: 2, claimId: 0n, paid: false }, // platform leg: no receipt
    ];
    const logsAsked: { fromBlock: bigint; toBlock: bigint }[] = [];
    const hubChain = {
      hub: THUB,
      tournamentCount: async () => 1n,
      tournament: async () => ({ ...t }),
      legsOf: async () => legs.map((l) => ({ ...l })),
      getClaim: async () => ({ score: 41 }),
      roundOf: async () => ({ processor: LOBBY.processor, circuitId: 4n }),
    };
    const pc = {
      readContract: async (a: { functionName: string }) => (a.functionName === "symbol" ? "USDT0" : 6),
      getLogs: async (a: { fromBlock: bigint; toBlock: bigint }) => {
        logsAsked.push(a);
        return a.fromBlock <= 1050n && 1050n <= a.toBlock ? [{ transactionHash: PAYTX }] : [];
      },
    };
    const r = new Receipts({ hubChain: hubChain as never, pc: pc as never, relay: s.relay, state: s.state, log: s.log, cabinets: CABS });
    return { ...s, t, legs, r, logsAsked };
  }

  it("sends one receipt per paid prize leg, with the payout tx found from where it was last seen unpaid", async () => {
    const w = world();
    expect(await w.r.pass(900n, true)).toBe(0); // not finalized: watch from block 900
    expect(w.state.d.watch["1"]).toBe("900");
    w.t.finalized = true;
    w.legs.forEach((l) => (l.paid = true));
    expect(await w.r.pass(1120n, true)).toBe(1);
    expect(w.logsAsked.map((x) => `${x.fromBlock}-${x.toBlock}`)).toEqual(["900-999", "1000-1099"]);
    const tx = w.messenger!.sent[0]!;
    expect(tx.label).toBe("receipt 1:0");
    const args = decodeFunctionData({ abi: tapesendAbi, data: tx.data }).args as [Address, bigint, Hex, Hex, Hex];
    expect(args[2]).toBe(endpointFor(WIN));
    expect(args[3]).toBe(receiptRef(THUB, 1n, 0));
    const m = parseMessage(hexToBytes(args[4]));
    expect(m).toMatchObject({ kind: "receipt", amount: "50", symbol: "USDT0", to: WIN, tid: 1n, tx: PAYTX });
    expect((openPayload(hexToBytes(args[4])) as { body: string }).body).toContain("BIT RAIN score 41");
    expect(w.state.d.closed).toEqual(["1"]);
    expect(await w.r.pass(1130n, true)).toBe(0); // closed: no second receipt
    expect(w.messenger!.sent).toHaveLength(1);
  });

  it("says 'see proof' rather than invent a tx it could not find", async () => {
    const w = world();
    w.t.finalized = true;
    w.legs.forEach((l) => (l.paid = true));
    // first seen already paid at head 5000, search back 2000 blocks: the payout (block 1050) is outside
    await w.r.pass(5000n, true);
    const m = parseMessage(payloadOf(w.messenger!.sent[0]!.data));
    expect(m).toMatchObject({ kind: "receipt", tx: null });
    expect((m as { body: string }).body).toContain("tx see proof");
    expect(w.logsAsked[0]!.fromBlock).toBe(3000n);
  });
});

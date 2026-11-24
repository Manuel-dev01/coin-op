/**
 * End-to-end: the browser's engine modules against the real contracts on a local anvil fork of X Layer (port 8551).
 * Nothing is sent to mainnet. Keys: only anvil's built-in unlocked dev accounts (and impersonation of addresses that own
 * the mainnet CARRY chip). No .env, no private key is read.
 *
 *   cd contracts && forge build src --out <tmp>/out --cache-path <tmp>/cache
 *   cd web && npx tsx scripts/e2e-tournament.ts <tmp>/out
 *   ... <tmp>/out --hold    create the tournament, print VITE_ settings for `vite dev`, and keep the fork running
 *
 * Story on CARRY (mainnet circuit #3): A plays in a PlaySession, commits, reveals and is paid. B commits a weak run, replaces it in a
 * block whose timestamp is exactly `end`, loses storage, restores a backup, reveals and is paid second. C never
 * reveals and reclaims the bond. D commits a fabricated run, which is challenged and invalidated.
 */
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { encodeDeployData, encodeFunctionData, parseAbi, type Abi, type Address, type Hex } from "viem";
import { AttemptStore } from "../src/engine/attempts";
import { importBackup } from "../src/engine/backup";
import { normalizeCabinet, circuitFor } from "../src/engine/cabinet";
import { ChainReader, seedFor } from "../src/engine/chain";
import { buildRun, ClaimVault, hashRun, newSalt, type RevealArgs } from "../src/engine/claim";
import { ClaimFlow, FlowError, type TxResult } from "../src/engine/claimFlow";
import { hubAbi } from "../src/engine/hubAbi";
import { LeakGuard } from "../src/engine/leak";
import { Machine } from "../src/engine/machine";
import { replayToFragment } from "../src/engine/replay";
import { Rpc } from "../src/engine/rpc";
import { PlaySession } from "../src/engine/session";
import { assessStorage } from "../src/engine/storage";
import { derivePlayer, phaseOf, challengeDeadline, revealDeadline } from "../src/engine/tournament";
import { WalletStore, type Eip1193 } from "../src/engine/wallet";

const PORT = 8551;
const URL_ = `http://127.0.0.1:${PORT}`;
const OUT = process.argv[2];
if (!OUT) throw new Error("usage: e2e-tournament.ts <forge out dir>");

const FACTORY = "0x1f09DAeFA827f02CBb40967cc91b259763760761";
const OPENER = "0x536adD8F30f03b69f6fbF29d425A816A0dC50106";
const TAPESEND = "0xe61A9C7213a6Aa616C246a2B569e555B417b25ee";
const SITE_REGISTRY = "0xd6EFb7adCc9c83dC4924Ad56f6a8E4e969b9ADB6";
const DOMAIN_BINDING = "0x68809Fd2fb343aA57D0aeB7f33Defe477c9666f9";
const USDT0: Address = "0x779Ded0c9e1022225f8E0630b35a9b54bE713736";
const CHIP_OWNER: Address = "0xc3fa98E6e276f840B636fB2D979d2a3F37585938"; // public address; impersonated on the fork only
const CHAIN = { id: 196, name: "X Layer", rpc: URL_, explorer: "http://localhost" };

const def = normalizeCabinet(JSON.parse(readFileSync(new URL("../src/cabinets/carry.json", import.meta.url), "utf8")));
const circuit = circuitFor(def);

// ---------------------------------------------------------------- harness

let rid = 0;
async function anvil<T>(method: string, ...params: unknown[]): Promise<T> {
  const res = await fetch(URL_, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++rid, method, params }) });
  const j = (await res.json()) as { result: T; error?: { message: string } };
  if (j.error) throw new Error(`${method}: ${j.error.message}`);
  return j.result;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const hex = (n: bigint | number): Hex => `0x${n.toString(16)}`;
type Receipt = { status: Hex; contractAddress: Address; gasUsed: Hex; blockNumber: Hex };
async function tx(from: Address, to: Address | null, data: Hex, value = 0n): Promise<Receipt> {
  const h = await anvil<Hex>("eth_sendTransaction", { from, ...(to ? { to } : {}), data, value: hex(value), gas: hex(120_000_000) });
  for (let i = 0; i < 600; i++) {
    const r = await anvil<Receipt | null>("eth_getTransactionReceipt", h);
    if (r) {
      if (r.status !== "0x1") throw new Error(`reverted: ${h}`);
      return r;
    }
    await sleep(100);
  }
  throw new Error("no receipt");
}
const art = (n: string) => JSON.parse(readFileSync(`${OUT}/${n}.sol/${n}.json`, "utf8")) as { abi: Abi; bytecode: { object: Hex } };
async function deploy(from: Address, name: string, args: unknown[]): Promise<{ address: Address; abi: Abi }> {
  const a = art(name);
  const r = await tx(from, null, encodeDeployData({ abi: a.abi, bytecode: a.bytecode.object, args }));
  return { address: r.contractAddress, abi: a.abi };
}
const erc20 = parseAbi(["function balanceOf(address) view returns (uint256)", "function approve(address,uint256)"]);
const balance = async (a: Address) =>
  BigInt(await anvil<Hex>("eth_call", { to: USDT0, data: encodeFunctionData({ abi: erc20, functionName: "balanceOf", args: [a] }) }, "latest"));
const warp = async (ts: bigint) => {
  await anvil("evm_setNextBlockTimestamp", Number(ts));
  await anvil("evm_mine");
};

let checks = 0;
function ok(cond: unknown, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
  checks++;
  console.log(`  ok  ${what}`);
}
async function rejects(p: Promise<unknown>, code: string, what: string) {
  try {
    await p;
  } catch (e) {
    return ok(e instanceof FlowError && e.code === code, `${what} (${(e as FlowError).code ?? e})`);
  }
  ok(false, what);
}
const confirmed = (r: TxResult, what: string) => ok(r.kind === "confirmed", `${what}: ${r.kind}`);

function memStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() { return m.size; },
    clear: () => m.clear(), key: (i) => [...m.keys()][i] ?? null, getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k),
  };
}

// ---------------------------------------------------------------- a browser: storage + wallet + engine

/** Every request body from any player, with the chain time when it was sent. */
const bodies: { at: bigint; body: string }[] = [];
let chainNow = 0n;

class FakeWindow extends EventTarget {
  okxwallet?: Eip1193;
}
async function browser(account: Address, hub: Address, engine: Address) {
  const kv = memStorage();
  const guard = new LeakGuard();
  const rpc = new Rpc(URL_, {
    guard: (b) => guard.check(b),
    minIntervalMs: 20, // local node; the app uses the default 200 ms
    fetch: async (u, i) => {
      bodies.push({ at: chainNow, body: String(i!.body) });
      return fetch(u, i);
    },
  });
  const reader = new ChainReader(rpc, { chainId: 196, hub, engine });
  const vault = new ClaimVault(kv);
  const flow = new ClaimFlow({ reader, vault, guard, pollMs: 250, timeoutMs: 60_000 });
  const win = new FakeWindow();
  win.okxwallet = {
    request: async ({ method, params = [] }) => {
      bodies.push({ at: chainNow, body: JSON.stringify({ method, params }) });
      if (method === "eth_requestAccounts" || method === "eth_accounts") return [account];
      if (method === "eth_sendTransaction") {
        const p = params[0] as Record<string, string>;
        return anvil("eth_sendTransaction", { from: p.from, to: p.to, data: p.data, value: p.value, gas: hex(5_000_000) });
      }
      return anvil(method, ...params);
    },
  };
  const wallet = new WalletStore(win, CHAIN, kv, (b) => guard.check(b));
  wallet.start();
  await wallet.connect();
  wallet.stop();
  const sender = { account, send: (t: Parameters<WalletStore["send"]>[0]) => wallet.send(t) };
  const storage = () => assessStorage({ local: () => kv, session: memStorage, crossOriginFrame: () => false, privateSignal: async () => false, now: Date.now });
  const state = async (tid: bigint) => {
    const v = await reader.view(tid, account);
    return { v, s: derivePlayer(v.t, v.player!, v.legs, v.timestamp) };
  };
  return { account, kv, guard, reader, vault, flow, sender, storage, state, attempts: new AttemptStore(kv) };
}
type Browser = Awaited<ReturnType<typeof browser>>;

// ---------------------------------------------------------------- playing

/**
 * Buttons for the next tick: press A (4) when doing so scores. SCORE is a register, so a press shows one tick later:
 * compare [A, idle] with [idle, idle]. Presses stop at `quit` points.
 */
function bot(seed: number, maxTicks: number, log: readonly number[], quit: number): number {
  if ((log[log.length - 1] ?? 0) & 4) return 0; // A is edge-triggered
  const after = (next: number[]) => {
    const m = new Machine(circuit, maxTicks, seed);
    for (const b of [...log, ...next]) m.tick(b);
    return m.score;
  };
  const idle = after([0, 0]);
  return idle < quit && after([4, 0]) > idle ? 4 : 0;
}

/** Play one round through the real PlaySession and its fixed-timestep loop, with a fake animation clock. */
async function playSession(seed: number, maxTicks: number): Promise<{ seed: number; score: number; over: boolean; log: number[] }> {
  const g = globalThis as any;
  let t = 0;
  const frames: ((n: number) => void)[] = [];
  const saved = { raf: g.requestAnimationFrame, caf: g.cancelAnimationFrame, doc: g.document, win: g.window, now: performance.now };
  g.requestAnimationFrame = (f: (n: number) => void) => frames.push(f);
  g.cancelAnimationFrame = () => {};
  g.document = new EventTarget();
  g.window = {};
  performance.now = () => t;
  try {
    const s = new PlaySession({ ...def, maxTicks }, circuit, seed);
    const done = new Promise<void>((res) => s.subscribe((x) => x.phase === "over" && res()));
    s.start();
    let acted = -1;
    while (s.snapshot().phase === "playing") {
      const snap = s.snapshot();
      if (snap.tick !== acted) {
        acted = snap.tick;
        if (bot(seed, maxTicks, snap.log, 99) & 4) {
          s.latch.down("A"); // a tap
          s.latch.up("A");
        }
      }
      t += 1000 / 60;
      frames.splice(0).forEach((f) => f(t));
    }
    await done;
    const e = s.snapshot();
    return { seed: e.seed, score: e.out.score, over: e.out.over, log: [...e.log] };
  } finally {
    Object.assign(g, { requestAnimationFrame: saved.raf, cancelAnimationFrame: saved.caf, document: saved.doc, window: saved.win });
    performance.now = saved.now;
  }
}
function playBot(seed: number, maxTicks: number, quit: number) {
  const m = new Machine(circuit, maxTicks, seed);
  while (!m.finished) m.tick(bot(seed, maxTicks, m.log, quit));
  return { seed, score: m.score, over: m.out.over, log: [...m.log] };
}

async function commitRun(b: Browser, tid: bigint, log: number[]) {
  const { v } = await b.state(tid);
  const p = b.flow.prepareCommit({ t: v.t, player: b.account, seed: v.player!.seed, circuit, attempt: { seed: v.player!.seed, log }, storage: await b.storage() });
  return p;
}

// ---------------------------------------------------------------- main

async function main() {
  console.log(`starting anvil fork on ${PORT}`);
  const node = spawn("anvil", ["--fork-url", "https://rpc.xlayer.tech", "--port", String(PORT), "--chain-id", "196", "--silent", "--retries", "20", "--fork-retry-backoff", "1500", "--timeout", "90000", "--gas-limit", "210000000"], { stdio: ["ignore", "ignore", "inherit"] });
  console.log(`anvil pid ${node.pid}`);
  try {
    for (let i = 0; ; i++) {
      try {
        await anvil("eth_chainId");
        break;
      } catch {
        if (i > 120) throw new Error("anvil did not start");
        await sleep(500);
      }
    }
    await story();
    console.log(`\nE2E PASS: ${checks} checks`);
  } finally {
    node.kill();
  }
}

async function story() {
  const [admin, sponsor, A, B, C, D, watcher, platform] = await anvil<Address[]>("eth_accounts") as [Address, Address, Address, Address, Address, Address, Address, Address];
  console.log(`fork at block ${BigInt(await anvil<Hex>("eth_blockNumber"))}`);

  console.log("\n1. deploy (pattern of contracts/test/fork/CoinOpFlow.t.sol) and list the mainnet CARRY chip");
  const processor = def.onchain!.processor;
  const circuitId = BigInt(def.onchain!.circuitId);
  const verifier = await deploy(admin, "ReplayVerifier", []);
  const engine = await deploy(admin, "CabinetEngine", [admin, FACTORY, OPENER, TAPESEND, SITE_REGISTRY, DOMAIN_BINDING]);
  const hub = await deploy(admin, "TournamentHub", [engine.address, verifier.address, admin, platform, [USDT0]]);
  const full = (functionName: string, args: unknown[]) => encodeFunctionData({ abi: [...hub.abi, ...engine.abi] as Abi, functionName, args });
  await tx(admin, engine.address, full("setHub", [hub.address]));
  await tx(admin, engine.address, "0x", 50_000_000_000_000_000n);
  await anvil("anvil_impersonateAccount", CHIP_OWNER);
  await anvil("anvil_setBalance", CHIP_OWNER, hex(10n ** 18n));
  await tx(CHIP_OWNER, processor, encodeFunctionData({ abi: parseAbi(["function safeTransferFrom(address,address,uint256)"]), functionName: "safeTransferFrom", args: [CHIP_OWNER, engine.address, circuitId] }));
  await tx(CHIP_OWNER, engine.address, full("listCabinet", [processor, circuitId, { tickHz: def.tickHz, maxTicks: def.maxTicks, version: 1, creator: CHIP_OWNER, siteName: "e2e fork only" }]), 80_000_000_000_000_000n);
  await anvil("anvil_stopImpersonatingAccount", CHIP_OWNER);

  console.log("\n2. create the tournament: 100 USDT0 pool (dealt on the fork), bond 0.001 OKB, reveal window 6 h");
  const pool = 100_000_000n;
  await anvil("anvil_dealERC20", sponsor, USDT0, hex(pool));
  ok((await balance(sponsor)) === pool, "sponsor holds the dealt pool");
  await tx(sponsor, USDT0, encodeFunctionData({ abi: erc20, functionName: "approve", args: [hub.address, pool] }));
  const t0 = BigInt((await anvil<{ timestamp: Hex }>("eth_getBlockByNumber", "latest", false)).timestamp);
  const start = t0 + 60n;
  const end = start + 3600n;
  const bond = 1_000_000_000_000_000n;
  await tx(sponsor, hub.address, full("createTournament", [{ cabinetId: 1n, token: USDT0, pool, entryFee: 0n, start, end, revealWindow: 21600, bond, perPlayerSeed: false, creatorBps: 1000, platformBps: 500, prizeBps: [5000, 2500, 1000] }]));
  const tid = 1n;
  chainNow = t0;
  if (process.argv[3] === "--hold") {
    console.log(`
VITE_COINOP_RPC=${URL_} VITE_COINOP_HUB=${hub.address} VITE_COINOP_ENGINE=${engine.address}
player ${A}
holding; Ctrl+C to stop`);
    await new Promise(() => setInterval(() => {}, 1000));
  }

  const a = await browser(A, hub.address, engine.address);
  const b = await browser(B, hub.address, engine.address);
  const c = await browser(C, hub.address, engine.address);
  const d = await browser(D, hub.address, engine.address);
  const list = await a.reader.list();
  ok(list.total === 1 && list.items[0]!.token.symbol.length > 0 && list.items[0]!.token.decimals === 6, `list: 1 tournament, token ${list.items[0]!.token.symbol}`);
  ok(phaseOf(list.items[0]!.t, list.timestamp) === "upcoming", "phase upcoming before start");

  console.log("\n3. enter before start; the seed is fixed only at start");
  confirmed(await a.flow.enter(tid, a.sender), "A enters early");
  ok((await a.state(tid)).s.kind === "entered" && (await a.state(tid)).v.player!.seed === 0, "A entered, no seed yet");
  await rejects(a.flow.open(tid, a.sender), "reverted", "open before start is refused");
  await warp(start);
  chainNow = start;
  ok(phaseOf((await a.state(tid)).v.t, (await a.state(tid)).v.timestamp) === "unopened", "phase unopened at start");
  confirmed(await a.flow.open(tid, a.sender), "A opens");
  for (const x of [b, c, d]) confirmed(await x.flow.enter(tid, x.sender), "enter");
  const { v } = await a.state(tid);
  const seed = v.player!.seed;
  ok(seedFor(v.t, A) === seed, "local seedFor == seedOf");
  ok(v.sharedSeed === seed && phaseOf(v.t, v.timestamp) === "live", `live, chain seed ${seed}`);
  ok((await a.reader.netlist(v.cabinet.processor, v.cabinet.circuitId)) === def.netlistHex.toLowerCase(), "on-chain netlist of CARRY == bundled netlist");
  ok(v.t.maxTicks === def.maxTicks && v.cabinet.tickHz === def.tickHz, "maxTicks and tickHz match the bundled cabinet");

  console.log("\n4. play: local attempts; A picks the best");
  const good = await playSession(seed, v.t.maxTicks);
  a.attempts.add(a.flow.scope(tid, A), good);
  const bad = playBot(seed, v.t.maxTicks, 3);
  a.attempts.add(a.flow.scope(tid, A), bad);
  const pickA = a.attempts.list(a.flow.scope(tid, A))[0]!;
  ok(pickA.score === good.score && good.score > bad.score, `attempts sorted: ${good.score} (PlaySession) over ${bad.score}`);
  const mid = playBot(seed, v.t.maxTicks, good.score - 3);

  console.log("\n5. commit: hash only");
  const pa = await commitRun(a, tid, a.attempts.log(pickA));
  ok(pa.backupFirst, "fresh storage: backup required before the commit");
  await rejects(a.flow.sendCommit(pa, a.sender, { backupConfirmed: false }), "backupNeeded", "commit without backup is refused");
  confirmed(await a.flow.sendCommit(pa, a.sender, { backupConfirmed: true }), "A commits");
  ok((await a.reader.commitment(tid, A)).hash === pa.hash, "commitmentOf == local hash");
  const pb1 = await commitRun(b, tid, bad.log);
  confirmed(await b.flow.sendCommit(pb1, b.sender, { backupConfirmed: true }), "B commits a weak run");
  const pc = await commitRun(c, tid, bad.log);
  confirmed(await c.flow.sendCommit(pc, c.sender, { backupConfirmed: true }), "C commits (and will not reveal)");

  // D fabricates: inflated score and a false checkpoint 0. Not possible through the app, so it is sent by hand.
  const fakeRun = buildRun(circuit, v.t.maxTicks, seed, bad.log);
  const fake: RevealArgs = { ...fakeRun, score: 999, checkpoints: [`0x${"11".repeat(32)}`, ...fakeRun.checkpoints.slice(1)], salt: newSalt() };
  await tx(D, hub.address, encodeFunctionData({ abi: hubAbi, functionName: "commit", args: [tid, hashRun(d.flow.scope(tid, D), fake)] }), bond);

  const pb2 = await commitRun(b, tid, mid.log);
  await anvil("evm_setAutomine", false);
  await warp(end - 5n);
  chainNow = end;
  const sending = b.flow.sendCommit(pb2, b.sender, { backupConfirmed: true });
  await sleep(1500);
  await anvil("evm_setNextBlockTimestamp", Number(end));
  await anvil("evm_mine");
  await anvil("evm_setAutomine", true);
  confirmed(await sending, "B replaces the commit in a block with timestamp == end");
  const sb = await b.state(tid);
  ok(sb.v.timestamp === end && sb.v.player!.commitment.hash === pb2.hash && sb.s.kind === "committed", "at timestamp == end the state is still committed");
  ok(sb.v.player!.commitment.bond === bond, "replacement paid no second bond");
  ok(sb.v.leaderboard === null && sb.v.commits === 4, "no leaderboard before the close, only counts (4 commits)");
  await rejects(a.flow.sendReveal(pa.scope, a.sender), "tooEarly", "reveal at timestamp == end is refused");

  console.log("\n6. leak check on every request sent up to `end`");
  const early = bodies.filter((x) => x.at <= end).map((x) => x.body);
  const secretsOf = (r: RevealArgs, l: number[]) => [r.salt.slice(2), r.inputsPacked.slice(2), replayToFragment({ seed, log: l }), ...r.checkpoints.map((k) => k.slice(2))];
  const secrets = [...secretsOf(pa.reveal, good.log), ...secretsOf(pb1.reveal, bad.log), ...secretsOf(pb2.reveal, mid.log), ...secretsOf(pc.reveal, bad.log)];
  ok(early.length > 50 && !early.some((x) => secrets.some((s) => x.toLowerCase().includes(s.toLowerCase()))), `${early.length} request bodies, ${secrets.length} secrets, 0 found`);

  console.log("\n7. reveal");
  await warp(end + 1n);
  chainNow = end + 1n;
  ok((await a.state(tid)).s.kind === "revealOpen", "reveal open at end + 1");
  await rejects(commitAfterClose(a, tid), "closed", "commit at end + 1 is refused");
  confirmed(await a.flow.sendReveal(pa.scope, a.sender), "A reveals");
  ok(bodies.some((x) => x.at > end && x.body.includes(pa.reveal.salt.slice(2))), "the reveal request does carry the salt (the leak search can find it)");
  b.kv.clear();
  await rejects(b.flow.sendReveal(pb2.scope, b.sender), "runNotHere", "B lost storage");
  ok(importBackup(b.vault, pb2.scope, pb2.backup).ok, "B imports the backup");
  confirmed(await b.flow.sendReveal(pb2.scope, b.sender), "B reveals");
  await tx(D, hub.address, encodeFunctionData({ abi: hubAbi, functionName: "reveal", args: [tid, D, fake] }));
  let s = (await a.state(tid));
  ok(s.s.kind === "revealed" && s.v.leaderboard![0]!.claim.score === 999, "D's fabricated 999 leads while unverified");
  const dId = s.v.leaderboard![0]!.claim.id;

  console.log("\n8. challenge D on chain (chunk 0, zero state)");
  const ch = await tx(watcher, hub.address, full("challenge", [dId, 0n, `0x${"00".repeat(Math.ceil(circuit.info.nState / 8))}`, fake.inputsPacked, fake.checkpoints]));
  console.log(`  challenge gas ${BigInt(ch.gasUsed)}`);
  ok((await d.state(tid)).s.kind === "invalidated", "D is invalidated");
  s = await a.state(tid);
  ok(s.v.leaderboard!.map((r) => r.claim.player.toLowerCase()).join() === [A, B].join().toLowerCase(), "leaderboard is A, B");
  ok(s.v.leaderboard![0]!.claim.score === good.score && s.v.leaderboard![1]!.claim.score === mid.score, `scores ${good.score}, ${mid.score}`);

  console.log("\n9. windows close, finalize, paid");
  const rd = revealDeadline(v.t);
  await warp(rd);
  ok((await c.state(tid)).s.kind === "revealOpen", "C could still reveal at revealDeadline");
  await rejects(c.flow.reclaimBond(tid, C, c.sender), "tooEarly", "bond not reclaimable at revealDeadline");
  await warp(rd + 1n);
  const cs = (await c.state(tid)).s;
  ok(cs.kind === "missedReveal" && cs.bond === bond, "C missed the reveal, bond reclaimable");
  await rejects(c.flow.sendReveal(pc.scope, c.sender), "revealWindowOver", "reveal at revealDeadline + 1 is refused");
  confirmed(await c.flow.reclaimBond(tid, C, c.sender), "C reclaims the bond");
  confirmed(await c.flow.withdraw(c.sender), "C withdraws");
  const cd = challengeDeadline(v.t);
  await warp(cd);
  ok((await a.state(tid)).s.kind === "revealed", "still challengeable at challengeDeadline");
  await rejects(a.flow.finalize(tid, a.sender), "tooEarly", "finalize at challengeDeadline is refused");
  await warp(cd + 1n);
  ok((await a.state(tid)).s.kind === "awaitingFinalize", "awaiting finalize");
  const before = [await balance(A), await balance(B)] as const;
  confirmed(await b.flow.finalize(tid, b.sender), "anyone finalizes (B)");
  const fa = (await a.state(tid)).s;
  const fb = (await b.state(tid)).s;
  ok(fa.kind === "paid" && fa.amount === 50_000_000n, `A: ${fa.kind}`);
  ok(fb.kind === "paid" && fb.amount === 25_000_000n, `B: ${fb.kind}`);
  ok((await balance(A)) - before[0] === 50_000_000n && (await balance(B)) - before[1] === 25_000_000n, "USDT0 arrived: 50 and 25 from the container");
  ok((await d.state(tid)).s.kind === "invalidated", "D stays invalidated");
  const end_ = await a.state(tid);
  ok(phaseOf(end_.v.t, end_.v.timestamp, end_.v.legs) === "settled", "tournament settled");
  ok(end_.v.player!.credit === bond, "A's bond is credited");
  confirmed(await a.flow.withdraw(a.sender), "A withdraws the bond");
  ok((await a.state(tid)).v.player!.credit === 0n, "nothing left to withdraw");
}

/** A new run of the same player, after the close. */
async function commitAfterClose(a: Browser, tid: bigint) {
  const { v } = await a.state(tid);
  const q = a.flow.prepareCommit({ t: v.t, player: a.account, seed: v.player!.seed, circuit, attempt: playBot(v.player!.seed, v.t.maxTicks, 5), storage: await a.storage() });
  return a.flow.sendCommit(q, a.sender, { backupConfirmed: true });
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});

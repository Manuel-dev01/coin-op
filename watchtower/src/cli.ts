#!/usr/bin/env node
/** coinop run | verify <claimId> | challenge <claimId>. See docs/WATCHTOWER.md. Reads the environment only, never a .env file. */
import { parseArgs } from "node:util";
import { getAddress, isAddress, type Address } from "viem";
import { Chain } from "./chain";
import { errText, Log, redact } from "./log";
import { RpcPool } from "./rpc";
import { accountFromKey, Sender } from "./sender";
import { startServer } from "./server";
import { Store, toJson } from "./store";
import { estimateGas, fromVerification, Tower } from "./tower";
import { DataMissing as RelayDataMissing, DEFAULT_LIMITS, loadCabinets, Relay, RelayState, ViemRelayChain } from "./relay";
import { Receipts } from "./receipts";
import { verifyClaim, type Verification } from "./verify";

const USAGE = `coinop: the COIN-OP watchtower

  coinop verify <claimId>      re-run a claim on the simulator and on chain. No key, sends nothing.
                               exit code 0 = verified, 1 = fraud, 2 = could not verify
  coinop run                   watch, verify, report. Dry-run: sends nothing
  coinop run --send            also challenge bad claims, finalize and settle (needs WATCHTOWER_PK)
  coinop challenge <claimId>   one claim; simulates only, unless --send
                               --from-chain: trust the chain's re-run where the simulator disagrees (a person decides)

  coinop relay                 TapeSend relay: ghost challenges from ChallengeRelay, plus payout receipts when --hub is
                               given. Dry-run: decides everything, sends nothing
  coinop relay --send          also deliver them from the lobby container (needs LOBBY_PK: the lobby NFT holder's key)
       --relay 0x.. (env COINOP_RELAY)  --hub 0x.. (optional, receipts)  --per-sender 5  --per-pair 1  --per-hour 30
       --max-back 2000 (blocks)  --data dir  --interval 10 (s)  --once  --min-balance 0.002 (OKB)

  --hub 0x..        TournamentHub       (env COINOP_HUB; default on chain 196: the live mainnet hub)
  --rpc url,url     two or more RPCs    (env COINOP_RPCS, default https://rpc.xlayer.tech)
  --chain 196       chain id            (env COINOP_CHAIN_ID)
  --rps 6           requests per second and RPC
  --json            verify: print the receipt as JSON
  run: --data dir  --interval 5 (s)  --once  --no-keeper  --cabinets 1,2  --tids 3,4  --near 600 (s)
       --port 8788  --host 127.0.0.1  --min-balance 0.01 (OKB)  --withdraw-min 0.002 (OKB; 0 = keep won bonds in the hub)
       --guard-min-bond 0.001 (OKB; also guard any tournament whose bond is at least this)  --min-float 0.01 (OKB; engine float alert)      (env ALERT_WEBHOOK: POST alerts there)`;

const { values: o, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    hub: { type: "string" }, rpc: { type: "string" }, chain: { type: "string" }, rps: { type: "string" }, json: { type: "boolean" },
    data: { type: "string" }, interval: { type: "string" }, once: { type: "boolean" }, send: { type: "boolean" }, "no-keeper": { type: "boolean" },
    cabinets: { type: "string" }, tids: { type: "string" }, near: { type: "string" }, port: { type: "string" }, host: { type: "string" },
    "min-balance": { type: "string" }, "withdraw-min": { type: "string" }, "guard-min-bond": { type: "string" }, "min-float": { type: "string" }, "from-chain": { type: "boolean" }, "attempt-ms": { type: "string" }, help: { type: "boolean" },
    relay: { type: "string" }, "per-sender": { type: "string" }, "per-pair": { type: "string" }, "per-hour": { type: "string" }, "max-back": { type: "string" },
  },
});

const num = (s: string | undefined, dflt: number, name: string): number => {
  const v = s === undefined ? dflt : Number(s);
  if (!Number.isFinite(v) || v < 0) throw new Error(`--${name} must be a number`);
  return v;
};
const ids = (s: string | undefined) => (s ? s.split(",").map((x) => BigInt(x.trim())) : undefined);

/** The live TournamentHub on X Layer mainnet (docs/STATUS.md "Deployed"); the default when the chain is 196. */
const MAINNET_HUB = "0x5751d48dBdda49bAC6360f14186842E77B5D3Fd5";

function setup(log: Log) {
  const urls = (o.rpc ?? process.env.COINOP_RPCS ?? "https://rpc.xlayer.tech").split(",").map((u) => u.trim()).filter(Boolean);
  const chainId = num(o.chain ?? process.env.COINOP_CHAIN_ID, 196, "chain");
  const hub = o.hub ?? process.env.COINOP_HUB ?? (chainId === 196 ? MAINNET_HUB : undefined);
  if (!hub || !isAddress(hub)) throw new Error("set --hub or COINOP_HUB to the TournamentHub address");
  const pool = new RpcPool({ urls, chainId, rps: num(o.rps, 6, "rps"), log });
  return { hub: getAddress(hub) as Address, pool, chainId, chain: new Chain(pool, getAddress(hub)), urls };
}

function claimArg(): bigint {
  if (!/^\d+$/.test(positionals[1] ?? "")) throw new Error("which claim? give its number");
  return BigInt(positionals[1]!);
}

function print(v: Verification, gasTotal: string | null): void {
  const { claim, round, claimId } = v.data;
  const say = (verdict: string, chunk: number | null, score: number | null) => `${verdict}${chunk === null ? "" : ` in chunk ${chunk}`}${score === null ? "" : `, score ${score}`}`;
  console.log(`claim ${claimId} · tournament ${claim.tid} · player ${claim.player}`);
  console.log(`claimed score ${claim.score} after ${claim.nTicks} ticks · seed ${round.seed} · circuit ${round.processor}#${round.circuitId} (${v.circuit.gateCount} cells)`);
  console.log(`replay: ${v.sim.chunks} chunks, from block ${claim.blockNumber}, hashes to the claim's commitment`);
  console.log(`simulator:  ${say(v.sim.verdict, v.sim.badChunk, v.sim.score)} (${v.simMs.toFixed(0)} ms)`);
  console.log(`X Layer:    ${say(v.chain.verdict, v.chain.badChunk, v.chain.score)} (${v.chain.calls} eth_call, ${v.chainMs.toFixed(0)} ms${gasTotal ? `, ${gasTotal} gas estimated` : ""})`);
  if (v.note) console.log(`note: ${v.note}`);
  console.log(v.status === "verified" ? "VERIFIED" : v.status === "fraud" ? "FRAUD" : "NOT VERIFIED: simulator and chain disagree");
  if (claim.status === 2) console.log("(already Invalid on chain)");
}

async function verify(): Promise<number> {
  const { chain, chainId, hub } = setup(new Log({ quiet: true }));
  const v = await verifyClaim(chain, claimArg());
  const gas = await estimateGas(chain, v).catch(() => null);
  if (o.json) {
    const { claim, claimId } = v.data;
    console.log(toJson({ chainId, hub, claimId, tid: claim.tid, player: claim.player, score: claim.score, nTicks: claim.nTicks, onChainStatus: claim.status, simMs: Math.round(v.simMs), simVerdict: v.sim.verdict, chunks: v.sim.chunks, ...fromVerification(v), gas }));
  } else print(v, gas?.total ?? null);
  return v.status === "verified" ? 0 : v.status === "fraud" ? 1 : 2;
}

async function run(): Promise<number> {
  const quiet = new Log({ quiet: true });
  const { hub, chainId, urls } = setup(quiet);
  const store = new Store(o.data ?? process.env.COINOP_DATA ?? "data", chainId, hub);
  const log = new Log({ alertFile: `${store.dir}/alerts.jsonl`, webhook: process.env.ALERT_WEBHOOK });
  const { chain, pool } = setup(log);
  const account = o.send ? accountFromKey(process.env.WATCHTOWER_PK) : null;
  store.lock();
  const sender = account ? new Sender({ account, pool, store, log, chainId, attemptMs: num(o["attempt-ms"], 20_000, "attempt-ms") }) : undefined;
  const tower = new Tower({
    chain, store, log, chainId, sender, keeper: !o["no-keeper"], passBudgetMs: o.once ? Infinity : undefined, cabinets: ids(o.cabinets), tids: ids(o.tids), nearSec: num(o.near, 600, "near"),
    minBalanceWei: BigInt(Math.round(num(o["min-balance"], 0.01, "min-balance") * 1e9)) * 1_000_000_000n,
    withdrawMinWei: BigInt(Math.round(num(o["withdraw-min"], 0.002, "withdraw-min") * 1e9)) * 1_000_000_000n,
    guardMinBondWei: o["guard-min-bond"] === undefined ? undefined : BigInt(Math.round(num(o["guard-min-bond"], 0, "guard-min-bond") * 1e9)) * 1_000_000_000n,
    minFloatWei: BigInt(Math.round(num(o["min-float"], 0.01, "min-float") * 1e9)) * 1_000_000_000n,
  });
  log.info(`watchtower ${sender ? `SENDING as ${sender.address}` : "DRY RUN"} · hub ${hub} · chain ${chainId} · ${urls.length} RPC(s)`);
  if (urls.length < 2) log.alert("warn", "one-rpc", "only one RPC is configured: no failover (use --rpc url1,url2)");
  if (sender && !tower.filtered) log.alert("warn", "no-tids", "sending without --tids or --guard-min-bond: anyone can create bond-0 tournaments on our cabinets and make this wallet pay to challenge them");
  const abort = new AbortController();
  for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, () => abort.abort());
  const server = o.port ? await startServer({ port: num(o.port, 8788, "port"), host: o.host ?? "127.0.0.1", snapshot: () => tower.snapshot(), store }) : null;
  try {
    if (o.once) {
      await tower.resume();
      return (await tower.pass()) ? 0 : 2;
    }
    await tower.run({ intervalMs: num(o.interval, 5, "interval") * 1000, signal: abort.signal });
    return 0;
  } finally {
    server?.close();
    store.unlock();
  }
}

async function challenge(): Promise<number> {
  const quiet = new Log();
  const { hub, chainId, chain, pool } = setup(quiet);
  const id = claimArg();
  const store = new Store(o.data ?? process.env.COINOP_DATA ?? "data", chainId, hub);
  const account = o.send ? accountFromKey(process.env.WATCHTOWER_PK) : null;
  if (account) store.lock();
  try {
    const sender = account ? new Sender({ account, pool, store, log: quiet, chainId }) : undefined;
    const tower = new Tower({ chain, store, log: quiet, chainId, sender, keeper: false });
    return (await tower.challengeOne(id, !!o["from-chain"])) ? 0 : 2;
  } finally {
    if (account) store.unlock();
  }
}

/** coinop relay: ChallengeRelay requests -> TapeSend from the lobby container, and receipts for paid prize legs. */
async function relay(): Promise<number> {
  const relayAddr = o.relay ?? process.env.COINOP_RELAY;
  if (!relayAddr || !isAddress(relayAddr)) throw new Error("set --relay or COINOP_RELAY to the ChallengeRelay address");
  const urls = (o.rpc ?? process.env.COINOP_RPCS ?? "https://rpc.xlayer.tech").split(",").map((u) => u.trim()).filter(Boolean);
  const chainId = num(o.chain ?? process.env.COINOP_CHAIN_ID, 196, "chain");
  const relayA = getAddress(relayAddr) as Address;
  const store = new Store(o.data ?? process.env.COINOP_DATA ?? "data", chainId, relayA);
  const log = new Log({ alertFile: `${store.dir}/alerts.jsonl`, webhook: process.env.ALERT_WEBHOOK });
  const pool = new RpcPool({ urls, chainId, rps: num(o.rps, 6, "rps"), log });
  const account = o.send ? accountFromKey(process.env.LOBBY_PK, "LOBBY_PK") : null;
  if (account) store.lock();
  try {
    const messenger = account ? new Sender({ account, pool, store, log, chainId, attemptMs: num(o["attempt-ms"], 20_000, "attempt-ms") }) : undefined;
    const state = new RelayState(store.dir, chainId, relayA, !!messenger);
    const chain = new ViemRelayChain(pool.client(), relayA);
    const cabinets = loadCabinets();
    const r = new Relay({
      chain, state, log, cabinets, relay: relayA, messenger,
      limits: { perSender: num(o["per-sender"], DEFAULT_LIMITS.perSender, "per-sender"), perPair: num(o["per-pair"], DEFAULT_LIMITS.perPair, "per-pair"), perHour: num(o["per-hour"], DEFAULT_LIMITS.perHour, "per-hour") },
      minBalanceWei: BigInt(Math.round(num(o["min-balance"], 0.002, "min-balance") * 1e9)) * 1_000_000_000n,
    });
    const hubAddr = o.hub ?? process.env.COINOP_HUB;
    const receipts = hubAddr && isAddress(hubAddr)
      ? new Receipts({ hubChain: new Chain(pool, getAddress(hubAddr)), pc: pool.client(), relay: r, state, log, cabinets, maxBackBlocks: BigInt(num(o["max-back"], 2000, "max-back")), tids: ids(o.tids) })
      : null;
    log.info(`relay ${messenger ? `SENDING as ${messenger.address}` : "DRY RUN"} · ChallengeRelay ${relayA} · receipts ${receipts ? `on (hub ${hubAddr})` : "off"} · cabinets ${[...cabinets.keys()].join(",")} · ${urls.length} RPC(s)`);
    if (urls.length < 2) log.alert("warn", "one-rpc", "only one RPC is configured: no failover (use --rpc url1,url2)");
    await r.resume();
    const abort = new AbortController();
    for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => abort.abort());
    const once = async (): Promise<boolean> => {
      try {
        const n = await r.pass();
        if (n) log.info(`handled ${n} challenge request(s)`);
        if (receipts) {
          const head = await chain.head();
          const sending = !!messenger && (await r.canSend());
          const k = await receipts.pass(head.block, sending);
          if (k) log.info(`handled ${k} receipt(s)`);
        }
        return true;
      } catch (e) {
        log.alert(e instanceof RelayDataMissing ? "warn" : "critical", "relay:pass", `relay pass failed (retried next pass): ${errText(e)}`);
        return false;
      }
    };
    if (o.once) return (await once()) ? 0 : 2;
    const every = num(o.interval, 10, "interval") * 1000;
    while (!abort.signal.aborted) {
      await once();
      if (account) store.touchLock();
      const until = Date.now() + every;
      while (Date.now() < until && !abort.signal.aborted) await new Promise((res) => setTimeout(res, 250));
    }
    return 0;
  } finally {
    if (account) store.unlock();
  }
}

const commands: Record<string, () => Promise<number>> = { verify, run, challenge, relay };
const cmd = commands[positionals[0] ?? ""];
if (!cmd || o.help) {
  console.log(USAGE);
  process.exitCode = o.help ? 0 : 2;
} else {
  try {
    process.exitCode = await cmd();
  } catch (e) {
    console.error(`error: ${redact(errText(e))}`);
    process.exitCode = 2;
  }
}

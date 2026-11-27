/**
 * Full dress rehearsal of the mainnet launch on an anvil fork of X Layer (port 8549). Sends nothing to the real network and
 * reads no key: the real deployer is impersonated on the fork, everyone else is a throwaway address with test balances.
 *
 *   pnpm exec tsx --tsconfig web/tsconfig.json scripts/rehearsal.ts --dir <built site>  [--lobby] [--keep] [--rpc URL]
 *
 * --lobby: only the launch path (open the lobby container, publish as the NFT holder, bind the name, read back).
 *
 * It runs the very scripts the runbook uses (contracts/script/CoinOp.s.sol, scripts/publish-deweb.ts) on the real taped-out
 * cabinets #3 and #4, plays a tournament with the web app's own claim code, and prints the cost of every stage against the
 * deployer's real balance. Output: .cache/rehearsal/report.json. --keep leaves anvil running (its PID is printed).
 */
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type Abi, type Address, type Hex, createPublicClient, createWalletClient, defineChain, formatEther, formatUnits, http, parseAbi, parseEther,
} from "viem";
import { buildCircuit, hexToBytes, packBits, bytesToHex } from "../sim/src/index.ts";
import { buildRun, hashRun, newSalt, type Run } from "../web/src/engine/claim.ts";
import { Machine } from "../web/src/engine/machine.ts";
import * as site from "./publish-deweb.ts";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const CONTRACTS = join(ROOT, "contracts");
const LOBBY_ONLY = process.argv.includes("--lobby"); // the launch path only: open, publish as the holder, bind
const WORK = join(ROOT, ".cache", LOBBY_ONLY ? "rehearsal-lobby" : "rehearsal");
const PORT = 8549;
const LOCAL = `http://127.0.0.1:${PORT}`;
const argOf = (k: string) => {
  const i = process.argv.indexOf(`--${k}`);
  return i < 0 ? undefined : (process.argv[i + 1] ?? "");
};
const REMOTE = argOf("rpc") ?? process.env.XLAYER_RPC ?? "https://rpc.xlayer.tech";
const SITE_DIR = resolve(argOf("dir") ?? join(ROOT, "web", "dist"));
const KEEP = process.argv.includes("--keep");

const DEPLOYER: Address = "0xc3fa98E6e276f840B636fB2D979d2a3F37585938"; // public address; impersonated on the fork only
const USDT0: Address = "0x779Ded0c9e1022225f8E0630b35a9b54bE713736";
const BEM: Address = "0x60e62Efa9405d6873C5deaBD4E6CC91c25363952";
const CPU = site.PROCESSOR;
const user = (n: number): Address => `0x${(0xc01d0000 + n).toString(16).padStart(40, "0")}`; // keyless test addresses
const [ADMIN, PLATFORM, SPONSOR, PUBLISHER, ALICE, BOB, TOWER, ANYONE] = [DEPLOYER, user(2), user(3), user(4), user(5), user(6), user(7), user(8)];
const CARRY = 3n;
const BITRAIN = 4n;
const LOBBY = 1n;
const POOL = 10_000_000n; // 10 USDT0
const BOND = parseEther("0.001");
const FLOAT = parseEther("0.02");

const chain = defineChain({
  id: 196, name: "X Layer fork", nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 }, rpcUrls: { default: { http: [LOCAL] } },
});
const transport = http(LOCAL, { timeout: 180_000, retryCount: 2 });
const pub = createPublicClient({ chain, transport, pollingInterval: 200 });
const erc20 = parseAbi(["function balanceOf(address) view returns (uint256)"]);
const misc = parseAbi(["function ownerOf(uint256) view returns (address)", "function BATCH_FEE() view returns (uint256)"]);

type Line = { stage: string; who: string; from: Address; okb: bigint; gas: bigint; txs: number; usdt0: bigint; payer: "deployer" | "other" };
const lines: Line[] = [];
const checks: string[] = [];
let gasPrice = 0n; // mainnet eth_gasPrice at the start
function ok(cond: boolean, what: string) {
  if (!cond) throw new Error(`CHECK FAILED: ${what}`);
  checks.push(what);
  console.log(`  ok  ${what}`);
}
const rpc = (method: string, params: unknown[]) => pub.request({ method, params } as never) as Promise<unknown>;
const okbOf = (a: Address) => pub.getBalance({ address: a });
const usdtOf = (a: Address) => pub.readContract({ address: USDT0, abi: erc20, functionName: "balanceOf", args: [a] });

/** Run `fn` and record what it cost `from` (value and gas), from balances and receipts. */
async function cost<T>(stage: string, who: string, from: Address, fn: () => Promise<T>): Promise<T> {
  const [b0, u0, n0, h0] = [await okbOf(from), await usdtOf(from), await pub.getTransactionCount({ address: from }), await pub.getBlockNumber()];
  const r = await fn();
  let gas = 0n;
  let paid = 0n;
  for (let h = h0 + 1n; h <= (await pub.getBlockNumber()); h++) {
    const b = await pub.getBlock({ blockNumber: h, includeTransactions: true });
    for (const t of b.transactions) {
      if (t.from.toLowerCase() !== from.toLowerCase()) continue;
      const rc = await pub.getTransactionReceipt({ hash: t.hash });
      gas += rc.gasUsed;
      paid += rc.gasUsed * rc.effectiveGasPrice;
    }
  }
  const l: Line = {
    // The fork's base fee decays over empty blocks, so gas is re-priced at the mainnet price read when the run started.
    stage, who, from, gas, okb: b0 - (await okbOf(from)) - paid + gas * gasPrice, usdt0: u0 - (await usdtOf(from)),
    txs: (await pub.getTransactionCount({ address: from })) - n0, payer: from === DEPLOYER ? "deployer" : "other",
  };
  lines.push(l);
  console.log(`  cost ${stage}: ${formatEther(l.okb)} OKB, ${l.txs} tx, ${gas} gas${l.usdt0 ? `, ${formatUnits(l.usdt0, 6)} USDT0` : ""}`);
  return r;
}

// ------------------------------------------------------------------ forge stages

function forge(sig: string, args: string[], sender: Address, env: Record<string, string>, broadcast: boolean) {
  const a = ["script", "script/CoinOp.s.sol", "--sig", sig, ...args, "--rpc-url", LOCAL, "--sender", sender, "--non-interactive"];
  if (broadcast) a.push("--broadcast", "--unlocked", "--slow");
  const name = sig.replace(/\(.*/, "");
  const r = spawnSync("forge", a, {
    cwd: CONTRACTS,
    encoding: "utf8",
    maxBuffer: 1 << 28,
    env: {
      ...process.env,
      KEY_FROM_ENV: "false",
      FOUNDRY_CONFIG: "script/foundry.deploy.toml",
      FOUNDRY_OUT: join(WORK, "out"),
      FOUNDRY_CACHE_PATH: join(WORK, "cache"),
      FOUNDRY_BROADCAST: join(WORK, "broadcast"), // never contracts/broadcast: that holds the real mainnet records
      DEPLOYMENTS_FILE: "script/deployments/rehearsal.json",
      ...(broadcast ? { APPROVED: name } : {}),
      ...env,
    },
  });
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  writeFileSync(join(WORK, `${String(lines.length).padStart(2, "0")}-${name}-${Date.now()}.log`), out);
  return { ok: r.status === 0, out };
}

async function stage(label: string, sig: string, args: string[], sender: Address, who: string, env: Record<string, string> = {}) {
  console.log(`\n# ${label}`);
  return cost(label, who, sender, async () => {
    const r = forge(sig, args, sender, env, true);
    if (!r.ok) throw new Error(`stage ${sig} failed:\n${r.out.slice(-3000)}`);
    return r.out;
  });
}

function refused(what: string, sig: string, args: string[], sender: Address, env: Record<string, string>, needle: string) {
  const r = forge(sig, args, sender, env, false);
  ok(!r.ok && r.out.includes(needle), `refused: ${what} ("${needle}")`);
}

async function idempotent(sig: string, args: string[], sender: Address, env: Record<string, string> = {}) {
  const n = await pub.getTransactionCount({ address: sender });
  const r = forge(sig, args, sender, env, true);
  ok(r.out.includes("SKIP") && (await pub.getTransactionCount({ address: sender })) === n, `re-run of ${sig} ${args.join(" ")} sends nothing`);
}

// ------------------------------------------------------------------ fork

let anvil: ChildProcess | undefined;
async function startFork(): Promise<bigint> {
  const remote = createPublicClient({ transport: http(REMOTE, { timeout: 60_000, retryCount: 6 }) });
  const head = await remote.getBlockNumber();
  gasPrice = await remote.getGasPrice();
  const busy = await fetch(LOCAL, { method: "POST", body: "{}" }).then(() => true, () => false);
  if (busy) throw new Error(`port ${PORT} is in use: not touching a process this script did not start`);
  const log = openSync(join(WORK, "anvil.log"), "a"); // a file, not a pipe: --keep outlives this process
  anvil = spawn("anvil", [
    "--fork-url", REMOTE, "--fork-block-number", String(head - 5n), "--port", String(PORT), "--chain-id", "196", "--auto-impersonate",
    "--retries", "20", "--fork-retry-backoff", "2000", "--timeout", "120000", "--no-rate-limit", "--silent",
  ], { stdio: ["ignore", log, log], detached: KEEP, windowsHide: true });
  console.log(`anvil PID ${anvil.pid}, fork of block ${head - 5n}`);
  for (let i = 0; i < 120; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    if (anvil.exitCode !== null) throw new Error("anvil exited, see .cache/rehearsal/anvil.log");
    if (await pub.getChainId().then((id) => id === 196, () => false)) return head - 5n;
  }
  throw new Error("anvil did not start");
}

async function send(from: Address, address: Address, abi: Abi, functionName: string, args: unknown[], value = 0n) {
  const w = createWalletClient({ account: from, chain, transport });
  const hash = await w.writeContract({ address, abi, functionName, args, value } as never);
  const r = await site.waitReceipt(pub as never, hash);
  if (r.status !== "success") throw new Error(`${functionName} reverted`);
  return r;
}

async function warpTo(ts: bigint) {
  const now = (await pub.getBlock()).timestamp;
  if (ts > now) await rpc("evm_setNextBlockTimestamp", [Number(ts)]);
  await rpc("evm_mine", []);
}

// ------------------------------------------------------------------ play

const fixture = (f: string) => {
  const j = JSON.parse(readFileSync(join(CONTRACTS, "test", "fixtures", f), "utf8")) as { netlist: Hex };
  return buildCircuit(hexToBytes(j.netlist), 21, 86);
};
type Circuit = ReturnType<typeof fixture>;
type Played = { run: Run; log: number[]; circuit: Circuit; seed: number };

/** Random play on the bit-exact simulator; keeps the best of `tries` rounds. */
function play(circuit: Circuit, seed: number, maxTicks: number, tries: number, rngSeed: number): Played {
  let x = rngSeed >>> 0 || 1;
  const rnd = () => ((x = (Math.imul(x, 1664525) + 1013904223) >>> 0) >>> 8) / 2 ** 24;
  let best: { score: number; log: number[] } | undefined;
  for (let k = 0; k < tries; k++) {
    const m = new Machine(circuit, maxTicks, seed);
    let held = 0;
    while (!m.finished) {
      if (rnd() < 0.4) held = Math.floor(rnd() * 16);
      m.tick(held);
    }
    if (!best || m.score > best.score) best = { score: m.score, log: [...m.log] };
  }
  if (!best || best.score === 0) throw new Error("no scoring run found");
  return { run: buildRun(circuit, maxTicks, seed, best.log), log: best.log, circuit, seed };
}

function stateAtChunk(p: Played, maxTicks: number, j: number): Hex {
  const m = new Machine(p.circuit, maxTicks, p.seed);
  if (j === 0) return bytesToHex(packBits(new Uint8Array(p.circuit.info.nState)));
  for (let i = 0; m.ticks < 30 * j; i++) m.tick(p.log[i]!);
  return bytesToHex(packBits(m.state));
}

// ------------------------------------------------------------------ main

async function main() {
  rmSync(WORK, { recursive: true, force: true });
  mkdirSync(WORK, { recursive: true });
  const depFile = join(CONTRACTS, "script", "deployments", "rehearsal.json");
  for (const f of [depFile, `${depFile}.dry-run.json`]) rmSync(f, { force: true });

  const block = await startFork();
  const [realOkb, realBem, realUsdt] = [
    await okbOf(DEPLOYER),
    await pub.readContract({ address: BEM, abi: erc20, functionName: "balanceOf", args: [DEPLOYER] }),
    await usdtOf(DEPLOYER),
  ];
  console.log(`deployer at block ${block}: ${formatEther(realOkb)} OKB, ${formatUnits(realBem, 8)} BEM, ${formatUnits(realUsdt, 6)} USDT0 (left as it is)`);
  for (const id of [LOBBY, CARRY, BITRAIN]) {
    const o = await pub.readContract({ address: CPU, abi: misc, functionName: "ownerOf", args: [id] });
    ok(o === DEPLOYER, `real circuit #${id} is held by the deployer`);
  }
  for (const a of [SPONSOR, PUBLISHER, ALICE, BOB, TOWER, ANYONE]) await rpc("anvil_setBalance", [a, "0xde0b6b3a7640000"]);
  if (LOBBY_ONLY) return lobbyOnly(block, realOkb, realBem, realUsdt);
  await rpc("anvil_dealERC20", [SPONSOR, USDT0, `0x${POOL.toString(16)}`]);
  ok((await usdtOf(SPONSOR)) === POOL, "sponsor has 10 test USDT0 (fork only)");

  // ---- contracts
  const depEnv = { ADMIN, PLATFORM };
  const noApproval = forge("deploy()", [], DEPLOYER, { ...depEnv, APPROVED: "" }, true);
  ok(!noApproval.ok && noApproval.out.includes("broadcast refused"), "refused: broadcast without APPROVED=<stage>");
  await stage("1 deploy 3 contracts", "deploy()", [], DEPLOYER, "deployer", depEnv);
  const dep = JSON.parse(readFileSync(depFile, "utf8")) as { verifier: Address; engine: Address; hub: Address };
  await idempotent("deploy()", [], DEPLOYER, depEnv);
  refused("deposit before wiring", "deposit(uint256)", ["3"], DEPLOYER, {}, "run wire() first");
  await stage("2 wire engine.setHub", "wire()", [], DEPLOYER, "deployer");
  await idempotent("wire()", [], DEPLOYER);
  refused("float above 0.05 OKB", "fundFloat(uint256)", [String(parseEther("0.06"))], DEPLOYER, {}, "float target above");
  await stage("3 fund engine float", "fundFloat(uint256)", [String(FLOAT)], DEPLOYER, "deployer");
  await idempotent("fundFloat(uint256)", [String(FLOAT)], DEPLOYER);

  // ---- cabinets
  refused("a non-cabinet circuit", "deposit(uint256)", ["2"], DEPLOYER, {}, "unknown cabinet circuit");
  for (const [id, name, over] of [[CARRY, "CARRY", "341"], [BITRAIN, "BIT RAIN", "329"]] as const) {
    await stage(`4 deposit NFT ${name}`, "deposit(uint256)", [String(id)], DEPLOYER, "deployer");
    await idempotent("deposit(uint256)", [String(id)], DEPLOYER);
    refused(`${name} maxTicks ${over}`, "list(uint256)", [String(id)], DEPLOYER, { MAX_TICKS: over }, "maxTicks above this chip");
    await stage(`5 list ${name}`, "list(uint256)", [String(id)], DEPLOYER, "deployer");
    await idempotent("list(uint256)", [String(id)], DEPLOYER);
  }

  // ---- lobby and site
  await stage("6 open lobby container", "openLobby(uint256)", [String(LOBBY)], DEPLOYER, "deployer");
  await idempotent("openLobby(uint256)", [String(LOBBY)], DEPLOYER);
  await publish();

  // ---- tournament
  await tournament(dep.engine, dep.hub, dep.verifier);

  console.log("\n# read-only check");
  const c = forge("check()", [], ANYONE, {}, false);
  ok(c.out.includes("CHECK PASSED"), "check() passes on the final state");
  await report(block, realOkb, realBem, realUsdt);
}

/** Launch path: the deployer holds circuit #1 and publishes the lobby itself. No engine, no operator. */
async function lobbyOnly(block: bigint, okb: bigint, bem: bigint, usdt: bigint) {
  const files = site.loadDir(SITE_DIR);
  const bytes = files.reduce((n, f) => n + f.bytes.length, 0);
  console.log(`
# L0 dry run before anything exists (${files.length} files, ${bytes} bytes)`);
  const dry0 = cli(["--circuit", "1", "--dir", SITE_DIR]);
  ok(dry0.out.includes("not opened yet") && dry0.out.includes("DRY RUN"), `dry run before opening: ${/DRY RUN.*/.exec(dry0.out)?.[0]}`);
  refused("openLobby on a cabinet circuit", "openLobby(uint256)", ["3"], DEPLOYER, {}, "lobby circuit is 1");
  refused("openLobby by a non-holder", "openLobby(uint256)", ["1"], ANYONE, {}, "does not own the lobby circuit");
  await stage("L1 open lobby container (opener.open, #1)", "openLobby(uint256)", ["1"], DEPLOYER, "deployer");
  await idempotent("openLobby(uint256)", ["1"], DEPLOYER);
  const c = await site.connect({ rpc: LOCAL, circuit: LOBBY, account: DEPLOYER, log: () => {} });
  ok(c.container === "0x996907b94e58d33C469Fc6ac572C0a212D06b507", `lobby container ${c.container} (= opener.accountOf on mainnet)`);
  const dry = cli(["--circuit", "1", "--dir", SITE_DIR, "--from", DEPLOYER]);
  const est = /DRY RUN: (\d+) transactions, ~(\d+) gas \((\d+) modelled\), ~([\d.]+) OKB/.exec(dry.out);
  ok(!!est && est[3] === "0", `dry run after opening, node-estimated: ${est?.[0]}`);
  const o = { fallback: "index.html", prune: false };
  await cost("L2 publish lobby (deployer = holder, direct)", "deployer", DEPLOYER, async () => {
    const first = await site.plan(c, files, o);
    await site.sendSteps(c, first.steps.slice(0, 3)); // then "interrupted"
    const rest = await site.plan(c, files, o);
    ok(rest.steps.length === first.steps.length - 3, `resume: ${rest.steps.length} of ${first.steps.length} transactions left after an interruption`);
    const r = cli(["--circuit", "1", "--dir", SITE_DIR, "--from", DEPLOYER, "--unlocked", "--send"]);
    ok(r.out.includes("VERIFIED"), `published and verified: ${/VERIFIED.*/.exec(r.out)?.[0]}`);
  });
  const n = await pub.getTransactionCount({ address: DEPLOYER });
  const again = cli(["--circuit", "1", "--dir", SITE_DIR, "--from", DEPLOYER, "--unlocked", "--send"]);
  ok(again.out.includes("unchanged: " + files.length) && (await pub.getTransactionCount({ address: DEPLOYER })) === n, "re-run sends nothing");
  const stranger = cli(["--circuit", "1", "--dir", SITE_DIR, "--from", ANYONE, "--unlocked", "--send", "--fallback", "other.html"]);
  ok(stranger.out.includes("cannot edit this site"), "refused: a stranger publishing");
  const bindDry = cli(["--circuit", "1", "--bind", "--from", DEPLOYER]);
  ok(bindDry.out.includes("bind 1.2.441.tape for 120 months") && bindDry.out.includes("DRY RUN"), `bind dry run: ${/DRY RUN.*/.exec(bindDry.out)?.[0]}`);
  await cost("L3 bind 1.2.441.tape (120 months)", "deployer", DEPLOYER, async () => {
    const r = cli(["--circuit", "1", "--bind", "--from", DEPLOYER, "--unlocked", "--send"]);
    ok(r.out.includes("ok bind 1.2.441.tape"), "name bound");
  });
  ok(cli(["--circuit", "1", "--bind", "--from", DEPLOYER]).out.includes("already live"), "isLive(1.2.441.tape, container) is true");
  const v = cli(["--circuit", "1", "--dir", SITE_DIR, "--verify"]);
  ok(v.out.includes("VERIFIED"), `independent read-back: ${/VERIFIED.*/.exec(v.out)?.[0]}`);
  const mine = lines.reduce((x, l) => x + l.okb, 0n);
  console.log(`
# launch path cost (fork of block ${block}, mainnet gas price ${gasPrice} wei)`);
  for (const l of lines) console.log(`${l.stage.padEnd(46)} ${String(l.txs).padStart(2)} tx ${String(l.gas).padStart(10)} gas  ${formatEther(l.okb)} OKB`);
  console.log(`total ${formatEther(mine)} OKB; deployer holds ${formatEther(okb)} OKB, ${formatUnits(bem, 8)} BEM, ${formatUnits(usdt, 6)} USDT0 -> ${mine > okb ? "SHORT by " + formatEther(mine - okb) : "left " + formatEther(okb - mine)} OKB`);
  writeFileSync(join(WORK, "report.json"), JSON.stringify({ block, gasPrice, files: files.map((f) => [f.path, f.bytes.length, f.sha]), deployer: { okb, bem, usdt }, total: mine, lines, checks }, (_, x) => (typeof x === "bigint" ? x.toString() : x), 2));
  console.log(`
REHEARSAL PASSED (launch path): ${checks.length} checks. Report: ${join(WORK, "report.json")}`);
}

async function publish() {
  console.log("\n# 7 publish the lobby");
  const files = site.loadDir(SITE_DIR);
  await stage("7a lobbyOperator(publisher, 1 day)", "lobbyOperator(uint256,address,uint256)", ["1", PUBLISHER, "86400"], DEPLOYER, "deployer");
  const asPub = await site.connect({ rpc: LOCAL, circuit: LOBBY, account: PUBLISHER, log: () => {} });
  const o = { fallback: "index.html", prune: false };

  await cost("7b publish lobby site", "publisher", PUBLISHER, async () => {
    // Interrupt after 4 transactions, then run the real CLI: it must resume, not start again.
    const first = await site.plan(asPub, files, o);
    await site.sendSteps(asPub, first.steps.slice(0, 4));
    const rest = await site.plan(asPub, files, o);
    ok(rest.steps.length === first.steps.length - 4, `resume: ${rest.steps.length} of ${first.steps.length} transactions left after an interruption`);
    const r = cli(["--circuit", "1", "--dir", SITE_DIR, "--from", PUBLISHER, "--unlocked", "--send"]);
    ok(r.out.includes("VERIFIED"), `CLI published and verified: ${/VERIFIED.*/.exec(r.out)?.[0]}`);
  });
  ok((await site.plan(asPub, files, o)).steps.length === 0, "re-run: nothing to send (all sha256 equal, stored bytes compared)");
  const v = await site.verify(asPub, files, o);
  ok(v.problems.length === 0 && v.bytes === files.reduce((n, f) => n + f.bytes.length, 0), `read back ${files.length} files, ${v.bytes} bytes, identical`);
  const html = files.at(-1)!;
  ok(html.path === "index.html", "index.html is uploaded last");
  const changed = { ...html, bytes: new TextEncoder().encode("<!doctype html><title>x</title>") };
  const upd = await site.plan(asPub, [...files.slice(0, -1), { ...changed, sha: `0x${"11".repeat(32)}` as Hex }], o);
  ok(upd.steps.length === 1 && upd.steps[0]!.label.startsWith("putFile index.html"), "an update re-sends only the changed file");
  const stranger = cli(["--circuit", "1", "--dir", SITE_DIR, "--from", ANYONE, "--unlocked", "--send", "--fallback", "other.html"]);
  ok(stranger.out.includes("cannot edit this site"), "refused: a stranger publishing");
  const pubBind = cli(["--circuit", "1", "--bind", "--from", PUBLISHER]);
  ok(pubBind.out.includes("only the holder can bind"), "refused: the operator binding the name");
  await cost("7c bind 1.2.441.tape (120 months)", "deployer", DEPLOYER, async () => {
    const r = cli(["--circuit", "1", "--bind", "--from", DEPLOYER, "--unlocked", "--send"]);
    ok(r.out.includes("ok bind 1.2.441.tape"), "name bound");
  });

  // A cabinet's site: the engine holds the NFT, so admin names an operator, and admin binds through the engine.
  const tiny = join(WORK, "cabinet-site");
  mkdirSync(tiny, { recursive: true });
  writeFileSync(join(tiny, "index.html"), '<!doctype html><meta charset="utf-8"><title>CARRY</title><a href="https://1-2-441.tapekit.org/">Play CARRY in the COIN-OP lobby</a>\n');
  await stage("8 CARRY siteOperator", "siteOperator(uint256,address,uint256)", ["3", PUBLISHER, String(30 * 86400)], DEPLOYER, "deployer");
  await cost("8 CARRY link page (1 file)", "publisher", PUBLISHER, async () => {
    const r = cli(["--circuit", "3", "--dir", tiny, "--from", PUBLISHER, "--unlocked", "--send"]);
    ok(r.out.includes("VERIFIED"), "operator published a page on the engine-held cabinet");
  });
  await stage("8 CARRY bindCabinet (120 months)", "bindCabinet(uint256,uint256)", ["3", "120"], DEPLOYER, "deployer");
}

function cli(args: string[]) {
  const tsx = join(ROOT, "node_modules", "tsx", "dist", "cli.mjs");
  const env = { ...process.env };
  delete env.DEWEB_PUBLISHER_PK;
  const r = spawnSync(process.execPath, [tsx, join(ROOT, "scripts", "publish-deweb.ts"), ...args, "--rpc", LOCAL], { cwd: ROOT, encoding: "utf8", env, maxBuffer: 1 << 26 });
  const out = `${r.stdout}${r.stderr}`;
  writeFileSync(join(WORK, `cli-${Date.now()}.log`), out);
  return { ok: r.status === 0, out };
}

async function tournament(engine: Address, hub: Address, verifier: Address) {
  const abiOf = (n: string) => (JSON.parse(readFileSync(join(WORK, "out", `${n}.sol`, `${n}.json`), "utf8")) as { abi: Abi }).abi;
  const hubAbi = abiOf("TournamentHub");
  const engineAbi = abiOf("CabinetEngine");
  const verifierAbi = abiOf("ReplayVerifier");
  const call = <T>(functionName: string, args: unknown[], address = hub, abi = hubAbi) =>
    pub.readContract({ address, abi, functionName, args, gas: 200_000_000n } as never) as Promise<T>;

  const plan: Record<string, string> = {
    CABINET: "3", TOKEN: "USDT0", POOL: String(POOL), START_IN: "0", DURATION: "1800", BOND: String(BOND),
    CREATOR_BPS: "1000", PLATFORM_BPS: "500", PRIZE_BPS: "5000,2500,1000", TID: "1",
  };
  refused("zero bond on a funded pool", "approvePool()", [], SPONSOR, { ...plan, BOND: "0" }, "non-zero bond");
  refused("splits above 100%", "approvePool()", [], SPONSOR, { ...plan, PLATFORM_BPS: "5000" }, "splits above 100%");
  refused("pool above the cap", "approvePool()", [], SPONSOR, { ...plan, POOL: "100000001" }, "above the cap");
  refused("OKB pool (not allowed at deployment)", "createTournament()", [], SPONSOR, { ...plan, TOKEN: "OKB", POOL: "1000" }, "token not allowed");
  await stage("9 USDT0.approve(hub, pool)", "approvePool()", [], SPONSOR, "sponsor", plan);
  await idempotent("approvePool()", [], SPONSOR, plan);
  await stage("10 createTournament", "createTournament()", [], SPONSOR, "sponsor", plan);
  refused("creating the same tournament twice", "createTournament()", [], SPONSOR, plan, "already created");

  const box = await call<Address>("containerOf", [1n], engine, engineAbi);
  ok((await usdtOf(box)) === POOL, `the 10 USDT0 pool is in CARRY's coin box ${box}`);
  console.log("\n# 11 play");
  await cost("11 player enter (first, fixes the seed)", "player", ALICE, () => send(ALICE, hub, hubAbi, "enter", [1n]));
  await cost("11 player enter", "player", BOB, () => send(BOB, hub, hubAbi, "enter", [1n]));
  const t = await call<{ end: bigint; maxTicks: number }>("tournament", [1n]);
  const seed = await call<number>("seedOf", [1n, ALICE]);
  ok(t.maxTicks === 270, "maxTicks 270");
  const circuit = fixture("cab-carry.json");
  const a = play(circuit, seed, 270, 400, 11);
  const b = play(circuit, seed, 270, 40, 22);
  const round = { processor: CPU, circuitId: CARRY, nState: circuit.info.nState, seed, maxTicks: 270, nTicks: a.run.nTicks, score: a.run.score };
  const [verdict, chainScore, chainCps] = await call<[number, number, Hex[]]>("verifyFull", [round, a.run.inputsPacked], verifier, verifierAbi);
  ok(verdict === 0 && chainScore === a.run.score && chainCps.join() === a.run.checkpoints.join(), `browser run == chain re-execution (score ${a.run.score}, ${a.run.nTicks} ticks, ${chainCps.length} checkpoints)`);

  const fake: Run = { ...b.run, score: 63 };
  const reveals = new Map<Address, Run & { salt: Hex }>();
  for (const [p, run, who] of [[ALICE, a.run, "player (honest)"], [BOB, fake, "player (fake score 63)"]] as const) {
    const r = { ...run, salt: newSalt() };
    reveals.set(p, r);
    const h = hashRun({ chainId: 196, hub, tid: 1n, player: p }, r);
    ok((await call<Hex>("hashRun", [1n, p, r])) === h, "commit hash computed locally == hub.hashRun");
    await cost(`11 commit (bond ${formatEther(BOND)} OKB incl.)`, who, p, () => send(p, hub, hubAbi, "commit", [1n, h], BOND));
  }
  await warpTo(t.end + 1n);
  for (const p of [ALICE, BOB]) await cost("12 reveal", "player", p, () => send(p, hub, hubAbi, "reveal", [1n, p, reveals.get(p)]));
  const ids = await call<bigint[]>("claimIdsOf", [1n, 0n, 10n]);
  ok((await call<bigint[]>("leaderboard", [1n]))[0] === ids[1], "the fake leads until it is challenged");

  console.log("\n# 13 challenge");
  const last = fake.checkpoints.length - 1;
  await cost(`13 challenge (final chunk, ${b.run.nTicks + 1 - 30 * last} ticks)`, "watchtower", TOWER, () =>
    send(TOWER, hub, hubAbi, "challenge", [ids[1], BigInt(last), stateAtChunk(b, 270, last), fake.inputsPacked, fake.checkpoints]));
  ok((await call<{ status: number }>("getClaim", [ids[1]])).status === 2, "the fake claim is Invalid");
  ok((await call<bigint>("credit", [TOWER])) === BOND, "its bond is credited to the challenger");
  const honest = stateAtChunk(a, 270, 0);
  const rejected = await pub.simulateContract({ account: TOWER, address: hub, abi: hubAbi, functionName: "challenge", args: [ids[0], 0n, honest, a.run.inputsPacked, a.run.checkpoints] } as never).then(() => "", (e: Error) => e.message);
  ok(rejected.includes("ClaimHolds"), "challenging the honest claim reverts with ClaimHolds");

  console.log("\n# 14 finalize");
  const deadline = await call<bigint>("challengeDeadline", [1n]);
  ok(deadline === t.end + 21_600n + 1_800n, "finalize opens 6 h 30 min after the close");
  refused("finalize before the deadline", "finalize(uint256)", ["1"], ANYONE, {}, "too early");
  await warpTo(deadline + 1n);
  const f0 = await okbOf(engine);
  await stage("14 finalize (pays from the coin box)", "finalize(uint256)", ["1"], ANYONE, "anyone");
  const batchFee = await pub.readContract({ address: box, abi: misc, functionName: "BATCH_FEE" });
  ok(f0 - (await okbOf(engine)) === batchFee, `engine float paid one BATCH_FEE (${formatEther(batchFee)} OKB)`);
  ok((await usdtOf(ALICE)) === POOL / 2n, "winner paid 5 USDT0 from the container");
  ok((await usdtOf(BOB)) === 0n, "the fake got nothing");
  ok((await usdtOf(DEPLOYER)) === POOL / 10n && (await usdtOf(PLATFORM)) === POOL / 20n, "creator and platform splits paid");
  ok((await usdtOf(SPONSOR)) === (POOL * 35n) / 100n, "unfilled ranks went back to the sponsor");
  ok((await usdtOf(box)) === 0n, "the coin box is empty");
  await idempotent("finalize(uint256)", ["1"], ANYONE);
  const before = await okbOf(ALICE);
  await cost("15 withdraw bond", "player", ALICE, () => send(ALICE, hub, hubAbi, "withdraw", []));
  ok((await okbOf(ALICE)) > before, "the winner withdrew the bond");
  await cost("15 withdraw won bond", "watchtower", TOWER, () => send(TOWER, hub, hubAbi, "withdraw", []));
  ok((await okbOf(hub)) === 0n, "the hub holds no OKB");
}

async function report(block: bigint, okb: bigint, bem: bigint, usdt: bigint) {
  const price = gasPrice.toString();
  const mine = lines.filter((l) => l.payer === "deployer");
  const need = mine.reduce((n, l) => n + l.okb, 0n);
  // The publisher, sponsor and watchtower would be funded by the same people: include their spend as what is still to fund.
  const others = lines.filter((l) => l.payer === "other" && !l.who.startsWith("player") && l.okb > 0n);
  const opsNeed = others.reduce((n, l) => n + l.okb, 0n);
  console.log(`\n# cost per stage (fork of block ${block}, gas price ${price} wei)`);
  for (const l of lines) console.log(`${l.stage.padEnd(46)} ${l.who.padEnd(24)} ${String(l.txs).padStart(2)} tx ${String(l.gas).padStart(10)} gas  ${formatEther(l.okb)} OKB${l.usdt0 > 0n ? `  ${formatUnits(l.usdt0, 6)} USDT0` : ""}`);
  console.log(`\ndeployer stages need ${formatEther(need)} OKB; it holds ${formatEther(okb)} OKB (${need > okb ? "SHORT by" : "left over"} ${formatEther(need > okb ? need - okb : okb - need)})`);
  console.log(`publisher, sponsor gas and watchtower spent ${formatEther(opsNeed)} OKB`);
  console.log(`BEM needed: 0 (chips are taped out); held ${formatUnits(bem, 8)}`);
  console.log(`USDT0 needed: the pool (${formatUnits(POOL, 6)} in this rehearsal); held ${formatUnits(usdt, 6)}`);
  const j = JSON.stringify({ block, gasPrice: price, deployer: { okb, bem, usdt0: usdt }, deployerNeedOkb: need, opsNeedOkb: opsNeed, lines, checks }, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2);
  writeFileSync(join(WORK, "report.json"), j);
  console.log(`\nREHEARSAL PASSED: ${checks.length} checks. Report: ${join(WORK, "report.json")}`);
}

if (!existsSync(join(SITE_DIR, "index.html"))) {
  console.error(`no built site in ${SITE_DIR}: pass --dir`);
  process.exit(1);
}
main()
  .catch((e) => {
    console.error(`REHEARSAL FAILED: ${(e as Error).message}`);
    process.exitCode = 1;
  })
  .finally(() => {
    if (KEEP && anvil) console.log(`anvil left running, PID ${anvil.pid}`);
    else anvil?.kill();
    if (KEEP) process.exit();
  });

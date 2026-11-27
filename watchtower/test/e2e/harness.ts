/**
 * E2E harness: an anvil fork of X Layer mainnet on port 8548, the real TapeOut contracts, our contracts deployed on the
 * fork, and the two real cabinet chips (mainnet circuits #3 CARRY and #4 BIT RAIN on the COIN-OP processor).
 * Impersonation and test balances only. Nothing can reach mainnet: every write goes to 127.0.0.1:8548.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createPublicClient, encodeAbiParameters, encodeDeployData, encodeFunctionData, http, keccak256, parseAbi, toHex, type Address, type Hex } from "viem";
import { hashRun, newSalt, type RevealArgs, type Run } from "@coin-op/engine/claim";
import { hubAbi } from "../../src/abi";
import { sleep } from "../../src/rpc";

export const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
export const WT = fileURLToPath(new URL("../../", import.meta.url));
export const PORT = 8548;
export const ANVIL = `http://127.0.0.1:${PORT}`;
const UPSTREAM = process.env.E2E_FORK_URL ?? "https://rpc.xlayer.tech";
/** anvil's public, well-known dev key #1. Holds nothing but fork money. */
export const DEV_KEY = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" as Hex;
export const DEV_ADDR = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8" as Address;

export const PROCESSOR = "0xf51fb89babe6280b6a6Dc698e38B34909076DC2E" as Address;
export const CIRCUIT_ID = { carry: 3n, bitrain: 4n } as const;
const DEPLOYER = "0xc3fa98E6e276f840B636fB2D979d2a3F37585938" as Address; // public address; impersonated, no key is used
const FACTORY = "0x1f09DAeFA827f02CBb40967cc91b259763760761" as Address;
const OPENER = "0x536adD8F30f03b69f6fbF29d425A816A0dC50106" as Address;
const TAPESEND = "0xe61A9C7213a6Aa616C246a2B569e555B417b25ee" as Address;
const SITE_REGISTRY = "0xd6EFb7adCc9c83dC4924Ad56f6a8E4e969b9ADB6" as Address;
const DOMAIN_BINDING = "0x68809Fd2fb343aA57D0aeB7f33Defe477c9666f9" as Address;
export const USDT0 = "0x779Ded0c9e1022225f8E0630b35a9b54bE713736" as Address;

const erc20 = parseAbi(["function balanceOf(address) view returns (uint256)", "function approve(address,uint256) returns (bool)"]);
const erc721 = parseAbi(["function safeTransferFrom(address,address,uint256)", "function ownerOf(uint256) view returns (address)", "function circuitInfo(uint256) view returns (uint32,uint32,uint32,uint32)"]);
const engineAbi = parseAbi([
  "constructor(address,address,address,address,address,address)",
  "struct Meta { uint16 tickHz; uint32 maxTicks; uint16 version; address creator; string siteName; }",
  "function setHub(address)",
  "function listCabinet(address,uint256,Meta) payable returns (uint256)",
  "function containerOf(uint256) view returns (address)",
  "function cabinetOf(address,uint256) view returns (uint256)",
]);
const hubDeployAbi = parseAbi(["constructor(address,address,address,address,address[])"]);
export const hubWriteAbi = parseAbi([
  "struct Params { uint256 cabinetId; address token; uint256 pool; uint256 entryFee; uint64 start; uint64 end; uint32 revealWindow; uint96 bond; bool perPlayerSeed; uint16 creatorBps; uint16 platformBps; uint16[] prizeBps; }",
  "struct Reveal { uint16 score; uint32 nTicks; bytes32 salt; bytes inputsPacked; bytes32[] checkpoints; }",
  "function createTournament(Params) payable returns (uint256)",
  "function enter(uint256)",
  "function commit(uint256,bytes32) payable",
  "function reveal(uint256,address,Reveal) returns (uint256)",
  "function seedOf(uint256,address) view returns (uint16)",
  "function hashRun(uint256,address,Reveal) view returns (bytes32)",
  "function claimCount() view returns (uint256)",
]);

export const client = createPublicClient({ transport: http(ANVIL, { retryCount: 0, timeout: 600_000 }) });
export const rpc = (method: string, params: unknown[] = []): Promise<any> => client.request({ method, params } as never);

let anvil: ChildProcess | null = null;
let anvilLog = "";

export async function startAnvil(): Promise<{ forkBlock: number }> {
  const up = createPublicClient({ transport: http(UPSTREAM, { retryCount: 8, retryDelay: 1500 }) });
  const head = Number(await up.getBlockNumber());
  const forkBlock = Number(process.env.E2E_BLOCK ?? head - 10);
  anvil = spawn("anvil", [
    "--fork-url", UPSTREAM, "--fork-block-number", String(forkBlock), "--port", String(PORT), "--chain-id", "196", "--gas-limit", "210000000",
    "--retries", "15", "--fork-retry-backoff", "2000", "--timeout", "90000", "--compute-units-per-second", "150", "--hardfork", process.env.E2E_HARDFORK ?? "prague", "--silent",
  ], { stdio: ["ignore", "pipe", "pipe"] });
  anvil.stdout!.on("data", (d) => (anvilLog += d));
  anvil.stderr!.on("data", (d) => (anvilLog += d));
  for (let i = 0; i < 240; i++) {
    if (anvil.exitCode !== null) throw new Error(`anvil exited: ${anvilLog}`);
    try {
      if ((await client.getChainId()) === 196) return { forkBlock };
    } catch {
      await sleep(500);
    }
  }
  throw new Error(`anvil did not start: ${anvilLog}`);
}

/** Stops only the process this harness started. */
export async function stopAnvil(): Promise<void> {
  if (!anvil) return;
  const gone = new Promise((r) => anvil!.once("exit", r));
  anvil.kill();
  await Promise.race([gone, sleep(5000)]);
  anvil = null;
}

const impersonated = new Set<string>();

/** A transaction from any address (anvil impersonation), mined, and required to succeed. */
export async function tx(from: Address, to: Address | null, data: Hex, value = 0n): Promise<{ gasUsed: bigint; contractAddress: Address | null }> {
  if (!impersonated.has(from)) {
    await rpc("anvil_impersonateAccount", [from]);
    const have = BigInt(await rpc("eth_getBalance", [from, "latest"]));
    if (have < 10n ** 18n) await rpc("anvil_setBalance", [from, toHex(10n ** 19n)]);
    impersonated.add(from);
  }
  const hash = (await rpc("eth_sendTransaction", [{ from, ...(to ? { to } : {}), data, value: toHex(value), gas: toHex(60_000_000) }])) as Hex;
  for (let i = 0; ; i++) {
    const r = await rpc("eth_getTransactionReceipt", [hash]);
    if (r) {
      if (r.status !== "0x1") throw new Error(`fork tx reverted: ${from} -> ${to} ${data.slice(0, 10)}`);
      return { gasUsed: BigInt(r.gasUsed), contractAddress: r.contractAddress };
    }
    if (i > 600) throw new Error("fork tx not mined");
    await sleep(100);
  }
}

const bytecode = (name: string): Hex => JSON.parse(readFileSync(join(WT, `.cache/forge-out/${name}.sol/${name}.json`), "utf8")).bytecode.object;

export type World = { hub: Address; engine: Address; verifier: Address; cab: Record<"carry" | "bitrain", bigint>; box: Record<"carry" | "bitrain", Address>; platform: Address };
export const who = (name: string) => `0x${keccak256(toHex(`coin-op e2e ${name}`)).slice(-40)}` as Address;

export async function deploy(): Promise<World> {
  const b = spawnSync("forge", ["build", "--root", join(ROOT, "contracts"), "--out", join(WT, ".cache/forge-out"), "--cache-path", join(WT, ".cache/forge-cache"), "--skip", "test", "--skip", "script"], { encoding: "utf8" });
  if (b.status !== 0) throw new Error(`forge build: ${b.stderr}`);
  const admin = who("admin");
  const platform = who("platform");
  const verifier = (await tx(admin, null, bytecode("ReplayVerifier"))).contractAddress!;
  const engine = (await tx(admin, null, encodeDeployData({ abi: engineAbi, bytecode: bytecode("CabinetEngine"), args: [admin, FACTORY, OPENER, TAPESEND, SITE_REGISTRY, DOMAIN_BINDING] }))).contractAddress!;
  const hub = (await tx(admin, null, encodeDeployData({ abi: hubDeployAbi, bytecode: bytecode("TournamentHub"), args: [engine, verifier, admin, platform, [USDT0, "0x0000000000000000000000000000000000000000"]] }))).contractAddress!;
  await tx(admin, engine, encodeFunctionData({ abi: engineAbi, functionName: "setHub", args: [hub] }));
  const cab = {} as World["cab"];
  const box = {} as World["box"];
  for (const chip of ["carry", "bitrain"] as const) {
    const id = CIRCUIT_ID[chip];
    const owner = await client.readContract({ address: PROCESSOR, abi: erc721, functionName: "ownerOf", args: [id] });
    if (owner.toLowerCase() !== engine.toLowerCase()) await tx(owner, PROCESSOR, encodeFunctionData({ abi: erc721, functionName: "safeTransferFrom", args: [owner, engine, id] }));
    await tx(admin, engine, encodeFunctionData({ abi: engineAbi, functionName: "listCabinet", args: [PROCESSOR, id, { tickHz: 6, maxTicks: 270, version: 1, creator: DEPLOYER, siteName: "fork-test" }] }), 80_000_000_000_000_000n);
    cab[chip] = await client.readContract({ address: engine, abi: engineAbi, functionName: "cabinetOf", args: [PROCESSOR, id] });
    box[chip] = await client.readContract({ address: engine, abi: engineAbi, functionName: "containerOf", args: [cab[chip]] });
  }
  return { hub, engine, verifier, cab, box, platform };
}

export const usdt = (a: Address) => client.readContract({ address: USDT0, abi: erc20, functionName: "balanceOf", args: [a] });

/** Fork-only USDT0: find the balance slot by probing (like forge's `deal`). */
let slotOf: ((a: Address) => Hex) | null = null;
export async function dealUsdt(to: Address, amount: bigint): Promise<void> {
  if (!slotOf) {
    const oz = 0x52c63247e1f47db19d5ce0460030c497f067ca4cebf71ba98eeadabe20bace00n; // OpenZeppelin ERC20Upgradeable (ERC-7201)
    for (const s of [oz, ...Array.from({ length: 120 }, (_, i) => BigInt(i))]) {
      const f = (a: Address) => keccak256(encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [a, s]));
      const probe = who("probe");
      const before = await rpc("eth_getStorageAt", [USDT0, f(probe), "latest"]);
      await rpc("anvil_setStorageAt", [USDT0, f(probe), toHex(12345n, { size: 32 })]);
      const hit = (await usdt(probe)) === 12345n;
      await rpc("anvil_setStorageAt", [USDT0, f(probe), before]);
      if (hit) {
        slotOf = f;
        break;
      }
    }
    if (!slotOf) throw new Error("USDT0 balance slot not found");
  }
  await rpc("anvil_setStorageAt", [USDT0, slotOf(to), toHex(amount, { size: 32 })]);
}

export const chainTime = async () => Number((await client.getBlock({ blockTag: "latest" })).timestamp);
export async function warpTo(ts: number): Promise<void> {
  await rpc("evm_setNextBlockTimestamp", [ts]);
  await rpc("evm_mine");
}

export const BOND = 1_000_000_000_000_000n;

export async function createTournament(w: World, chip: "carry" | "bitrain", pool: bigint, sponsor: Address): Promise<bigint> {
  await dealUsdt(sponsor, pool);
  await tx(sponsor, USDT0, encodeFunctionData({ abi: erc20, functionName: "approve", args: [w.hub, pool] }));
  const now = await chainTime();
  await tx(sponsor, w.hub, encodeFunctionData({
    abi: hubWriteAbi, functionName: "createTournament",
    args: [{ cabinetId: w.cab[chip], token: USDT0, pool, entryFee: 0n, start: BigInt(now), end: BigInt(now + 3600), revealWindow: 21600, bond: BOND, perPlayerSeed: false, creatorBps: 1000, platformBps: 500, prizeBps: [5000, 2500, 1000] }],
  }));
  return client.readContract({ address: w.hub, abi: hubAbi, functionName: "tournamentCount" });
}

export const enter = (w: World, tid: bigint, p: Address) => tx(p, w.hub, encodeFunctionData({ abi: hubWriteAbi, functionName: "enter", args: [tid] }));
export const seedOf = (w: World, tid: bigint, p: Address) => client.readContract({ address: w.hub, abi: hubWriteAbi, functionName: "seedOf", args: [tid, p] });

export async function commit(w: World, tid: bigint, player: Address, run: Run): Promise<RevealArgs> {
  const r = { ...run, salt: newSalt() };
  const hash = hashRun({ chainId: 196, hub: w.hub, tid, player }, r);
  await tx(player, w.hub, encodeFunctionData({ abi: hubWriteAbi, functionName: "commit", args: [tid, hash] }), BOND);
  return r;
}
export async function reveal(w: World, tid: bigint, player: Address, r: RevealArgs): Promise<bigint> {
  await tx(player, w.hub, encodeFunctionData({ abi: hubWriteAbi, functionName: "reveal", args: [tid, player, r] }));
  return client.readContract({ address: w.hub, abi: hubWriteAbi, functionName: "claimCount" });
}

// ------------------------------------------------------------------ RPC proxies (failure injection)

export type Proxy = { url: string; mode: "ok" | "500" | "429" | "hang" | "no-logs" | "bad-logs" | "lying-runchunk"; log: { method: string; gas?: string; at: number }[]; close(): void };

export async function proxy(): Promise<Proxy> {
  const p: Proxy = { url: "", mode: "ok", log: [], close: () => {} };
  const server: Server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", async () => {
      const j = JSON.parse(body);
      p.log.push({ method: j.method, gas: j.params?.[0]?.gas, at: Date.now() });
      const mode = p.mode;
      if (mode === "hang") return;
      if (mode === "500" || mode === "429") {
        res.writeHead(Number(mode));
        return res.end("unavailable");
      }
      try {
        const up = await fetch(ANVIL, { method: "POST", headers: { "content-type": "application/json" }, body });
        let text = await up.text();
        if (j.method === "eth_getLogs" && mode === "no-logs") text = JSON.stringify({ jsonrpc: "2.0", id: j.id, result: [] });
        if (j.method === "eth_getLogs" && mode === "bad-logs") {
          // flip the last nibble of every log's data (the last checkpoint of a Claimed event)
          const r = JSON.parse(text);
          for (const l of r.result ?? []) if (l.data?.length > 2) l.data = l.data.slice(0, -1) + (l.data.endsWith("0") ? "1" : "0");
          text = JSON.stringify(r);
        }
        if (j.method === "eth_call" && mode === "lying-runchunk") {
          const r = JSON.parse(text);
          // flip one bit of the returned state of every runChunk (a long answer to a call with a big gas limit)
          if (typeof r.result === "string" && r.result.length > 500 && j.params[0].gas) {
            const at = r.result.length - 200;
            r.result = r.result.slice(0, at) + (r.result[at] === "1" ? "0" : "1") + r.result.slice(at + 1);
            text = JSON.stringify(r);
          }
        }
        res.end(text);
      } catch {
        res.writeHead(502);
        res.end();
      }
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  p.url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  p.close = () => {
    server.closeAllConnections();
    server.close();
  };
  return p;
}

// ------------------------------------------------------------------ the CLI as a separate process

export type Cli = { pid: number; out: () => string; exit: Promise<number | null>; kill: () => Promise<void> };

/** One node process (no shell), so killing it by PID kills the watchtower itself. */
export function cli(args: string[], env: Record<string, string> = {}): Cli {
  let out = "";
  const base: Record<string, string> = {};
  for (const k of ["PATH", "Path", "SystemRoot", "TEMP", "TMP", "USERPROFILE", "APPDATA", "LOCALAPPDATA"]) if (process.env[k]) base[k] = process.env[k]!;
  const c = spawn(process.execPath, ["--import", "tsx", "src/cli.ts", ...args], { cwd: WT, env: { ...base, TSX_TSCONFIG_PATH: join(WT, "tsconfig.json"), ...env }, stdio: ["ignore", "pipe", "pipe"] });
  c.stdout.on("data", (d) => (out += d));
  c.stderr.on("data", (d) => (out += d));
  const exit = new Promise<number | null>((r) => c.once("exit", (code) => r(code)));
  return {
    pid: c.pid!, out: () => out, exit,
    kill: async () => {
      if (c.exitCode === null) c.kill("SIGKILL");
      await exit;
    },
  };
}

export async function until(what: string, f: () => boolean | Promise<boolean>, ms = 180_000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await f()) return;
    await sleep(200);
  }
  throw new Error(`timed out waiting for ${what}`);
}

export const tmp = () => mkdtempSync(join(tmpdir(), "wt-e2e-"));

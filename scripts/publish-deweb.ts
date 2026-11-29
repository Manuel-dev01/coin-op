/**
 * Publish a built site to a TapeOut container through DeWEB's SiteRegistry (X Layer). Runbook: docs/DEPLOY.md.
 *
 *   pnpm exec tsx scripts/publish-deweb.ts --circuit 1 --dir web/dist            # dry run: prints every tx and the total
 *   pnpm exec tsx scripts/publish-deweb.ts --circuit 1 --dir web/dist --send     # broadcast, key from DEWEB_PUBLISHER_PK
 *   pnpm exec tsx scripts/publish-deweb.ts --circuit 1 --dir web/dist --verify   # read back and compare, sends nothing
 *   pnpm exec tsx scripts/publish-deweb.ts --circuit 1 --bind                    # plan (or with --send: make) the name binding
 *
 * Options: --rpc URL (default XLAYER_RPC, then the public RPC) · --from ADDR (dry run) · --months N (bind, default 120) ·
 *   --max-fee WEI (bind, default 0) · --prune (remove files that are not in the build; default: only list them) ·
 *   --fallback PATH (default index.html) · --unlocked (local fork only: node-held accounts, with --from)
 *
 * The chain is the only state, so an interrupted run is resumed by running the same command again: complete files whose
 * sha256 matches are skipped, half-uploaded files continue at the next chunk. Assets go first and HTML last, so visitors
 * never get an index.html that points at missing files.
 */
import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { pathToFileURL } from "node:url";
import {
  type Account,
  type Address,
  type Hex,
  type PublicClient,
  type WalletClient,
  bytesToHex,
  createPublicClient,
  createWalletClient,
  defineChain,
  encodeFunctionData,
  formatEther,
  http,
  isAddressEqual,
  parseAbi,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";

export const PROCESSOR: Address = "0xf51fb89babe6280b6a6Dc698e38B34909076DC2E";
export const PROCESSOR_NUMBER = 441; // factory.cpuAt index, 0-based
export const AREA = 2; // X Layer (TapeKit kernel/src/config.js)
const FACTORY: Address = "0x1f09DAeFA827f02CBb40967cc91b259763760761";
const OPENER: Address = "0x536adD8F30f03b69f6fbF29d425A816A0dC50106";
export const REGISTRY: Address = "0xd6EFb7adCc9c83dC4924Ad56f6a8E4e969b9ADB6";
export const BINDING: Address = "0x68809Fd2fb343aA57D0aeB7f33Defe477c9666f9";
const IMPL_SLOT = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";
// The implementations the TapeKit gateway accepts. If a proxy is upgraded the gateway refuses the site ("store-changed").
const REGISTRY_IMPL: Address = "0xa85c4143d1D4A77f54b8e4ecC9E6D1418Afea45f";
const BINDING_IMPL: Address = "0x5eBF29b80789e548907C707530C3C7607C4347Df";
export const CHUNK = 24_000;
const MAX_CHUNKS = 350;
const READ_SEGMENT = 96 * 1024;
const PUBLIC_RPC = "https://rpc.xlayer.tech";

export const registryAbi = parseAbi([
  "function putFile(address container, string path, string contentType, bytes32 sha256Hash, bytes data)",
  "function appendChunk(address container, string path, uint256 expectIndex, bytes data)",
  "function removeFile(address container, string path)",
  "function setFallback(address container, string path)",
  "function setOperator(address container, address op, uint256 ttl)",
  "function fileInfo(address container, string path) view returns (uint32 size, string contentType, bytes32 sha256Hash, uint40 updatedAt, uint256 chunkCount)",
  "function readRange(address container, string path, uint256 offset, uint256 len) view returns (bytes)",
  "function pathCount(address container) view returns (uint256)",
  "function pathsRange(address container, uint256 from, uint256 n) view returns (string[])",
  "function fallbackPath(address container) view returns (string)",
  "function isOpenedContainer(address container) view returns (bool)",
  "function canEdit(address container, address who) view returns (bool)",
  "function operatorOf(address container) view returns (address)",
  "function operatorUntil(address container) view returns (uint256)",
]);
const bindingAbi = parseAbi([
  "function bind(string name, address container, uint256 months) payable",
  "function isLive(string name, address container) view returns (bool)",
  "function containerPaidUntil(address container) view returns (uint40)",
  "function monthlyFee() view returns (uint256)",
]);
const miscAbi = parseAbi([
  "function accountOf(address circuits, uint256 tokenId) view returns (address)",
  "function ownerOf(uint256 id) view returns (address)",
  "function cpuAt(uint256 i) view returns (address)",
]);

/** Only types we publish. `contentType` may hold letters, digits and . + / ; = - and space (TapeKit SPEC §5.6). */
const MIME: Record<string, string> = {
  html: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  json: "application/json; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  ico: "image/x-icon",
  woff2: "font/woff2",
  woff: "font/woff",
  txt: "text/plain; charset=utf-8",
  wasm: "application/wasm",
  mp3: "audio/mpeg",
  ogg: "audio/ogg",
  webmanifest: "application/manifest+json",
};

export type LocalFile = { path: string; bytes: Uint8Array; sha: Hex; contentType: string };
type Info = { size: number; contentType: string; sha: Hex; chunks: number };
export type Step = { label: string; data: Hex; to: Address; value: bigint; bytes: number; path?: string; estimateAs?: Hex };

const sha256 = (b: Uint8Array): Hex => `0x${createHash("sha256").update(b).digest("hex")}`;
export const siteName = (circuit: bigint) => `${circuit}.${AREA}.${PROCESSOR_NUMBER}.tape`;
export const gatewayUrl = (circuit: bigint) => `https://${circuit}-${AREA}-${PROCESSOR_NUMBER}.tapekit.org/`;

/** Gateway path rules (TapeKit SPEC §6) plus the paths it reserves. */
export function assertPath(p: string) {
  const bad =
    p === "" || p.startsWith("/") || p.endsWith("/") || p.includes("//") || /[\0-\x1f\x7f?#%\\]/.test(p) ||
    p.split("/").some((s) => s === "." || s === "..") || p !== p.normalize("NFC");
  if (bad) throw new Error(`path not servable by the gateway: ${p}`);
  if (p === "sw.js" || p.startsWith(".tape/")) throw new Error(`reserved by the gateway, would never be read: ${p}`);
}

/** The gateway's landing order (TapeKit kernel/src/path.js). */
export function resolvePath(requested: string, paths: Set<string>, fallback: string): string | null {
  let p = decodeURIComponent(requested.split(/[?#]/)[0]!).replace(/\/+/g, "/");
  if (p === "" || p.endsWith("/")) p += "index.html";
  p = p.replace(/^\/+/, "");
  if (paths.has(p)) return p;
  if (/\.[^/]+$/.test(p.split("/").pop()!)) return null;
  if (paths.has(`${p}/index.html`)) return `${p}/index.html`;
  return fallback && paths.has(fallback) ? fallback : null;
}

export function loadDir(dir: string): LocalFile[] {
  const out: LocalFile[] = [];
  const walk = (d: string) => {
    for (const n of readdirSync(d).sort()) {
      const f = join(d, n);
      const entry = lstatSync(f);
      if (entry.isSymbolicLink()) throw new Error(`linked file or directory is not publishable: ${f}`);
      if (entry.isDirectory()) {
        walk(f);
        continue;
      }
      const path = relative(dir, f).split(sep).join("/");
      assertPath(path);
      const ext = path.split(".").pop()!.toLowerCase();
      const contentType = MIME[ext];
      if (!contentType) throw new Error(`no MIME type for ${path}: add it to MIME or leave the file out`);
      const bytes = new Uint8Array(readFileSync(f));
      if (bytes.length === 0) throw new Error(`empty file: ${path}`);
      if (bytes.length > CHUNK * MAX_CHUNKS) throw new Error(`${path} is larger than 8.4 MB`);
      out.push({ path, bytes, sha: sha256(bytes), contentType });
    }
  };
  walk(dir);
  if (!out.some((f) => f.path === "index.html")) throw new Error(`${dir} has no index.html`);
  const html = (p: string) => (p === "index.html" ? 2 : p.endsWith(".html") ? 1 : 0);
  return out.sort((a, b) => html(a.path) - html(b.path) || a.path.localeCompare(b.path));
}

/** Local references of the HTML files that the build does not contain, and references to other hosts. */
export function checkReferences(files: LocalFile[]) {
  const paths = new Set(files.map((f) => f.path));
  const missing: string[] = [];
  const external: string[] = [];
  for (const f of files.filter((x) => x.path.endsWith(".html"))) {
    const text = new TextDecoder().decode(f.bytes);
    for (const m of text.matchAll(/\b(?:src|href)\s*=\s*"([^"]+)"/gi)) {
      const u = new URL(m[1]!, `https://site.invalid/${f.path}`);
      if (/^(data|blob|mailto):/.test(m[1]!) || m[1]!.startsWith("#")) continue;
      if (u.host !== "site.invalid") external.push(m[1]!);
      else if (!resolvePath(u.pathname, paths, "")) missing.push(`${f.path} -> ${m[1]}`);
    }
  }
  return { missing, external };
}

// ------------------------------------------------------------------ chain

export type Ctx = {
  pub: PublicClient;
  wallet?: WalletClient;
  account: Account | Address | undefined;
  circuit: bigint;
  container: Address;
  log: (s: string) => void;
};
const addressOf = (a: Account | Address) => (typeof a === "string" ? a : a.address);

export async function connect(o: {
  rpc: string;
  circuit: bigint;
  account?: Account | Address;
  log?: (s: string) => void;
}): Promise<Ctx> {
  const chain = defineChain({
    id: 196,
    name: "X Layer",
    nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 },
    rpcUrls: { default: { http: [o.rpc] } },
  });
  const transport = http(o.rpc, { timeout: 60_000, retryCount: 6, retryDelay: 1000 });
  const pub = createPublicClient({ chain, transport, pollingInterval: 500 }) as PublicClient;
  if ((await pub.getChainId()) !== 196) throw new Error("not X Layer (196)");
  const cpu = await pub.readContract({ address: FACTORY, abi: miscAbi, functionName: "cpuAt", args: [BigInt(PROCESSOR_NUMBER)] });
  if (!isAddressEqual(cpu, PROCESSOR)) throw new Error("cpuAt(441) is not our processor");
  for (const [proxy, impl] of [[REGISTRY, REGISTRY_IMPL], [BINDING, BINDING_IMPL]] as const) {
    const v = await pub.getStorageAt({ address: proxy, slot: IMPL_SLOT });
    if (!v || !isAddressEqual(`0x${v.slice(-40)}`, impl)) {
      throw new Error(`${proxy} was upgraded (implementation ${v}): the gateway may refuse the site; re-check before publishing`);
    }
  }
  const container = await pub.readContract({ address: OPENER, abi: miscAbi, functionName: "accountOf", args: [PROCESSOR, o.circuit] });
  const wallet = o.account ? createWalletClient({ account: o.account, chain, transport }) : undefined;
  return { pub, wallet, account: o.account, circuit: o.circuit, container, log: o.log ?? console.log };
}

const read = <T>(c: Ctx, functionName: string, args: readonly unknown[], blockNumber?: bigint) =>
  c.pub.readContract({ address: REGISTRY, abi: registryAbi, functionName, args, blockNumber } as never) as Promise<T>;

export async function fileInfo(c: Ctx, path: string, block?: bigint): Promise<Info> {
  const [size, contentType, sha, , chunks] = await read<[number, string, Hex, number, bigint]>(c, "fileInfo", [c.container, path], block);
  return { size, contentType, sha, chunks: Number(chunks) };
}

export async function listPaths(c: Ctx, block?: bigint): Promise<string[]> {
  const n = Number(await read<bigint>(c, "pathCount", [c.container], block));
  const out: string[] = [];
  for (let i = 0; i < n; i += 100) {
    out.push(...(await read<string[]>(c, "pathsRange", [c.container, BigInt(i), BigInt(Math.min(100, n - i))], block)));
  }
  return out;
}

export async function readFile(c: Ctx, path: string, size: number, block?: bigint): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  for (let off = 0; off < size; off += READ_SEGMENT) {
    const hex = await read<Hex>(c, "readRange", [c.container, path, BigInt(off), BigInt(Math.min(READ_SEGMENT, size - off))], block);
    parts.push(Buffer.from(hex.slice(2), "hex"));
  }
  return new Uint8Array(Buffer.concat(parts));
}

const slice = (f: LocalFile, i: number) => bytesToHex(f.bytes.subarray(i * CHUNK, (i + 1) * CHUNK));
const chunksOf = (f: LocalFile) => Math.ceil(f.bytes.length / CHUNK);
const sizeUpTo = (f: LocalFile, n: number) => Math.min(n * CHUNK, f.bytes.length);

export async function plan(c: Ctx, files: LocalFile[], o: { fallback: string; prune: boolean }) {
  const steps: Step[] = [];
  const skipped: string[] = [];
  const opened = await read<boolean>(c, "isOpenedContainer", [c.container]);
  const existing = opened ? await listPaths(c) : [];
  for (const f of files) {
    const info = existing.includes(f.path) ? await fileInfo(c, f.path) : null;
    const same = info !== null && info.sha === f.sha && info.contentType === f.contentType;
    let start = 0;
    if (same && info.chunks > 0 && info.size === sizeUpTo(f, info.chunks)) {
      // The declared hash is the uploader's word: compare the stored bytes before skipping or resuming.
      const stored = await readFile(c, f.path, info.size);
      if (Buffer.compare(Buffer.from(stored), Buffer.from(f.bytes.subarray(0, info.size))) === 0) start = info.chunks;
    }
    if (start === chunksOf(f)) {
      skipped.push(f.path);
      continue;
    }
    for (let i = start; i < chunksOf(f); i++) {
      const data = slice(f, i);
      const put = (path: string) =>
        encodeFunctionData({ abi: registryAbi, functionName: "putFile", args: [c.container, path, f.contentType, f.sha, data] });
      steps.push({
        label: i === 0 ? `putFile ${f.path} (chunk 1/${chunksOf(f)})` : `appendChunk ${f.path} (chunk ${i + 1}/${chunksOf(f)})`,
        to: REGISTRY,
        value: 0n,
        bytes: (data.length - 2) / 2,
        path: f.path,
        data:
          i === 0
            ? put(f.path)
            : encodeFunctionData({ abi: registryAbi, functionName: "appendChunk", args: [c.container, f.path, BigInt(i), data] }),
        // appendChunk cannot be estimated before the earlier chunks exist; a putFile of the same bytes costs slightly more.
        estimateAs: i === 0 ? undefined : put(`${f.path}~estimate`),
      });
    }
  }
  const current = opened ? await read<string>(c, "fallbackPath", [c.container]) : "";
  if (o.fallback && current !== o.fallback) {
    steps.push({
      label: `setFallback ${o.fallback}`, to: REGISTRY, value: 0n, bytes: 0,
      data: encodeFunctionData({ abi: registryAbi, functionName: "setFallback", args: [c.container, o.fallback] }),
    });
  }
  const local = new Set(files.map((f) => f.path));
  const stale = existing.filter((p) => !local.has(p));
  if (o.prune) {
    for (const p of stale) {
      steps.push({
        label: `removeFile ${p}`, to: REGISTRY, value: 0n, bytes: 0,
        data: encodeFunctionData({ abi: registryAbi, functionName: "removeFile", args: [c.container, p] }),
      });
    }
  }
  return { steps, skipped, stale, opened };
}

/** Fork-measured model (docs/DEPLOY.md), used only where the node cannot estimate (e.g. container not opened yet). */
const modelGas = (bytes: number) => BigInt(Math.ceil(120_000 + bytes * 225));

export async function estimate(c: Ctx, steps: Step[], from: Address, canEdit: boolean) {
  let total = 0n;
  let modelled = 0;
  for (const s of steps) {
    let g: bigint | null = null;
    if (canEdit) {
      g = await c.pub.estimateGas({ account: from, to: s.to, data: s.estimateAs ?? s.data, value: s.value }).catch(() => null);
    }
    if (g === null) modelled++;
    g ??= modelGas(s.bytes);
    total += g;
    c.log(`  ${s.label}  ${s.bytes} B  ~${g} gas`);
  }
  const gasPrice = await c.pub.getGasPrice();
  const baseFee = (await c.pub.getBlock()).baseFeePerGas ?? gasPrice;
  const value = steps.reduce((a, s) => a + s.value, 0n);
  return { gas: total, modelled, gasPrice, cost: total * gasPrice + value, atBaseFee: total * baseFee + value };
}

/** Plain polling, tolerant of RPC errors (viem's block watcher hung on the anvil fork). */
export async function waitReceipt(pub: PublicClient, hash: Hex) {
  let last: unknown;
  for (let i = 0; i < 360; i++) {
    try {
      return await pub.getTransactionReceipt({ hash });
    } catch (e) {
      last = e; // not mined yet, or the RPC failed: the transaction may still land
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`no receipt for ${hash} yet; check it before sending anything else (${(last as Error).message.split("\n")[0]})`);
}

export async function sendSteps(c: Ctx, steps: Step[]) {
  if (!c.wallet || !c.account) throw new Error("no signer");
  const sent: { label: string; hash: Hex; gasUsed: bigint; cost: bigint }[] = [];
  for (const s of steps) {
    const est = await c.pub.estimateGas({ account: addressOf(c.account), to: s.to, data: s.data, value: s.value });
    const hash = await c.wallet.sendTransaction({
      account: c.account, chain: c.wallet.chain, to: s.to, data: s.data, value: s.value, gas: (est * 115n) / 100n,
    });
    const r = await waitReceipt(c.pub, hash);
    if (r.status !== "success") throw new Error(`${s.label} failed: ${hash}`);
    sent.push({ label: s.label, hash, gasUsed: r.gasUsed, cost: r.gasUsed * r.effectiveGasPrice + s.value });
    c.log(`  ok ${s.label}  gas ${r.gasUsed}  ${hash}`);
  }
  return sent;
}

/** Read every file back at one block: same path set, bytes, sha256, type; then check the gateway would serve them. */
export async function verify(c: Ctx, files: LocalFile[], o: { fallback: string }) {
  const block = await c.pub.getBlockNumber();
  const problems: string[] = [];
  const onChain = await listPaths(c, block);
  let bytes = 0;
  for (const f of files) {
    const i = await fileInfo(c, f.path, block);
    if (i.chunks === 0) {
      problems.push(`${f.path}: missing`);
      continue;
    }
    const got = await readFile(c, f.path, i.size, block);
    bytes += got.length;
    if (got.length !== f.bytes.length) problems.push(`${f.path}: ${got.length} bytes, expected ${f.bytes.length}`);
    if (sha256(got) !== f.sha) problems.push(`${f.path}: sha256 of the bytes read back differs`);
    if (i.sha !== f.sha) problems.push(`${f.path}: declared sha256 differs`);
    if (i.contentType !== f.contentType) problems.push(`${f.path}: contentType ${i.contentType}`);
  }
  const fb = await read<string>(c, "fallbackPath", [c.container], block);
  if (fb !== o.fallback) problems.push(`fallback is "${fb}", expected "${o.fallback}"`);
  const set = new Set(onChain);
  for (const p of ["/", "/index.html"]) if (resolvePath(p, set, fb) !== "index.html") problems.push(`${p} does not resolve`);
  if (resolvePath("/play", set, fb) !== o.fallback) problems.push("SPA fallback does not resolve");
  const refs = checkReferences(files);
  problems.push(...refs.missing.map((m) => `broken reference ${m}`));
  const local = new Set(files.map((f) => f.path));
  return { block, problems, bytes, external: refs.external, stale: onChain.filter((p) => !local.has(p)) };
}

export async function planBind(c: Ctx, o: { months: bigint; maxFee: bigint; holder: Address }): Promise<Step[]> {
  const name = siteName(c.circuit);
  if (await c.pub.readContract({ address: BINDING, abi: bindingAbi, functionName: "isLive", args: [name, c.container] })) {
    c.log(`${name} is already live`);
    return [];
  }
  const owner = await c.pub.readContract({ address: PROCESSOR, abi: miscAbi, functionName: "ownerOf", args: [c.circuit] });
  if (!isAddressEqual(owner, o.holder)) {
    throw new Error(`only the holder can bind. Holder is ${owner}. For an engine-held cabinet use CoinOp.s.sol bindCabinet().`);
  }
  const fee = await c.pub.readContract({ address: BINDING, abi: bindingAbi, functionName: "monthlyFee" });
  const value = fee * o.months;
  if (value > o.maxFee) throw new Error(`bind costs ${formatEther(value)} OKB, above --max-fee`);
  const data = encodeFunctionData({ abi: bindingAbi, functionName: "bind", args: [name, c.container, o.months] });
  return [{ label: `bind ${name} for ${o.months} months`, to: BINDING, value, bytes: 0, data }];
}

// ------------------------------------------------------------------ CLI

function args(argv: string[]) {
  const m = new Map<string, string | true>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (!a.startsWith("--")) throw new Error(`unexpected argument ${a}`);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith("--")) m.set(a.slice(2), argv[++i]!);
    else m.set(a.slice(2), true);
  }
  const str = (k: string) => (typeof m.get(k) === "string" ? (m.get(k) as string) : undefined);
  return { has: (k: string) => m.has(k), str };
}

async function main() {
  const a = args(process.argv.slice(2));
  const rpc = a.str("rpc") ?? process.env.XLAYER_RPC ?? PUBLIC_RPC;
  const local = /^http:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(rpc);
  if (!a.str("circuit")) throw new Error("--circuit is required (1 = lobby, 3 = CARRY, 4 = BIT RAIN)");
  const circuit = BigInt(a.str("circuit")!);
  const send = a.has("send");
  const fallback = a.str("fallback") ?? "index.html";
  if (a.has("unlocked") && !local) throw new Error("--unlocked is for a local fork only");

  let account: Account | Address | undefined;
  if (send && !a.has("unlocked")) {
    const pk = process.env.DEWEB_PUBLISHER_PK;
    if (!pk) throw new Error("--send needs DEWEB_PUBLISHER_PK in the environment");
    account = privateKeyToAccount((pk.startsWith("0x") ? pk : `0x${pk}`) as Hex);
  } else if (a.str("from")) account = a.str("from") as Address;

  const c = await connect({ rpc, circuit, account });
  const holder = await c.pub.readContract({ address: PROCESSOR, abi: miscAbi, functionName: "ownerOf", args: [circuit] });
  const from = account ? addressOf(account) : holder;
  const canEdit = await read<boolean>(c, "canEdit", [c.container, from]).catch(() => false);
  console.log(`site      ${siteName(circuit)}  ${gatewayUrl(circuit)}`);
  console.log(`container ${c.container}  NFT holder ${holder}`);
  console.log(`sender    ${from}  canEdit ${canEdit}  mode ${send ? "SEND" : "dry run"}  rpc ${local ? "local fork" : "public"}`);

  let steps: Step[];
  if (a.has("bind")) {
    steps = await planBind(c, { months: BigInt(a.str("months") ?? "120"), maxFee: BigInt(a.str("max-fee") ?? "0"), holder: from });
  } else {
    const dir = a.str("dir");
    if (!dir) throw new Error("--dir is required");
    const files = loadDir(dir);
    const refs = checkReferences(files);
    if (refs.missing.length) throw new Error(`broken references: ${refs.missing.join(", ")}`);
    if (refs.external.length) console.log(`WARNING off-chain references (no "100% on-chain" badge): ${refs.external.join(", ")}`);
    if (a.has("verify")) return report(await verify(c, files, { fallback }), files);
    const p = await plan(c, files, { fallback, prune: a.has("prune") });
    if (!p.opened) console.log("NOTE: this container is not opened yet (0.08 OKB): publishing would revert. Gas below is a model.");
    console.log(`files ${files.length}, ${files.reduce((n, f) => n + f.bytes.length, 0)} bytes; unchanged: ${p.skipped.length}`);
    if (p.stale.length) console.log(`on chain but not in the build (${a.has("prune") ? "will be removed" : "kept"}): ${p.stale.join(", ")}`);
    steps = p.steps;
    if (send && steps.length && !canEdit) throw new Error("the sender cannot edit this site (not the holder, or no live operator)");
    if (!send) {
      const e = await estimate(c, steps, from, canEdit);
      console.log(`DRY RUN: ${steps.length} transactions, ~${e.gas} gas (${e.modelled} modelled), ~${formatEther(e.cost)} OKB at eth_gasPrice (${formatEther(e.atBaseFee)} at the base fee). Nothing sent.`);
      return;
    }
    await confirmFunds(c, steps, from);
    await sendSteps(c, steps);
    return report(await verify(c, files, { fallback }), files);
  }
  const e = await estimate(c, steps, from, true);
  if (!send) return console.log(`DRY RUN: ${steps.length} transactions, ~${formatEther(e.cost)} OKB. Nothing sent.`);
  await sendSteps(c, steps);
}

async function confirmFunds(c: Ctx, steps: Step[], from: Address) {
  const need = steps.reduce((g, s) => g + modelGas(s.bytes), 0n) * (await c.pub.getGasPrice()) * 2n;
  const have = await c.pub.getBalance({ address: from });
  if (have < need) throw new Error(`sender holds ${formatEther(have)} OKB; wants ${formatEther(need)} (2x the modelled gas)`);
}

function report(v: Awaited<ReturnType<typeof verify>>, files: LocalFile[]) {
  for (const p of v.problems) console.log(`PROBLEM ${p}`);
  if (v.problems.length) throw new Error(`verification failed: ${v.problems.length} problem(s)`);
  console.log(`VERIFIED at block ${v.block}: ${files.length} files, ${v.bytes} bytes, every byte and sha256 matches`);
  if (v.stale.length) console.log(`also on chain (older build): ${v.stale.join(", ")}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(`ERROR ${(e as Error).message}`);
    process.exit(1);
  });
}

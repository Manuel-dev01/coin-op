/**
 * Does X Layer cap the gas of one transaction (EIP-7825: 2^24 = 16,777,216)? A challenge needs up to about 38.5M.
 * Looks for a user transaction above the cap: random blocks, headers first, then the block's transactions if its
 * gasUsed is above the cap. Read-only.   npx tsx --tsconfig tsconfig.json scripts/scan-tx-gas.ts [headers] [rps]
 */
import type { Hex } from "viem";
import { RpcPool } from "../src/rpc";

const N = Number(process.argv[2] ?? 300);
const pool = new RpcPool({ urls: ["https://rpc.xlayer.tech"], chainId: 196, rps: Number(process.argv[3] ?? 3) });
const CAP = 2 ** 24;
const head = Number(await pool.request<Hex>("eth_blockNumber", []));
let biggest = { gas: 0, gasUsed: 0, hash: "", block: 0 };
let busy = 0;
for (let i = 0; i < N; i++) {
  const n = head - 5 - Math.floor(Math.random() * 1_500_000); // about the last 17 days
  const h = await pool.request<{ gasUsed: Hex; gasLimit: Hex }>("eth_getBlockByNumber", [`0x${n.toString(16)}`, false]);
  if (Number(h.gasUsed) < CAP) continue;
  busy++;
  const b = await pool.request<{ transactions: { gas: Hex; hash: string; type: Hex }[] }>("eth_getBlockByNumber", [`0x${n.toString(16)}`, true]);
  for (const t of b.transactions) if (t.type !== "0x7e" && Number(t.gas) > biggest.gas) biggest = { gas: Number(t.gas), gasUsed: 0, hash: t.hash, block: n };
  if (biggest.gas > CAP) break;
}
if (biggest.hash) biggest.gasUsed = Number((await pool.request<{ gasUsed: Hex }>("eth_getTransactionReceipt", [biggest.hash])).gasUsed);
console.log(JSON.stringify({ head, headers: N, blocksAboveCap: busy, biggest, cap: CAP, aboveCap: biggest.gas > CAP }));

/**
 * Season metrics, read only from X Layer mainnet (view calls; no logs, no off-chain sources). Every number COIN-OP
 * quotes in the README, the submission or the video comes from this script, with the block it was read at.
 *
 *   pnpm exec tsx scripts/metrics.ts                 # markdown to stdout
 *   pnpm exec tsx scripts/metrics.ts --json out.json # also write the raw snapshot
 *
 * Counted: circuits on the COIN-OP processor, listed cabinets, tournaments (pool, wallets entered, runs committed,
 * scores revealed, paid out, payout legs), TapeSend challenges posted to ChallengeRelay, and the hosted wallets' state.
 * Not counted (no on-chain record): free-play sessions, page views.
 */
import { writeFileSync } from "node:fs";
import { keccak256, toHex } from "viem";
import { CHAIN, DEPLOYMENT, PROCESSOR, TAPESEND_RELAY } from "../src/config/deployments";
import { ChainReader } from "../src/engine/chain";
import { Rpc } from "../src/engine/rpc";
import { LEG_KIND, type Leg } from "../src/engine/tournament";

const fmt = (v: bigint, dec: number) => {
  const s = v.toString().padStart(dec + 1, "0");
  const frac = s.slice(-dec).replace(/0+$/, "");
  return frac ? `${s.slice(0, -dec)}.${frac}` : s.slice(0, -dec);
};
const word = (r: string) => BigInt(r.slice(0, 66));

const rpc = new Rpc(CHAIN.rpcs);
const hub = DEPLOYMENT.hub!;
const engine = DEPLOYMENT.engine!;
const reader = new ChainReader(rpc, { chainId: CHAIN.id, hub, engine });
const call = (to: string, sig: string) => rpc.request<string>("eth_call", [{ to, data: sig }, "latest"]).then(word);

const sel = (s: string) => keccak256(toHex(s)).slice(0, 10);

const block = await rpc.request<{ number: string; timestamp: string }>("eth_getBlockByNumber", ["latest", false]);
const [nextId, cabinetCount, challenges] = await Promise.all([
  call(PROCESSOR, sel("nextId()")),
  call(engine, sel("cabinetCount()")),
  TAPESEND_RELAY ? call(TAPESEND_RELAY, sel("count()")) : Promise.resolve(0n),
]);
const list = await reader.list(50);
const views = await Promise.all(list.items.map((s) => reader.view(s.t.tid, null)));

const paidSum = (legs: readonly Leg[], kind: number) =>
  legs.filter((l) => l.paid && l.kind === kind).reduce((s, l) => s + l.amount, 0n);

const tournaments = views.map((v) => ({
  tid: v.t.tid.toString(),
  cabinetId: v.t.cabinetId.toString(),
  circuitId: v.cabinet.circuitId.toString(),
  token: v.token.symbol,
  pool: fmt(v.t.pool, v.token.decimals),
  paidOut: fmt(v.t.paidOut, v.token.decimals),
  // paidOut includes refunds, so split it: prizes went to winners, refunds back to the sponsor.
  paidToWinners: fmt(paidSum(v.legs, LEG_KIND.Prize), v.token.decimals),
  refundedToSponsor: fmt(paidSum(v.legs, LEG_KIND.Refund), v.token.decimals),
  bondOkb: fmt(v.t.bond, 18),
  end: new Date(Number(v.t.end) * 1000).toISOString(),
  finalized: v.t.finalized,
  walletsEntered: v.entrants,
  runsCommitted: v.commits,
  scoresRevealed: v.claims,
  legs: v.legs.length,
  legsPaid: v.legs.filter((l) => l.paid).length,
  sponsor: v.t.sponsor,
}));

const snap = {
  chainId: CHAIN.id,
  block: Number(BigInt(block.number)),
  time: new Date(Number(BigInt(block.timestamp)) * 1000).toISOString(),
  processor: PROCESSOR,
  circuitsTapedOut: Number(nextId), // the processor numbers circuits 1..nextId (ownerOf(0) and ownerOf(nextId + 1) revert)
  cabinetsListed: Number(cabinetCount),
  tournaments,
  tapesendChallengesPosted: Number(challenges),
};

const out = [
  `# COIN-OP metrics (X Layer mainnet, block ${snap.block}, ${snap.time})`,
  "",
  `- Circuits taped out on the COIN-OP processor (\`${PROCESSOR}\`): **${snap.circuitsTapedOut}**`,
  `- Cabinets listed in CabinetEngine: **${snap.cabinetsListed}**`,
  `- Tournaments: **${tournaments.length}**`,
  `- TapeSend ghost challenges posted to ChallengeRelay: **${snap.tapesendChallengesPosted}**`,
  "",
  "| Tournament | Cabinet (circuit) | Pool | Paid to winners | Refunded to sponsor | Wallets entered | Runs committed | Scores revealed | Legs paid | Ends (UTC) | Finalized |",
  "|---|---|---|---|---|---|---|---|---|---|---|",
  ...tournaments.map(
    (t) =>
      `| #${t.tid} | #${t.cabinetId} (#${t.circuitId}) | ${t.pool} ${t.token} | ${t.paidToWinners} ${t.token} | ${t.refundedToSponsor} ${t.token} | ${t.walletsEntered} | ${t.runsCommitted} | ${t.scoresRevealed} | ${t.legsPaid}/${t.legs} | ${t.end.slice(0, 16).replace("T", " ")} | ${t.finalized ? "yes" : "no"} |`,
  ),
  "",
  "Wallets entered are counted per tournament (one wallet in two tournaments counts twice). Free play is not on chain and is not counted.",
];
console.log(out.join("\n"));

const i = process.argv.indexOf("--json");
if (i > 0 && process.argv[i + 1]) writeFileSync(process.argv[i + 1]!, JSON.stringify(snap, null, 2) + "\n");

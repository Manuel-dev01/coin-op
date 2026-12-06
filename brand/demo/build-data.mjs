// Collects every number and text the demo video shows from real sources, into data.js (window.DEMO).
//   capture/forktest.log  forge test ... CoinOpFlow -vv          (the full-loop fork test)
//   capture/metrics.json  web/scripts/metrics.ts --json            (mainnet snapshot)
//   capture/rebuild.txt   compiler/scripts/rebuild-onchain.ts      (Verilog -> on-chain bytes)
//   circuits/bitrain/bitrain.v                                     (the code on screen)
//   capture/<shot>/index.json                                      (screen captures of the live site)
//   node build-data.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (p) => fs.readFileSync(path.join(here, p), "utf8");
const must = (re, s, what) => { const m = s.match(re); if (!m) throw new Error("missing " + what); return m; };

const log = read("capture/forktest.log");
if (!/\[PASS\] test_fork_fullLoop_fakeChallenged_winnerPaidFromContainer/.test(log)) throw new Error("fork test did not pass");
const fork = {
  alice: +must(/alice score (\d+)/, log, "alice")[1],
  bob: +must(/bob score (\d+)/, log, "bob")[1],
  carol: +must(/carol fake score (\d+)/, log, "carol")[1],
  challengeGas: +must(/challenge gas \(final chunk, ticks\): (\d+) (\d+)/, log, "challenge gas")[1],
  challengeTicks: +must(/challenge gas \(final chunk, ticks\): (\d+) (\d+)/, log, "challenge ticks")[2],
  // amounts asserted by the test (contracts/test/fork/CoinOpFlow.t.sol): pool 100, 1st 50, 2nd 25, creator 10,
  // platform 5, unfilled 3rd back to the sponsor 10, coin box 0
  pool: 100, first: 50, second: 25, creator: 10, platform: 5, refund: 10, bond: "0.001",
};

const m = JSON.parse(read("capture/metrics.json"));
const metrics = {
  block: m.block, time: m.time, circuits: m.circuitsTapedOut, cabinets: m.cabinetsListed, tournaments: m.tournaments.length,
  inBoxes: m.tournaments.reduce((s, t) => s + Number(t.pool) - Number(t.paidOut), 0).toFixed(2),
  paidOut: m.tournaments.reduce((s, t) => s + Number(t.paidOut), 0).toFixed(2),
  entered: m.tournaments.reduce((s, t) => s + t.walletsEntered, 0), challenges: m.tapesendChallengesPosted,
};

const rb = read("capture/rebuild.txt");
const rebuild = [...rb.matchAll(/^(\S+) -> circuit #(\d+): built (\d+) B (0x[0-9a-f]+) · chain (\d+) B (0x[0-9a-f]+) · (MATCH|DIFFERENT)\r?$/gm)].map((x) => ({ file: x[1], id: +x[2], bytes: +x[3], built: x[4], chain: x[6], ok: x[7] === "MATCH" }));
if (rebuild.length !== 2 || rebuild.some((r) => !r.ok)) throw new Error("rebuild output missing or not matching");
const rbBlock = +must(/X Layer block (\d+)/, rb, "rebuild block")[1];

const v = fs.readFileSync(path.join(here, "../../circuits/bitrain/bitrain.v"), "utf8").split("\n");
const start = v.findIndex((l) => l.startsWith("module bitrain"));
const verilog = v.slice(start, start + 34);

const captures = {};
for (const s of fs.readdirSync(path.join(here, "capture"))) {
  const f = path.join(here, "capture", s, "index.json");
  if (fs.existsSync(f)) captures[s] = JSON.parse(fs.readFileSync(f, "utf8"));
}

const DEMO = { fork, metrics, rebuild, rebuildBlock: rbBlock, verilog, captures };
fs.writeFileSync(path.join(here, "data.js"), "window.DEMO = " + JSON.stringify(DEMO) + ";\n");
console.log("data.js", { fork, metrics, rebuild: rebuild.map((r) => [r.file, r.bytes, r.ok]), captures: Object.keys(captures) });

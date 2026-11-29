/**
 * Breaks the watchtower on purpose, one line at a time, and runs the unit tests on each broken copy. A mutant that
 * the tests do not notice is a failure of this script. `pnpm test:mutants` (add a number to run only that one).
 */
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const WT = fileURLToPath(new URL("../", import.meta.url));
type Mutant = [name: string, file: string, from: string, to: string];
const M: Mutant[] = [
  ["judge: checkpoints not compared", "judge.ts", "if (keccak256(packed) !== c.checkpoints[j]!.toLowerCase())", "if (false)"],
  ["judge: EarlyOver ignored", "judge.ts", "if (overTick && overTick < c.nTicks)", "if (false)"],
  ["judge: EarlyOver off by one", "judge.ts", "overTick < c.nTicks)", "overTick <= c.nTicks)"],
  ["judge: NotOver ignored", "judge.ts", "if (c.nTicks < r.maxTicks && !out.over)", "if (false)"],
  ["judge: NotOver also at maxTicks", "judge.ts", "if (c.nTicks < r.maxTicks && !out.over)", "if (!out.over)"],
  ["judge: WrongScore ignored", "judge.ts", "if (out.score !== c.score)", "if (false)"],
  ["judge: only too-high scores refuted", "judge.ts", "if (out.score !== c.score)", "if (out.score < c.score)"],
  ["judge: wrong start state for the challenge", "judge.ts", "stateAtChunkStart: states[j]!", "stateAtChunkStart: states[j + 1] ?? states[j]!"],
  ["judge: seed ignored", "judge.ts", "encodeInputs(0, true, r.seed)", "encodeInputs(0, true, 0)"],
  ["judge: buttons shifted by one tick", "judge.ts", "encodeInputs(log[t - 1]!, false)", "encodeInputs(log[t] ?? 0, false)"],
  ["judge: chunks of 31 ticks", "judge.ts", "Math.min(CHUNK_TICKS, nTicks + 1 - from)", "Math.min(CHUNK_TICKS + 1, nTicks + 1 - from)"],
  ["judge: padding nibble accepted", "judge.ts", "if (c.nTicks & 1 && bytes[len - 1]! >> 4)", "if (false)"],
  ["judge: nTicks not bounded", "judge.ts", "c.nTicks < 1 || c.nTicks > r.maxTicks", "c.nTicks < 1"],
  ["judge: self-check always fine", "judge.ts", 'if (equal === (judged === "Holds")) return null;', "return null;"],
  ["chain: checkpoints not compared", "chain.ts", "if (keccak256(state) !== c.checkpoints[j]!.toLowerCase())", "if (false)"],
  ["chain: EarlyOver ignored", "chain.ts", "if (r.overTick && r.overTick < c.nTicks)", "if (false)"],
  ["chain: NotOver ignored", "chain.ts", "if (c.nTicks < d.round.maxTicks && !out.over)", "if (false)"],
  ["chain: score not compared", "chain.ts", "if (out.score !== d.claim.score)", "if (false)"],
  ["chain: commitment not checked", "chain.ts", "if (commitmentOf(a.inputsPacked, a.checkpoints) !== claim.commitment)", "if (false)"],
  ["chain: event of another contract accepted", "chain.ts", "if (l.address.toLowerCase() !== this.hub.toLowerCase()) continue;", ""],
  ["chain: short id list accepted", "chain.ts", "if (BigInt(ids.length) < total)", "if (false)"],
  ["chain: circuitInfo not compared", "chain.ts", "if (i.nState !== nSt || i.gateCount !== gates || nSt !== nState)", "if (false)"],
  ["chain: more gas than the RPC cap", "chain.ts", "CALL_GAS = 50_000_000n", "CALL_GAS = 100_000_000n"],
  ["verify: disagreement counts as agreement", "verify.ts", "const status = !agree", "const status = false"],
  ["verify: self-check ignored", "verify.ts", "if (diff) throw", "if (false) throw"],
  ["tower: stored receipts trusted for any claim", "tower.ts", "r.commitment === c.commitment && r.tid", "r.tid"],
  ["tower: finalize with unverified claims", "tower.ts", "if (bad.length) {", "if (false) {"],
  ["tower: finalize one second early", "tower.ts", "if (timestamp <= x.deadline) return;", "if (timestamp < x.deadline) return;"],
  ["tower: challenges after the window", "tower.ts", "if (timestamp > x.deadline || x.t.finalized) {\n      this.log.alert", "if (false) {\n      this.log.alert"],
  ["tower: simulated verdict not compared", "tower.ts", "if (verdict !== expected)", "if (false)"],
  ["tower: an error marks the claim done", "tower.ts", 'this.save(w, { status: w.receipt.status === "fraud" ? "fraud" : "error", note: msg });', 'w.done = true;'],
  ["tower: lowest score first", "tower.ts", "b.claim.score - a.claim.score", "a.claim.score - b.claim.score"],
  ["tower: no deadline alert", "tower.ts", "else if (left <= near)", "else if (false)"],
  ["tower: no recheck before the deadline", "tower.ts", "this.works.delete(id);", ""],
  ["tower: settle although the payout would fail", "tower.ts", "if (!payable.length) return;", ""],
  ["tower: allowlist ignored", "tower.ts", "return !this.o.cabinets?.length || this.o.cabinets.includes(t.cabinetId);", "return true;"],
  ["tower: keeper always on", "tower.ts", "if (this.o.keeper !== false) for", "for"],
  ["rpc: chain id not checked", "rpc.ts", "if (id !== this.o.chainId)", "if (false)"],
  ["rpc: no failover", "rpc.ts", "e instanceof RpcRequestError && e.deterministic", "true"],
  ["rpc: reverts fail over", "rpc.ts", "return e.code === 3 || /execution reverted|revert/.test(m);", "return false;"],
  ["rpc: no rate limit", "rpc.ts", "if (at > now) await sleep(at - now);", ""],
  ["log: keys not redacted", "log.ts", 'for (const x of secrets) s = s.split(x).join("***");', ""],
  ["server: page not escaped", "server.ts", 'String(s ?? "").replace(/[&<>"\']/g, (c) => `&#${c.charCodeAt(0)};`)', 'String(s ?? "")'],
  ["server: accepts POST", "server.ts", 'if (req.method !== "GET" && req.method !== "HEAD")', "if (false)"],
  ["store: live lock ignored", "store.ts", "if (fresh && pid && pid !== process.pid && alive(pid))", "if (false)"],
];

const base = join(WT, ".cache", "mutants");
const vitest = join(WT, "node_modules", "vitest", "vitest.mjs");

function runIn(dir: string): { failed: boolean; tests: string } {
  // A timeout is not a catch: it is reported as inconclusive and counts as a survivor.
  const r = spawnSync(process.execPath, [vitest, "run", "--root", dir, "--bail", "1", "--reporter", "json"], { encoding: "utf8", timeout: 900_000, cwd: dir });
  if (r.status === null) return { failed: false, tests: `INCONCLUSIVE: no result (${r.signal ?? r.error?.message})` };
  try {
    const j = JSON.parse(r.stdout.slice(r.stdout.indexOf('{"numTotalTestSuites"')));
    const first = j.testResults.flatMap((f: { assertionResults: { status: string; fullName: string }[] }) => f.assertionResults).find((t: { status: string }) => t.status === "failed");
    return { failed: !j.success, tests: first ? first.fullName : `${j.numPassedTests}/${j.numTotalTests} passed` };
  } catch {
    return { failed: r.status !== 0, tests: `exit ${r.status}: ${(r.stderr || r.stdout).slice(0, 200)}` };
  }
}

function copy(dir: string): void {
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  mkdirSync(dir, { recursive: true });
  cpSync(join(WT, "src"), join(dir, "src"), { recursive: true });
  cpSync(join(WT, "test", "unit"), join(dir, "test", "unit"), { recursive: true });
  cpSync(join(WT, "test", "helpers"), join(dir, "test", "helpers"), { recursive: true });
  writeFileSync(
    join(dir, "vitest.config.ts"),
    `import { defineConfig } from "vitest/config";\nimport { alias } from ${JSON.stringify(join(WT, "vitest.shared.ts").replaceAll("\\", "/"))};\nexport default defineConfig({ resolve: { alias }, test: { include: ["test/unit/**/*.test.ts"], testTimeout: 60000 } });\n`,
  );
}

const only = process.argv[2] ? Number(process.argv[2]) : null;
copy(join(base, "clean"));
const clean = runIn(join(base, "clean"));
console.log(`unmodified copy: ${clean.failed ? "FAILS" : "passes"} (${clean.tests})`);
if (clean.failed) process.exit(1);
let survived = 0;
let n = 0;
for (const [i, [name, file, from, to]] of M.entries()) {
  if (only !== null && only !== i) continue;
  const dir = join(base, `m${i}`); // one directory each: Windows may still hold files of the last run
  copy(dir);
  const f = join(dir, "src", file);
  const src = readFileSync(f, "utf8");
  if (src.split(from).length !== 2) {
    console.log(`#${i} ${name}: PATTERN matches ${src.split(from).length - 1} times, fix this script`);
    survived++;
    continue;
  }
  writeFileSync(f, src.replace(from, () => to));
  const r = runIn(dir);
  n++;
  if (!r.failed) survived++;
  console.log(`#${i} ${r.failed ? "caught  " : "SURVIVED"} ${name}${r.failed ? ` <- ${r.tests}` : ""}`);
}
console.log(`${n - survived}/${n} mutants caught`);
process.exit(survived ? 1 : 0);

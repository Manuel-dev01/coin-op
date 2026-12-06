# COIN-OP watchtower

Status: **live on X Layer mainnet since 2026-12-06**, guarding the Season 0 tournaments from Railway (see
[Hosting](#hosting)). Its public status page is https://watchtower-production-4c9ee657.up.railway.app/. Before going
live it was tested on mocks and on an anvil fork of X Layer with the real chips. Code: `watchtower/`.

Tournament claims settle optimistically: a fabricated claim that nobody challenges before `challengeDeadline` is paid.
The watchtower is that challenger. It also verifies honest claims, writes receipts, and acts as keeper (finalize, settle).

## 1. What it does
One pass, repeated every `--interval` seconds:
1. **Discovery, by view calls only.** X Layer RPCs cap `eth_getLogs` at 100 blocks, so it reads `tournamentCount`,
   `tournament`, `claimCountOf`, `claimIdsOf` (pages of 200), `getClaim` and `roundOf`. Each claim's replay and
   checkpoints come from its `Claimed` event, fetched at exactly `Claim.blockNumber` and filtered by hub address and
   claim id. The event must match the stored claim (tid, player, score, nTicks) and hash to `Claim.commitment`.
   Otherwise the claim is not verified. A lagging node returns an empty list rather than an error, so each endpoint is
   asked in turn.
2. **Simulator check.** The netlist comes from the processor. It is rebuilt with `sim/` and must match `circuitInfo`
   (pins, latches, gates) and the round's `nState`. REF circuits are refused. `src/judge.ts` re-implements
   `judgeChunk` for every chunk, in the contract's order: BadCheckpoint, then EarlyOver, then NotOver / WrongScore on
   the last chunk. Ticks after OVER are executed as on chain. A second opinion comes from the web engine's
   `buildRun` (`web/src/engine/claim.ts`, the code that builds players' claims). If the two disagree, the claim is
   not verified.
3. **Chain check.** `ReplayVerifier.runChunk` through `eth_call`, never asking for more than 50M gas (a chunk is split
   in halves if a node's cap is hit).
   - Honest-looking claims run every chunk from the zero state, using only states the chain returns.
   - Claims the simulator calls bad re-run only the bad chunk, from the start state the claim itself commits to.
     That is exactly what the challenge does.
   - If the simulator and the chain disagree, the claim gets status `disagree` and a critical alert. It is not
     verified and not challenged. For a claim the simulator calls fraud, each endpoint is tried, and one that
     agrees is enough: a wrong challenge can only revert.
4. **Challenge** (sim and chain agree on fraud), highest score first.
   - It builds `stateAtChunkStart` and simulates `challenge` with `eth_call`. The simulated verdict must equal the
     expected one. Only then does it send, and only with `--send`.
   - Each signed attempt is written to `inflight.json` before broadcast. A restart follows the same nonce, raising
     the fee by 30% if it is not mined, instead of opening a second one.
   - A claim someone else already voided is recorded as `voided`, by "not this watchtower".
   - Errors are retried every pass until the deadline. Critical alerts fire 10 minutes before the deadline
     (`--near`) and when it has passed.
5. **Keeper** (`--send`): `finalize` after `challengeDeadline` (chain time). It refuses while any Pending claim of the
   tournament is not verified in this process, re-reading every claim first.
   - `finalize`/`settle` swallow a failed payout (try/catch), so their simulation proves nothing. Before `settle`,
     it simulates `settleLeg` for each unpaid leg: all payable means `settle`, some means `settleLeg` one by one,
     none means an alert and no transaction.
   - Its gas limit is `estimate × 2 + 1M`. A tight estimate could make the inner payout run out of gas and be
     deferred (see §7).
6. **Receipts:** one JSON per claim in `<data>/196-<hub>/receipts/claim-<id>.json`. Each holds the claim, circuit
   (netlist hash, gates), seed, sim and chain verdicts, chunk count, eth_calls, times, the challenge tx and gas.
   Gas per chunk comes from `eth_estimateGas(runChunk)`, which includes the 21k base and calldata. Gas estimates
   are filled in when nothing more urgent is pending.
   - A stored receipt is reused only for exactly the same claim (commitment, tid, score, nTicks, player, block).
   - In the last 15 minutes of each window, every verified claim is re-read once (reorg or wrong node).

Alerts go to stderr, to `<data>/…/alerts.jsonl` and, if `ALERT_WEBHOOK` is set, to that URL as a JSON POST.

## 2. Commands
From `watchtower/` (Node 24, `pnpm install` at the repo root):
```
pnpm coinop verify <claimId> --hub 0x… [--rpc url1,url2] [--json]
pnpm coinop run --hub 0x… --rpc url1,url2 --data /var/lib/coinop --port 8788 --tids <ours> [--withdraw-min 0.002]
pnpm coinop run --send …              # also challenge, finalize, settle (needs WATCHTOWER_PK in the environment)
pnpm coinop challenge <claimId> [--send] [--from-chain]
```
- **`verify`** needs no key and sends nothing. Exit code 0 = verified, 1 = fraud, 2 = could not verify.
- **`run`** without `--send` is a dry run. It proves fraud, simulates the challenge and alerts, but sends nothing.
  `--once` runs one pass.
- **Status:** `--port` serves a read-only page (EN/中文) at `/`, plus `/status.json` and `/receipts/<id>.json`. It
  binds 127.0.0.1 unless `--host` says otherwise.
- **`challenge --from-chain`** is for a person who has decided, after a `disagree`, that the chain's re-run counts.
- **Environment:** `COINOP_HUB`, `COINOP_RPCS`, `COINOP_CHAIN_ID` (196), `COINOP_DATA`, `WATCHTOWER_PK`,
  `ALERT_WEBHOOK`. No `.env` file is ever read. The key is never printed: every log, error, receipt and alert
  passes a redactor.

## 3. Tests
| Command | What | Result (2026-11-27) |
|---|---|---|
| `pnpm test` | unit: judge on both real chips (fixture rounds, 60 random games, each forgery at three seeds, chunk edges, malformed shapes), MOCK TAP contract checkpoints, RPC failover, Claimed-event and circuit checks, the tower on a MOCK hub (all verdicts, dry run, disagreement, missing data, restarts, deadlines, keeper, allowlist, broken judges), the status server, key redaction, the lock | **102/102 pass** (47 s, 2026-11-29) |
| `pnpm test:e2e` | anvil fork of X Layer on port 8548, our three contracts deployed there, CARRY (#3) and BIT RAIN (#4) listed from the real processor, two USDT0 tournaments (revealWindow 21600, maxTicks 270, bond 0.001), each with 2 honest claims and one fake per verdict. The CLI runs as a separate process through two failure-injecting proxies | see §3.1 |
| `pnpm test:mutants` | 45 deliberate one-line breaks of the watchtower; the unit tests must catch each | see §3.2 |

### 3.1 E2E
**27/27 pass** (testing pass of 2026-11-28, run with `--bail=0`, exit 0).
- **Covered:** dry run (honest verified, every fake proven, nonce unchanged); `coinop verify` exit codes;
  every eth_call ≤ 50M gas; and one bad endpoint (500, 429, empty logs, corrupted logs) with failover.
- **All endpoints bad:** for 500/429, loud, then it recovers without a restart; empty or corrupted logs leave the
  claim NOT verified. A lying runChunk endpoint gives `disagree`, and fraud is still proven via the honest one.
- **Keys and gas:** a missing or bad key is refused and never echoed. A wallet without gas raises a critical alert.
- **Kill and restart:** with blocks stopped and the challenge in the mempool, the restart fee-bumps the same nonce;
  exactly 4 transactions for 4 fakes. A fake voided by someone else is recorded and not re-sent, and a restart after
  the first void voids the rest with no duplicates. A second process on the same data dir refuses to start.
- **Keeper:** no finalize before the deadline; finalize refused while a claim is unverifiable. On finalize the honest
  players get 50/25 USDT0 from the container and the fakes nothing. An empty engine float defers the payout and
  sends no transaction until the float is funded, then settles. A fake past its deadline gives the near-deadline
  alert and then a refusal to finalize.
- **Broken-judge negative control:** a judge that accepts everything does not get the fake marked verified.

Two injector bugs in the test harness (not the watchtower) were fixed on the way:
- "bad-logs" never corrupted anything, because short rounds have event data under its 900-hex-character match.
  It now flips the last nibble of each log's data.
- "lying-runchunk" corrupted an ABI length field, not a state byte (`test/helpers/rpc-lie.ts`).

After the fixes I did not re-run e2e to completion myself: my last full run on 2026-11-27 stopped at the
bad-logs injector bug (13 passed). The 27/27 is from the testing pass.

### 3.2 Broken verifier
**45/45 mutants caught** (`pnpm test:mutants`, 2026-11-29, exit 0). The unmodified copy passes 102/102 first.
- **Judge:** every verdict check removed or off by one, wrong start state, seed ignored, buttons shifted, 31-tick
  chunks, padding accepted, nTicks unbounded, self-check disabled.
- **Chain:** each check removed, commitment and contract filter skipped, short id list accepted, circuitInfo
  ignored, more than 50M gas.
- **Verify, tower and RPC:** disagreement treated as agreement, stale receipts trusted, finalize with unverified
  claims or one second early, the simulated verdict ignored, lowest score first, no deadline alert, no recheck,
  settle without a payable leg, allowlist ignored, no chain-id check, failover or rate limit broken.
- **Rest:** redaction, HTML escaping, read-only server and the lock.

Changes from the 42/46 of the testing pass:
- Its #12 and #26 are caught by the tests it added.
- The old #22 ("REF circuits accepted") was an equivalent mutant: `buildCircuit` without a resolver already refuses
  REF. The redundant check was removed from `chain.ts` and the mutant dropped; `chain.test.ts` still proves a REF
  circuit is refused.
- The old #35 (no-payable-legs early return) is now caught: the empty-float test asserts that no "still unpaid
  after settling" error is raised when nothing could be tried.
- A test timeout now counts as a survivor, not as a catch.

The e2e test "a deliberately broken watchtower" is the fork-level negative control.

## 4. Measured cost per claim
**Mainnet, read-only.** `scripts/measure-mainnet.ts`, block 77,037,656, public RPC. The compiled ReplayVerifier is
supplied as an `eth_call` state override (this measurement predates the mainnet deployment). Rounds are the fixture's recorded bot rounds.

| Chip | Round | Chunks | Gas per full chunk (`eth_estimateGas`) | Last chunk | Whole round | eth_call time (sum) | States = simulator |
|---|---|---|---|---|---|---|---|
| CARRY #3 (277 cells) | 270 ticks, score 17 | 10 | 20.94M – 20.98M | 0.76M (1 tick) | 189.4M | 6.3 s | 10/10 |
| BIT RAIN #4 (519 cells) | 244 ticks, score 33 | 9 | 38.25M – 38.38M | 6.43M | 313.2M | 5.2 s | 9/9 |

- **Per claim:** a full verification is 9–10 runChunk calls plus about 5 reads. At the default 6 requests/s per
  endpoint, that is about 2–3 s of rate limit and 5–7 s on the public RPC. A challenge is one transaction of at most
  one chunk: ≤ 21.0M gas (CARRY), ≤ 38.4M gas (BIT RAIN).
- **OKB, at the 0.02 gwei base fee:**
  - a CARRY challenge is ≈ 0.00042 OKB and a BIT RAIN challenge ≈ 0.00077 OKB;
  - `finalize` is ≈ 0.9M gas ≈ 0.00002 OKB, plus BATCH_FEE 0.0033 OKB, which the engine float pays, not the
    watchtower.
- The e2e run did not keep fork gas numbers (its `.cache/e2e-report.json` is empty); the figures above are the measured ones.

## 5. Running it in production
- **Host:** any always-on Linux VM (1 vCPU, 512 MB is enough; the simulator needs milliseconds per claim), with Node
  24, run under systemd with `Restart=always`. The data directory goes on persistent disk. One process per data
  directory: a lock refuses a second one, and a lock not refreshed for 2 minutes is stale.
- **RPCs:** at least two, comma-separated. From this machine only `https://rpc.xlayer.tech` answered;
  `xlayerrpc.okx.com` and five public alternatives timed out or returned nothing (2026-11-24). A second provider is
  still needed. With one RPC it warns at start and has no failover.
- **Wallet:** a dedicated watchtower wallet. Its key lives only in the service's environment (`WATCHTOWER_PK`).
  - Hold **0.05 OKB**: about 65 BIT RAIN challenges at today's base fee, with headroom for fee bumps. A node
    rejects a transaction unless gas limit × max fee is covered up front (≈ 0.0015 OKB for one BIT RAIN challenge
    at 2× base).
  - It alerts below `--min-balance` (default 0.01 OKB).
  - Bonds won from challenges are credited in the hub. The watchtower withdraws them itself once they reach
    `--withdraw-min` (default 0.002 OKB; 0 turns it off), after a challenge and on every balance check, so bonded fakes
    pay for their own challenges. Before this (audit 2026-12-05) about 13 fakes emptied a 0.012 OKB wallet.
- **Allowlist: use `--tids`.** Anyone can create a tournament on any listed cabinet (pool > 0, any bond), including
  ours, so `--cabinets` filters nothing useful. Send mode without `--tids` logs a warning. Also pause
  `createTournament` on the hub once our tournaments exist (it does not affect running tournaments).
- **First mainnet transaction of each kind** (first challenge, first finalize, first settle) needs the team's
  approval. Run in dry-run mode first, and check that `coinop verify` agrees on real claims.
- **Monitoring:** `ALERT_WEBHOOK` (e.g. a Telegram or Slack relay), `/status.json`, and `alerts.jsonl`.

## 6. Failure modes and what it does
| Failure | Behaviour |
|---|---|
| An RPC errors, rate-limits (429), hangs, returns garbage or misses the event | that endpoint rests (exponential back-off); the next is used; warning after 3 failures |
| All RPCs fail | critical alert every pass; nothing becomes verified; deadlines are checked against the local clock; recovers by itself |
| An RPC lies about runChunk | `disagree`, critical alert, not verified, keeper refuses to finalize; fraud is still challenged if another endpoint agrees |
| Replay missing or not matching the commitment, netlist ≠ circuitInfo, REF circuit, short claim-id list | `error`, critical alert, retried every pass, never verified |
| Killed at any moment | restart reloads receipts (only for the identical claim) and follows the in-flight transaction on the same nonce |
| Transaction not mined | fee +30% per attempt every 20 s (`--attempt-ms`), capped at 20 gwei |
| Someone else challenged first | recorded as voided; a challenge already in flight reverts with NotPending (gas only) |
| Out of gas money | critical alert; the claim stays `fraud`, retried each pass |
| Deadline near / missed | critical alert 10 min before; after it, "window is over" and no finalize |
| Engine float empty or a recipient rejects | finalize defers the legs (contract behaviour); alert; no settle transaction until `settleLeg` simulates |

**Limits.**
- **Throughput.** Challenges go one at a time, about 2–3 s each with 1 s blocks, so about 600 in the 30-minute window.
  A spam of fakes revealed in the last seconds of the reveal window could exceed that. The bond (0.001 OKB) makes
  that cost the attacker about 0.6 OKB per 600 fakes.
- **Front-running.** A mempool bot can copy a challenge and take the bond. That is harmless to the outcome.
- **No archive or reorg handling** beyond the one recheck before the deadline.
- **Receipts are not signed.** Anyone can recompute one with `coinop verify`.

## 7. Findings for the contracts (not edited)
1. **Possible per-transaction gas cap.** Every challenge is above 2²⁴ = 16,777,216 gas: CARRY ≈ 21.0M, BIT RAIN
   ≈ 38.4M. If X Layer enforces an EIP-7825-style cap, no full-chunk challenge can be mined, and fraud becomes
   unprovable on chain.
   - What is known: the public RPC (`reth/v2.3.0 … xlayer/v0.0.7`) answers `eth_estimateGas` at 38.4M without error,
     and the block gas limit is 210M.
   - Not verified: no user transaction above 8,000,000 gas was found in the last 30 blocks scanned, and
     `eth_simulateV1` is not whitelisted.
   - **Check this before any funded tournament**: a gas-only test transaction above 16.8M, with approval. If there
     is a cap, CHUNK_TICKS must shrink: 10 ticks ≈ 12.8M for BIT RAIN.
2. **finalize/settle can be griefed with a low gas limit.** The try/catch around `payoutBatch` lets the outer call
   succeed while the payout fails for lack of gas (63/64 rule), leaving the legs deferred. Nothing is lost, since
   `settle` retries, but a keeper must not trust `eth_estimateGas`. The watchtower uses estimate × 2 + 1M.
3. Seed 1 gives an empty BIT RAIN game (documented in CABINETS.md); test helpers avoid it.

## Hosting
Since 2026-12-06 the watchtower and the TapeSend relay run on Railway as two services built from one image,
[watchtower/Dockerfile](../watchtower/Dockerfile). [watchtower/deploy/start.sh](../watchtower/deploy/start.sh)
picks the role from `COINOP_ROLE`:
- **`watchtower`** runs `coinop run --send`. It verifies every claim, challenges fakes, finalizes and settles. It
  guards tournaments 1 and 2, plus any tournament whose bond is at least 0.001 OKB (see SECURITY.md).
- **`relay`** runs `coinop relay --send`. It delivers ghost challenges and payout receipts from the lobby container.

Each service has a volume at `/data` for its state: claims seen, receipts, rate limits and a nonce journal. The two
hot keys are Railway secrets, and the deployer key is never on a server. Their wallets are listed in
[DEPLOYMENTS.md](DEPLOYMENTS.md#hosted-services). Never run a second sending copy with the same key, because the two
would fight over nonces. Run local copies without `--send`.


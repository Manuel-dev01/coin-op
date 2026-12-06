# COIN-OP contracts v0

Status: **deployed on X Layer mainnet** (2026-12-05; addresses and txs in [DEPLOYMENTS.md](DEPLOYMENTS.md)). Tested
on mocks and on an X Layer mainnet fork, and checked with Slither (triage in [SECURITY.md](SECURITY.md)). **Unaudited.**
TapeOut is unaudited too, and its owner can upgrade the container logic, so prize pools are kept small.

Source: `contracts/src/`. Tests: `contracts/test/`. Commands are in §8.

## 1. Overview

| Contract | Role | Holds funds? |
|---|---|---|
| `Cab1` (library) | CAB-1 v0 pin map, replay/input encoding, output decoding, canonical state hashing | no |
| `ReplayVerifier` | Re-runs rounds with the processor's own `step()`: `runChunk`, `verifyFull`, `judgeChunk` | no (stateless, view) |
| `CabinetEngine` | Holds every listed cabinet NFT, and with it control of its ERC-6551 container (coin box). The only code that calls `container.execute` | only its own OKB float for EXEC_FEE |
| `TournamentHub` | Tournaments, entries, claims, challenges, finalize and settlement | OKB claim bonds only |

Prize money never sits in our contracts. A sponsor's pool goes straight from the sponsor into the cabinet's container,
and leaves it only through `TournamentHub._settle → CabinetEngine.payout(Batch) → container.execute(Batch)`.

```
sponsor ──pool──▶ container (coin box, ERC-6551, controlled by whoever holds the cabinet NFT = CabinetEngine)
player  ──claim(score, nTicks, replay, checkpoints) + bond──▶ TournamentHub ──event Claimed(replay…)──▶ watchtower
watchtower ──challenge(chunk)──▶ TournamentHub ──judgeChunk──▶ ReplayVerifier ──step() x ≤30──▶ processor
anyone ──finalize──▶ TournamentHub ──payoutBatch──▶ CabinetEngine ──executeBatch (BATCH_FEE)──▶ container ──▶ winners, creator, platform, sponsor
```

## 2. CAB-1 v0 as the contracts read it (`Cab1.sol`)

Every bit position is a constant in `Cab1`, so a pin or timing change is a one-file edit.

- **Inputs** (nIn = 21): `[0]` LEFT, `[1]` RIGHT, `[2]` A, `[3]` B, `[4]` RESET, `[5..20]` SEED (u16).
- **Outputs** (nOut = 86): `[0..63]` FRAME, `[64..79]` SCORE, `[80..81]` LIVES, `[82]` OVER, `[83..85]` SFX.
- **Round.**
  - Tick 0 is the RESET tick: RESET = 1, SEED = the round seed, buttons 0. Its outputs are never scored
    (`FIRST_SCORED_TICK = 1`).
  - Gameplay tick t (t ≥ 1) reads nibble t−1 of the replay. Nibble bit j drives input bit j (LEFT, RIGHT, A, B).
    Tick 1 is the low nibble of byte 0.
  - A claim states `nTicks`, the round length: the first gameplay tick whose outputs show OVER = 1, or `maxTicks`.
    The score is SCORE in tick nTicks's outputs.
- **Seed.** `seed = uint16(uint256(keccak256(abi.encode(tournamentSeed, cabinetId))))` (SPEC §4).
  `tournamentSeed = keccak256(abi.encode(blockhash(block.number − 1), tid))`, fixed by `open`, or by the first
  `enter` at or after `start`. With the per-tournament option `perPlayerSeed`, the player's address is a third
  `abi.encode` argument (§5.4).
- **Canonical encodings** (the chain is lenient, so hashes must be over one form only):
  - A replay is exactly `ceil(nTicks·4/8)` bytes, with the unused high nibble zero. Anything else is rejected at
    claim time.
  - A state is exactly `ceil(nState/8)` bytes with zero padding bits. `hashState` canonicalizes before hashing,
    so a padded or bit-flipped-padding encoding hashes like the canonical one.
- **Checkpoints.** A round has `nTicks + 1` ticks, split into `chunkCount = ceil((nTicks+1)/30)` chunks.
  - `checkpoints[j] = keccak256(canonical state after chunk j)`, i.e. at the start of tick `min(30(j+1), nTicks+1)`.
  - The start state of chunk 0 is all zeros, so it is implicit.
  - 270 ticks give 10 checkpoints and a 135-byte replay.

## 3. ReplayVerifier

| Function | What it does |
|---|---|
| `runChunk(processor, circuitId, state, inputsPacked, seed, fromTick, n) → Chunk` | Runs ticks `[fromTick, fromTick+n)` with `processor.step`. Returns a `Chunk {state, outputs, overSeen, overTick, scoreAtOver}`. View; the watchtower calls it through `eth_call` in pieces under the 50M RPC cap |
| `verifyFull(Round, inputsPacked) → (Verdict, computedScore, checkpoints[])` | Re-runs a whole round from the zero state. Gives the honest checkpoint list and whether the claim (nTicks, score) holds. Used for short rounds, demos and tests |
| `judgeChunk(ChunkCase) → Verdict` | The on-chain fraud check for one chunk (below) |

`judgeChunk` takes the claim's round, its replay and checkpoints, the chunk index and the challenger's start state:
1. Reverts if the claim shape is wrong, the index is out of range, or the start state does not hash to the previous
   checkpoint (the zero-state hash for chunk 0). These are challenger errors, not fraud.
2. Re-runs the chunk (≤ 30 `step` calls).
3. Returns, in this order: `BadCheckpoint` if the end state's hash differs from `checkpoints[j]`; `EarlyOver` if
   OVER = 1 at a gameplay tick before `nTicks`; and on the final chunk, `NotOver` if `nTicks < maxTicks` and OVER = 0
   at tick nTicks, or `WrongScore` if SCORE differs. Otherwise `Holds`.

**Why one chunk is enough.** Checkpoint 0 is fixed (the zero state), so any false claim has a first chunk j whose
recomputation, starting from a correct checkpoint, disagrees with the claim:
- its end hash is wrong (`BadCheckpoint`);
- OVER appears too early (`EarlyOver`);
- or, with every checkpoint correct, the final chunk's outputs disagree (`NotOver` / `WrongScore`).

An honest claim survives every chunk. The unit test `test_challenge_honestClaimSurvivesEveryChunk` and the invariant
`invariant_challengesSoundAndComplete` check both directions.

## 4. CabinetEngine

| Function | Who | Notes |
|---|---|---|
| `listCabinet(processor, circuitId, CabinetMeta)` payable | admin, or the address that `safeTransferFrom`-ed the NFT in (then `meta.creator` must be the caller) | Requires `factory.isCPU(processor)`, the NFT held by the engine, nIn/nOut = 21/86 (from `circuitInfo`), 1 ≤ maxTicks ≤ 3600, 1 ≤ tickHz ≤ 60. **Measures one RESET step on-chain** and rejects circuits whose 30-tick chunk would exceed `MAX_CHUNK_GAS` = 100M. Stores the meta, then opens the container (`opener.FEE()` = 0.08 OKB from msg.value, excess refunded). If someone else already opened it, nothing is charged |
| `payout(cabinetId, token, to, amount)` | TournamentHub only | One `execute` (EXEC_FEE 0.0013 OKB from the float). `token = address(0)` means native OKB |
| `payoutBatch(cabinetId, token, to[], amounts[])` | TournamentHub only | Uses `executeBatch` (BATCH_FEE 0.0033 OKB) when it is cheaper than n × EXEC_FEE (from 3 legs), otherwise single executes. All-or-nothing |
| `sendMessage(cabinetId, to, ref, payload)` | admin | TapeSend as the holder (S4 §3.3). Moves no value |
| `setSiteOperator(cabinetId, operator, ttl)` | admin | DeWEB publishing operator, ttl ≤ 30 days. Files only |
| `bindSite(cabinetId, name, months)` payable | admin | DomainBinding activation, paid by the caller (fee 0 today) |
| `setHub(hub)` | admin, **once** | Can never be changed, so no admin can install a draining hub |
| `withdrawFloat(to, amount)` | admin | The engine's own OKB float only |
| `transferAdmin` / `acceptAdmin` | admin / pending admin | Two-step |
| views | anyone | `cabinet(id)`, `containerOf(id)`, `roundInfo(id)`, `cabinetOf(processor, circuitId)`, `depositorOf(...)` |

Guarantees by construction:
- The only calls to `container.execute`/`executeBatch` build a plain value transfer or an ERC-20 `transfer`, with
  operation 0. Recipients can never be the container, the engine or address(0).
- There is no function that transfers, approves or lists a cabinet NFT. Listing is permanent in v0, which is
  deliberate: whoever holds the NFT controls the coin box.
- `receive()` accepts the float and fee refunds.

## 5. TournamentHub

### 5.1 Functions
| Function | Who / when | Notes |
|---|---|---|
| `createTournament(TournamentParams)` payable | anyone (sponsor), not paused | `{cabinetId, token, pool, entryFee, start, end, revealWindow, bond, perPlayerSeed, creatorBps, platformBps, prizeBps[]}`. `entryFee` must be 0 in v0 (paid pools are stretch). 1–10 prize ranks, each > 0; creator + platform + prizes ≤ 100%; duration ≤ 30 days; `revealWindow` 10 min – 2 days; token allowlisted. The pool goes straight into the container (msg.value for OKB, `transferFrom` for ERC-20), and the hub checks the container's balance rose by exactly `pool` |
| `open(tid)` | anyone, once, `start ≤ now ≤ end` | Fixes the seed. `enter` calls it automatically |
| `enter(tid)` | any wallet, once, before `end` | |
| `commit(tid, hash)` payable | entrants, `start ≤ now ≤ end` | Stores only `hash = hashRun(tid, player, {score, nTicks, salt, inputsPacked, checkpoints})`, bound to chain, hub, tournament and player. First commit: msg.value = bond. A later commit replaces the hash for free and goes to the back of the tie order |
| `reveal(tid, player, Reveal)` | anyone (relayable), `end < now ≤ end + revealWindow` | Must match the hash. Rejects a non-canonical replay, a wrong checkpoint count or `nTicks ∉ [1, maxTicks]`. Creates the claim; the full replay is in the `Claimed` event and storage keeps `keccak256(abi.encode(inputs, checkpoints))` |
| `reclaimBond(tid, player)` | anyone, after `end + revealWindow` | Credits the player's bond if the commitment was never revealed |
| `challenge(claimId, chunkIndex, stateAtChunkStart, inputsPacked, checkpoints)` | anyone, from the reveal until `end + revealWindow + 30 min` | Checks the commitment, then `verifier.judgeChunk`. A fraud verdict marks the claim Invalid and credits its bond to the challenger; `Holds` reverts `ClaimHolds` |
| `finalize(tid)` | anyone, once, after `end + revealWindow + 30 min` (`challengeDeadline`) | Ranks, schedules the legs, releases surviving bonds, then pays all legs in one batch. If the batch reverts (empty float, a recipient that rejects), the legs stay scheduled and nothing is lost |
| `settle(tid)` / `settleLeg(tid, i)` | anyone, after finalize | Retry all unpaid legs / pay one leg alone (isolates a bad recipient) |
| `withdraw()` | anyone with credit | Pull-payment for bonds |
| `setPaused`, `queuePlatform`/`applyPlatform`, `queueToken`/`applyToken`, `transferAdmin`/`acceptAdmin` | admin (apply: anyone after the delay) | §5.3 |
| views | anyone | `tournament`, `prizeBpsOf`, `getClaim`, `claimCountOf`, `claimIdsOf(tid, offset, limit)`, `entrantCount`, `entrantsOf(tid, offset, limit)`, `legsOf`, `leaderboard` (the exact ranking finalize would apply now), `seedOf(tid, player)`, `currentClaimOf`, `roundOf(claimId)` (the `Round` a watchtower passes to the verifier), `committed(cabinetId, token)`, `credit` |

Events carry everything the proof page needs: `TournamentCreated`, `TournamentRules`, `TournamentOpened`, `Entered`,
`Committed` (hash only), `Claimed` (with the replay and checkpoints), `Challenged` (with the verdict), `Finalized`,
`LegScheduled`, `LegPaid`, `SettlementDeferred`, `BondCredited`, `Withdrawn`, and the admin events. Because X Layer
RPCs cap `eth_getLogs` at 100 blocks, `Claim.blockNumber` records where each `Claimed` event is, and every list has
a paged view getter.

### 5.2 Settlement rules (ties and edge cases)
- **Who ranks:** revealed, not invalidated claims with score > 0. One per player. An unrevealed commit never ranks.
- **Order:** score descending. **Ties go to the earlier commit** (`commitSeq`), whatever the reveal order. Replacing a
  commit takes a later place.
- **Legs** (each amount rounds down; zero amounts are skipped):
  - rank i gets `pool × prizeBps[i] / 10000`;
  - the creator gets `pool × creatorBps / 10000`;
  - the platform gets `pool × platformBps / 10000`;
  - **the sponsor gets the rest**: unfilled ranks, the unassigned share and rounding dust.
- **No ranked claim at all:** the whole pool goes back to the sponsor, with no creator or platform split.
- The legs always sum to exactly `pool`, so a tournament can never pay more than its own pool. `committed[cabinetId][token]`
  tracks unpaid pool money per container. Tokens sent straight to a container are never committed and no code
  path can move them (`test_finalize_onlyOwnPoolEvenIfContainerHoldsMore`).
- **Bonds:** a surviving claim's bond is credited back at finalize, an invalidated claim's goes to the successful
  challenger, and an unrevealed commitment's is credited back through `reclaimBond`. All pull-based via `withdraw`.
- **Snapshots:** the creator, platform address and cabinet maxTicks are copied into the tournament at creation.
  Later admin changes never affect an existing tournament.
- **Time:** commits up to and including `end`; reveals from `end + 1 s` to `end + revealWindow`; challenges up to and
  including `end + revealWindow + 1800 s`; finalize after that.

### 5.3 Admin powers (no funds)
- `setPaused`: **instant.** It only blocks `createTournament`. Enter, claim, challenge, finalize, settle and withdraw
  keep working. A brake that can only stop new money from being committed needs no delay.
- `queuePlatform` / `queueToken`: take effect **24 h** later (`CONFIG_DELAY`, applied by anyone), and only for
  tournaments created afterwards.
- No admin function reads or writes a tournament's pool, legs, claims or bonds, or any container
  (`invariant_noAdminFundPath`, `test_adminPathsMoveNoContainerFunds`).

### 5.4 Replay copying: solved with commit–reveal (decided 2026-11-24)
**The problem.** Replays must be public to be verified. The first version published them while the tournament was
still open, so a copier could resubmit the leader's run with a change on the last tick (a tie, good for rank 2 and
below), or play on from just before its fatal mistake and take **rank 1**.

**Why `perPlayerSeed` was not the fix.** The seed is 16 bits. `sim/scripts/seed-grind.ts` finds a wallet with a given
player's seed in about 79,000 tries (4 s), or about 590 (0.03 s) for a cabinet that reads 9 seed bits. The option is
still there, but it is not a copy protection.

**The fix.** Until `end`, only a salted hash is on-chain. Replays appear after `end`, when no commit is accepted. A
copied hash is useless because it is bound to its player (`test_copying_isBlocked`). Two identical honest runs are
both valid, and the earlier commit ranks first.

**What it does not stop:**
- one person playing from several wallets, or friends sharing a run off-chain before `end`;
- bots and solvers, which can search the known seed offline;
- a player leaking their own run before `end`, for example through a share link. **The web app must not offer a share
  link for a tournament run, or send the run to any server or RPC, before `end`.**

**Cost to players.** A second transaction after the close. Anyone may relay it, so a player who hands the run and salt
to a relayer need not come back, but that relayer then sees the run early. A lost salt means a lost claim. The live
leaderboard can only show how many players committed, not their scores.

## 6. Gas (fork measurements)
X Layer mainnet fork, real TapeOut processor, MOCK/TEST TAP circuit: 506 cells (469 NAND + 37 LATCH), the size of
BIT RAIN's budget. Reproduce with the fork command in §8. OKB costs use the 0.02 gwei base fee (1M gas ≈ 0.00002 OKB).

Fork at head, block ≈ 76,593,700 (2026-11-22).

| Operation | Gas | Protocol fee | Gas in OKB |
|---|---|---|---|
| `runChunk`, 30 ticks from a cold start (≈ one watchtower `eth_call`) | **36,319,842** (1,210,661 per tick, **2,392 per cell-tick**) | — | 0.00073 |
| one `step` after warm-up in the same tx | 1,198,555 (no cheaper than cold) | — | 0.000024 |
| `challenge`, full 30-tick chunk (BadCheckpoint) | **36,347,404** | — | 0.00073 |
| `challenge`, final chunk of 8 ticks (WrongScore) | 9,760,286 | — | 0.00020 |
| `commit` (first, with bond; unit test gas report, mock processor) | **147,299** | the bond | 0.0000029 |
| `reveal` (`test_reveal_guards` run; unit test gas report, mock processor) | **234,899** | — | 0.0000047 |
| `finalize`: rank 4 claims, 5 legs paid in one `executeBatch` | **896,677** | **BATCH_FEE 0.0033 OKB** (engine float) | 0.000018 |
| `engine.payout`: one USDT0 `execute` | **144,300** | **EXEC_FEE 0.0013 OKB** | 0.0000029 |
| `createTournament` (USDT0 `transferFrom` into the container) | 354,363 | — | 0.0000071 |
| `enter`, first one (also fixes the seed) | 101,433 | — | 0.0000020 |
| `listCabinet` (opener.open + one measured step + storage) | 1,580,824 | **0.08 OKB** open FEE | 0.000032 |
| `sendMessage` (TapeSend) / `setSiteOperator` | 156,309 / 81,111 | 0 | ~0.000003 |
| Deploy verifier + engine + hub + `setHub` (forge script simulation) | 11,283,793 in total | 0 | 0.00023 |

Reading the numbers:
- **Chunk cost scales with cell count.** At about **400 cells**, a 30-tick chunk is about 400 × 2,392 × 30 ≈ **28.7M**
  gas. This is a linear extrapolation from the 506-cell measurement; it was not measured.
- **Budget limits.** At BIT RAIN's 560-cell budget a chunk is about 40M. Both fit the public RPC's 50M `eth_call` cap
  and are well under the 210M block gas limit.
- **The listing gate.** `MAX_CHUNK_GAS` = 100M rejects cabinets above about 1,390 cells.
- **Full rounds.** A full 270-tick round at 506 cells is about 328M gas, more than one block. It is re-run in chunks
  off-chain, and on-chain only the disputed chunk is re-run.
- **Fees dominate.** The container fees (EXEC_FEE / BATCH_FEE) are 100 to 1,000 times the gas cost of a payout.
  Settling top-K in one `executeBatch` is the cheapest path from 3 legs upward.
- **A note on the MOCK/TEST TAP circuit.** Its SFX bits follow this tick's inputs, and its LFSR keeps shifting after
  OVER. The CAB-1 template (`circuits/cab1_template.v`) forbids both for real cabinets. The contracts read only
  SCORE and OVER, which are Moore in TAP, so the measurements are unaffected.

## 7. Invariants (Foundry, `test/invariant/Settlement.inv.t.sol`)
A handler drives random sequences, 64 runs × 64 calls. Its actions: create tournaments (USDT and OKB, random splits,
bonds, perPlayerSeed), enter, commit honest runs (re-executed, never hand-written), commit fabricated runs (inflated
score or fabricated checkpoint), warp time, finalize (twice), settle and settleLeg, drain or refill the engine's float,
withdraw bonds, and random admin calls on both contracts.

Model assumption: an honest watchtower is live, so each fabricated claim is challenged inside the window (in the
handler, right after it is posted). Without a live challenger the system is optimistic by design.

| Invariant | Statement |
|---|---|
| `invariant_containerBalanceEqualsCommitted` | container USDT and OKB balance == `committed[cab][token]`: nothing leaves a coin box except a paid leg |
| `invariant_payoutsNeverExceedPool` | per tournament `paidOut ≤ pool`, `paidOut` == sum of paid legs; once finalized the legs sum to exactly `pool`; no legs before finalize |
| `invariant_legsOnlyToAllowedRecipients` | every Prize leg pays the player of an honest, still-Pending claim of that tournament; the other legs pay the creator snapshot, the platform snapshot or the sponsor |
| `invariant_recipientBalancesMatchLegs` | each recipient's USDT balance == the sum of paid USDT legs addressed to it |
| `invariant_noDoubleFinalize` | a second `finalize` never succeeds |
| `invariant_noAdminFundPath` | no admin call (all 9 on hub and engine) ever changes a container balance |
| `invariant_challengesSoundAndComplete` | no honest claim is ever invalidated, and every fabricated claim is |
| `invariant_bondSolvency` | hub OKB balance == outstanding credits + bonds held |

`test_handlerSmoke` walks every handler path deterministically. It shows that claims, challenges, finalization
and paid legs are all reached.

## 8. Tests and commands
Run from `contracts/`:
```
forge test --no-match-path "test/fork/*"                       # unit + invariant (mocks)
forge test --fork-url https://rpc.xlayer.tech --fork-retries 10 --fork-retry-backoff 2000 --rpc-timeout 90 \
  --match-contract CoinOpFlowTest -vv                          # real TapeOut contracts on a fork
```
Test circuit: `sim/scripts/mock-cab1-tap.ts` writes `test/fixtures/mock-cab1-tap.json` (`cd sim && npx tsx
scripts/mock-cab1-tap.ts`). It is labelled MOCK/TEST and is not a launch cabinet.

`test/mocks/MockTapeOut.sol` (MOCK) re-implements the measured TapeOut behaviour for unit tests:
- a Solidity NAND/LATCH netlist evaluator, `MockProcessor`;
- the opener, the container (holder-only `execute`, operation 0, fee with refund) and the factory;
- an ERC-20 with a blocklist;
- TapeSend and DeWEB stand-ins.

Parity is checked two ways on the fixture scenarios: TS sim == MockProcessor (`VerifierTest.test_parity_*`), and
TS sim == the real processor (`CoinOpFlowTest.test_fork_simParity`).

## 9. Mainnet deployment (needs user approval for every first-of-kind tx)
Script: `script/DeployCoinOp.s.sol`. It never reads a key; the signer comes from the CLI. Dry run:
`ADMIN=… PLATFORM=… forge script script/DeployCoinOp.s.sol --fork-url https://rpc.xlayer.tech --sender <deployer>`.

| # | First-of-kind transaction | Cost | Approval needed because |
|---|---|---|---|
| 1 | Deploy `ReplayVerifier`, `CabinetEngine`, `TournamentHub`, then `engine.setHub(hub)` (4 txs) | ≈ 11.3M gas ≈ 0.00023 OKB (simulated) | new kind |
| 2 | Fund the engine float: send OKB to `CabinetEngine` (e.g. 0.02 OKB covers 6 batch settlements) | the OKB sent | new kind |
| 3 | Creator: `processor.safeTransferFrom(creator, engine, cabinetId)` | gas only, ~0.1M | new kind |
| 4 | `engine.listCabinet{value: 0.08 OKB}(processor, cabinetId, meta)` per cabinet | **0.08 OKB** + ~1.6M gas | > 0.05 OKB |
| 5 | Sponsor: `USDT0.approve(hub, pool)` + `hub.createTournament(...)` | **the USDT0 pool** + ~0.4M gas | any USDT0 |
| 6 | First `finalize`: pays the legs from the container | **BATCH_FEE 0.0033 OKB** (from the float) + ~0.9M gas | new kind |
| 7 | (watchtower) first `challenge` | ~10–36M gas ≈ 0.0002–0.0007 OKB | new kind |
| 8 | (optional) `hub.queueToken(address(0), true)`, then `applyToken` after 24 h, for OKB pools | gas only | new kind |
| 9 | (optional) `engine.setSiteOperator`, `engine.bindSite`, `engine.sendMessage` | gas only (`monthlyFee` = 0 today; re-read before sending) | new kind |

Minimum to run one sponsored tournament on two cabinets:
- **OKB:** about 0.16 OKB (2 × 0.08 open FEE) + 0.0033 per finalize + the float + ~0.001 gas.
- **USDT0:** the pool, which stays in the container until settlement.
- **Not included:** tape-out costs (circuits agent: BEM for transistors plus 0.0013 OKB TAPEOUT_FEE per cabinet).
- **Admin:** use a multisig as `ADMIN`. The script runs `setHub` itself only when the signer is `ADMIN`.

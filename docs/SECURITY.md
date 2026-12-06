# COIN-OP security notes (contracts v0)

## Reporting a vulnerability
If you find a bug that could put funds at risk, please don't open a public issue. Send a direct message to
[@coinop_tape](https://x.com/coinop_tape) on X with the contract, the function and a way to reproduce it. Prize pools are kept small while the contracts are unaudited.


Scope: `contracts/src/Cab1.sol`, `ReplayVerifier.sol`, `CabinetEngine.sol`, `TournamentHub.sol`,
`utils/ReentrancyGuard.sol`. Status: **unaudited**, deployed on X Layer mainnet since 2026-12-05
([DEPLOYMENTS.md](DEPLOYMENTS.md)). The contracts were reviewed by their author, fuzzed with Foundry invariants ([CONTRACTS.md](CONTRACTS.md) §7) and checked with Slither (below).

## 1. Trust model and honest risks
- **TapeOut is unaudited and upgradeable.** The container logic sits behind beacon `0x9b13…8f44`, whose owner
  `0xB3D8…3138` can replace the code of every container, our coin boxes included (docs/S4.md §1.4). SiteRegistry,
  DomainBinding, the TapeSend hub and the factory are owner-upgradeable too. Our contracts cannot defend against an
  upgrade of the container code. **Keep pools small.**
- **The processor is trusted to compute `step()` correctly.** Cabinets must be on a genuine TapeOut CPU
  (`factory.isCPU`). A processor itself is frozen once created, but the factory is upgradeable.
- **Optimistic settlement needs a live challenger.** A fabricated claim that nobody challenges within
  `challengeDeadline` is paid. The watchtower is that challenger; anyone can also challenge permissionlessly with the
  public `ReplayVerifier` and the replay in the `Claimed` event.
  - **Cost asymmetry:** a fabricated claim costs the attacker about 0.1–0.2M gas, and refuting it costs about one
    chunk of gas (§3). With `bond = 0` (sponsor tournaments) many fake top claims from many wallets would cost the
    watchtower gas.
  - Only claims that would rank in the top K need refuting.
  - Recommended: a small bond (e.g. 0.001 OKB) on public tournaments, so the challenger's gas is covered. The bond
    covers gas only if the challenger gets it back: won bonds are hub credit, and the watchtower now withdraws them
    automatically (`--withdraw-min`, default 0.002 OKB). Without that, about 13 bonded fakes empty a 0.012 OKB wallet
    (pre-launch audit 2026-12-05, contracts-2 / webflow-1).
  - Decoy tournaments: anyone can create a funded (pool > 0), bond-0 tournament on our cabinets. A watchtower
    without a filter would pay to challenge fakes there.
    - **Policy since 2026-12-06 (open sponsoring):** the hub is unpaused (`setPaused(false)`, tx `0xed5432…379b`,
      block 77,765,241) so sponsors can create tournaments from the Sponsor page. The hosted watchtower runs with
      `--tids 1,2 --guard-min-bond 0.001`: it guards the listed tournaments plus any tournament whose player bond is
      at least 0.001 OKB, which covers a challenge's gas. The Sponsor page always creates tournaments at that bond.
      Tournaments with a smaller bond are still verifiable by anyone with the public `ReplayVerifier`, but COIN-OP
      does not spend gas on them.
    - **Payout float (liveness, not funds):** each payout pays TapeOut's container fee (0.0013 or 0.0033 OKB) from
      the engine's own float. Many small sponsored tournaments can use the float up; payouts then wait, nothing is
      lost, and anyone can top up the engine. The watchtower alerts below 0.01 OKB (`--min-float`).
- **Bots and replay copying.** Verification proves a replay is genuine. It does not prove a human played it.
  - Replay copying and prefix extension are blocked by commit–reveal (CONTRACTS.md §5.4, `test_copying_isBlocked`).
  - `perPlayerSeed` is **not** a copy protection: matching a 16-bit seed takes seconds (`sim/scripts/seed-grind.ts`).
  - Not stopped: several wallets per person, sharing a run off-chain, bots.
- **Commit slots (open risk, pre-launch audit contracts-1).** A tournament accepts 5,000 committers. Bonds are
  refunded to unrevealed commits, so a bond does **not** stop a fill: at 0.001 OKB someone can lock out late players
  with 5,000 throwaway wallets for about 0.02-0.05 OKB of gas plus 5 OKB of capital that comes back. Players who
  committed earlier still compete, the attacker still has to win with real runs, and no funds are lost. `setPaused`
  does not help (it only blocks `createTournament`). Only a larger bond raises the capital needed; a contract fix
  (per-tournament cap, or forfeiting unrevealed bonds) is future work.
- **Seed grinding.** The seed comes from `blockhash(block.number − 1)` when `open`/`enter` runs. The caller can
  choose *when* to open, and the sequencer can see the hash early. The seed is the same for every player (or
  per-player with `perPlayerSeed`), so this only lets someone pick among layouts, and every player learns the seed
  at the same moment.
- **Funds sent straight to a container are stuck.** No code path moves tokens that were not committed through
  `createTournament` (by design: no admin path to container funds). The same holds for an unpaid leg whose recipient
  always rejects the transfer: it stays in the container, scheduled, and never reaches anyone else.
- **Listing is permanent.** The engine can never transfer a cabinet NFT, because whoever holds the NFT controls the
  coin box. Fixing an engine bug would therefore mean a new engine and new cabinets.
- **Admin.** One EOA (the deployer today; a multisig is planned) can:
  - pause new tournaments;
  - queue platform-address and token-allowlist changes, which wait 24 h and affect only new tournaments;
  - send TapeSend messages, set the DeWEB operator and bind the site;
  - withdraw the engine's own fee float;
  - wire the hub once.

  It cannot touch pools, legs, claims, bonds or containers.
- **Hot keys on Railway (decided 2026-12-06).** The watchtower and TapeSend relay keys are Railway service
  variables as well as `.env` ([WATCHTOWER.md](WATCHTOWER.md#hosting)). Each wallet holds only gas (alerts at 0.01 / 0.002 OKB); the relay
  wallet also holds the lobby NFT (circuit #1), which controls the lobby container's TapeSend outbox but no prize
  money. A leaked hot key can spend that gas and send lobby messages; it cannot move pools, which only the engine can.
  The deployer (hub and engine admin) never leaves `.env`.
- **Browser tape-out and listing (Create page).** Sent from the creator's own wallet; COIN-OP holds no key in that
  path. Listing is permanent (above) and pays TapeOut's 0.08 OKB container fee. A cabinet a third party lists is not
  added to this site's lobby automatically.

## 2. Checks performed
- Unit tests (mocks): 44. Invariant suite: 8 invariants × 64 runs × 64 calls, plus a deterministic handler walk.
  Fork tests against the real TapeOut contracts: 5, covering the full loop including a challenged fake and the
  container payout.
  See CONTRACTS.md §8 for the commands.
- Reentrancy: every state-changing external function of the hub and engine is `nonReentrant`, apart from
  admin-only configuration and the 24 h `apply*` functions, which make no external calls. Effects come before
  interactions, except the documented settlement rollback (§3, R2).
- Canonical hashing: replays are length- and padding-checked, and states are canonicalized before hashing
  (`test_judgeChunk_stateIsHashedCanonically`).

## 3. Slither
`pip install slither-analyzer` installed **Slither 0.11.6** (Python 3.12.10). Command, from `contracts/`:
```
python -m slither . --filter-paths "lib/|test/|script/" --exclude-dependencies
```
- **First run:** 14 contracts, 102 detectors, **65 results**.
- **Fixed after the first run:** R1, the missing zero-checks, the costly loop and the unindexed events.
- **Re-run after the fixes:** **57 results.**
  - reentrancy-eth, reentrancy-benign, costly-loop and unindexed-event-address are gone.
  - What remains is R2–R5, R7 (`transferAdmin`, container), R8–R14, all triaged below.
  - No high or medium finding is left untriaged.
- **Re-run after commit–reveal (2026-11-24):** **58 results**, same detectors as before. `commit`, `reveal` and
  `reclaimBond` add only `timestamp` notes (window checks, by design); `claim` is gone.

| # | Detector | Where | Triage |
|---|---|---|---|
| R1 | reentrancy-eth / reentrancy-benign | `CabinetEngine.listCabinet`: state written after `opener.open` | **Fixed.** The container address is now predicted with `opener.accountOf` (deterministic), the cabinet is stored, and only then is `open` called and its result checked against the prediction. The function is also `nonReentrant`, and the opener is the fixed protocol contract |
| R2 | reentrancy-no-eth | `TournamentHub._settle`: `committed`/`paid` restored in the `catch` branch after `engine.payoutBatch` | **By design.** Effects are applied before the call. The `catch` branch only rolls them back after the call reverted, so nothing left the container. Every entry point is `nonReentrant`, and the engine accepts calls from the hub only |
| R3 | reentrancy-balance | `createTournament`: container balance read before `transferFrom` and compared after | **By design.** This is the fee-on-transfer check (the exact `pool` must arrive). `nonReentrant`, allowlisted tokens only |
| R4 | reentrancy-events | engine admin functions emit after their external call | Benign. The callees are fixed protocol contracts and no value is involved |
| R5 | calls-loop | `ReplayVerifier._run` (`processor.step` in a loop), `CabinetEngine.payoutBatch` (single executes) | **By design.** Re-running `step` is the verifier's purpose, bounded by 30 ticks per chunk on-chain. The single-execute path runs only when `n × EXEC_FEE ≤ BATCH_FEE`, i.e. n ≤ 2 |
| R6 | costly-loop | `finalize`: bond totals updated per claim | **Fixed.** Totals are updated once after the loop. Per-player `credit` still needs one SSTORE each, which is inherent |
| R7 | missing-zero-check | constructor `admin_`, `withdrawFloat(to)`, `transferAdmin(to)`, container call | **Fixed** for the constructors and `withdrawFloat`. `transferAdmin(0)` only cancels a pending transfer. The container comes from the engine and is never zero for a listed cabinet |
| R8 | incorrect-equality | `pendingPlatformEta == 0`, `pendingTokenEta == 0` | False positive: a "nothing queued" sentinel, not a balance |
| R9 | uninitialized-local | counters and accumulators (`n`, `j`, `scheduled`, `bits`, `early`, `k`, `cc`) | False positive: zero-initialization is intended |
| R10 | unused-return | `_measureStep` ignores `step`'s outputs; `_payOne` ignores the native `execute` return; tuple destructuring of `roundInfo` | **By design.** `step` is called only to measure gas. Native transfers return nothing; ERC-20 returns are checked |
| R11 | timestamp | tournament windows, `CONFIG_DELAY` | Accepted. The windows are minutes to days long, and about 1 s blocks give a sequencer no meaningful leeway |
| R12 | low-level-calls | OKB refunds and withdrawals, `_safeTransferFrom` | **By design.** The return values are checked |
| R13 | cyclomatic-complexity | `listCabinet`, `createTournament` | Accepted. These are flat validation lists |
| R14 | naming-convention | `EXEC_FEE`, `BATCH_FEE`, `MAX_PAYLOAD` in the protocol interfaces | Protocol ABI names; they must match |
| R15 | unindexed-event-address | `PlatformQueued`, `PlatformSet` | **Fixed:** the address is now indexed |

## 4. Pre-launch checklist (before the contracts held real funds)
| # | Check | Status |
|---|---|---|
| 1 | Re-run Slither and the full test suite on the exact commit being deployed | **Done** 2026-12-05 on `dd4db4e`: Foundry 65 passed, the mainnet-fork suite passed against current mainnet, and Slither's results matched the triage above |
| 2 | Use a multisig as `admin` | **Not yet.** The admin of both contracts is the deployer EOA. It cannot move pools, claims, bonds or cabinet NFTs (§1); moving the role to a multisig with `transferAdmin` is planned |
| 3 | Fund the engine float with 0.01–0.05 OKB | **Done:** 0.02 OKB ([DEPLOYMENTS.md](DEPLOYMENTS.md)) |
| 4 | Cap Season 0 pools | **Done:** 24.661289 USDT0 per tournament; the deploy script refuses pools above 100 USDT0 |
| 5 | Run the watchtower before the first claim is possible | **Done:** hosted since 2026-12-06 ([WATCHTOWER.md](WATCHTOWER.md#hosting)) |
| 6 | Review each first-of-kind mainnet transaction before it is sent | **Done:** each stage of `script/CoinOp.s.sol` is simulated, read and then broadcast on its own ([DEPLOY.md](DEPLOY.md)) |

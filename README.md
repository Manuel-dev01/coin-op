<p align="center">
  <img src="brand/coinop-header-1500x500.png" alt="COIN-OP: every machine is a chip" width="100%">
</p>

<p align="center">
  <b>English</b> · <a href="README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <a href="https://1-2-441.tapekit.org/"><img alt="Play" src="https://img.shields.io/badge/play-1--2--441.tapekit.org-ffb547"></a>
  <a href="docs/DEPLOYMENTS.md"><img alt="X Layer mainnet" src="https://img.shields.io/badge/X%20Layer-mainnet%20%C2%B7%20chain%20196-000000"></a>
  <a href="#build-and-test"><img alt="Tests" src="https://img.shields.io/badge/tests-485%20passing-2ea44f"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue"></a>
  <a href="https://x.com/coinop_tape"><img alt="X @coinop_tape" src="https://img.shields.io/badge/%F0%9D%95%8F-%40coinop__tape-000000"></a>
</p>

# COIN-OP

**An arcade on X Layer where every game is a TapeOut circuit, and the chip itself checks every winning score before
it pays.**

Each game's complete logic, from its rules and score to its lives and the 8×8 display, is a sequential circuit of
NAND gates and latches, taped out on our own TapeOut processor:
- Players play free in the browser on a bit-exact simulator of that circuit.
- Players then enter sponsored tournaments.
- Winning runs are re-executed on the chip with `step()`, and prizes are paid from each cabinet's own ERC-6551 coin box.

Built for **X Layer TapeOut Accelerate** (Oct 16 – Dec 7 2026). Live on mainnet: https://1-2-441.tapekit.org/
(on-chain name `1.2.441.tape`). The site is in English and Chinese and works in the OKX Wallet in-app browser.

## Contents
- [Why](#why)
- [How a tournament works](#how-a-tournament-works)
- [Try it](#try-it)
- [Reproduce it](#reproduce-it)
- [On mainnet](#on-mainnet)
- [How COIN-OP uses TapeOut](#how-coin-op-uses-tapeout)
- [Business model](#business-model)
- [Repository](#repository)
- [Build and test](#build-and-test)
- [Documentation](#documentation)
- [Built during the event](#built-during-the-event)
- [Risks](#risks)
- [License](#license)

## Why
Online prize games run on trust:
- clients get modded and scores get faked;
- a server decides who wins;
- prizes sometimes never arrive.

COIN-OP removes the game server. A game is a chip on X Layer, and a score is a seed plus the buttons pressed each
tick, so anyone can replay it on that chip. A fake score can be struck out on-chain by anyone. The prize money sits
in the cabinet's own container, and only the engine contract can move it, to verified results.

## How a tournament works
```
 play (browser, bit-exact)  →  commit (hidden hash + small bond)  →  close
   →  reveal (seed + inputs)  →  30-min challenge window  →  finalize  →  pay from the coin box
                                         │
                       watchtower re-runs every claim, 24/7;
                       a dispute re-executes a 30-tick chunk with processor.step()
```
- **Commit–reveal:** scores stay hidden until entries close, so nobody can copy or extend a run.
- **Challenge:** anyone can dispute a revealed claim. `ReplayVerifier` re-executes the disputed chunk gate by gate
  on the processor. A fake claim is struck out, and its bond goes to the challenger.
- **Payout:** `TournamentHub` schedules the prize legs, and `CabinetEngine` pays them out of the cabinet's container.

## Try it
1. Open https://1-2-441.tapekit.org/ and play one of the two games (free play needs no wallet):
   - **BIT RAIN:** use ← → to catch data bits and dodge glitch pairs.
   - **CARRY:** press A when the pulse reaches the gate.
2. Open a tournament, connect a wallet on X Layer, and commit your best run. Entry is free. You post a 0.001 OKB
   bond, which is credited back after finalize if your claim stands.
3. After entries close, reveal your run, either in the same browser or from your backup file.
4. After the challenge window, the top scores are paid in USDT0.

Other pages:
- **Proof** (`#/proof`): check a circuit live against the chain.
- **Sponsor** (`#/sponsor`): fund a tournament from your wallet.
- **Create** (`#/create`): check a cabinet file, play it, tape it out and list it from your wallet.
- **Ghost challenges:** send a friend your run over TapeSend to race against.

## Reproduce it
Every claim in this README can be checked from a fresh clone:
- Steps 1–4 and 6 only read from X Layer mainnet. They need no key, no wallet and no funds, and they send nothing.
- Step 5 runs on a local fork.

**Requirements:**
- Node 20+.
- pnpm: `corepack enable` installs the pinned version.
- [Foundry](https://book.getfoundry.sh/getting-started/installation), for step 5 only.

Yosys ships inside the npm dependencies as WebAssembly, so there is nothing else to install.
```bash
git clone --recursive https://github.com/Manuel-dev01/coin-op && cd coin-op
corepack enable && pnpm install          # about a minute
```

**1. The games on chain are exactly what our Verilog compiles to** (about 15 s)
```bash
pnpm -C compiler exec tsx scripts/rebuild-onchain.ts
# carry/carry.v -> circuit #3: built 1858 B 0xc13f… · chain 1858 B 0xc13f… · MATCH
# bitrain/bitrain.v -> circuit #4: built 3423 B 0x0144… · chain 3423 B 0x0144… · MATCH
```

**2. The browser simulator is bit-exact with the chip** (about a minute). This step runs recorded rows and a 60-tick
chained game through `processor.step()` on mainnet and through the simulator, and compares every bit.
```bash
pnpm -C sim exec tsx scripts/verify-cabinets.ts
# {"name":"carry","id":"3",...,"netlistOk":true,"infoOk":true,"rows":40,"rowsOk":40,"ticks":60,"ticksOk":60}
# {"name":"bitrain","id":"4",...,"netlistOk":true,"infoOk":true,"rows":40,"rowsOk":40,"ticks":60,"ticksOk":60}
pnpm -C web exec tsx scripts/verify-live.ts     # the site's Proof page check, from the command line: ALL MATCH
```

**3. Re-run any tournament claim yourself.** Claim ids are listed on the
[watchtower status page](https://watchtower-production-4c9ee657.up.railway.app/) once scores are revealed.
```bash
pnpm -C watchtower coinop verify <claimId>      # exit 0 = verified, 1 = fraud, 2 = could not verify
```

**4. Read the season numbers straight from chain.** The output includes the block they were read at.
```bash
pnpm -C web exec tsx scripts/metrics.ts
```

**5. Watch a fake score get struck out and the winner paid from the coin box** (mainnet fork, about 90 s)
```bash
cd contracts && forge test --fork-url https://rpc.xlayer.tech --match-path test/fork/CoinOpFlow.t.sol -vv
```
`test_fork_fullLoop_fakeChallenged_winnerPaidFromContainer` runs the whole loop on a fork, against the real TapeOut contracts (factory, transistors, containers) and the
COIN-OP contracts, with a test cabinet taped out on a fresh processor:
1. A sponsor funds a 100 USDT0 pool into the coin box.
2. Two players commit and reveal honest runs. A third reveals a fabricated high score, which leads the leaderboard.
3. A challenge against an honest chunk fails. The watchtower's challenge re-runs the fake's final chunk with `step()`.
   The verdict is `WrongScore`: the claim is struck out, and its bond goes to the watchtower.
4. After the challenge window, `finalize` pays out of the container:
   - 1st place gets 50 USDT0 and 2nd place gets 25. The fake gets nothing.
   - The creator split (10) and the platform split (5) are paid.
   - The unfilled 3rd prize goes back to the sponsor.

   The coin box ends at 0.

The other tests in the suite check simulator parity on the real chip and print measured gas.

**6. Run the arcade locally**
```bash
pnpm -C web dev                                 # http://localhost:5173, reads the same mainnet contracts
```

Every number COIN-OP publishes comes from the chain or from a script in this repo. Free play is not on chain, so it
is never counted.

## On mainnet
X Layer, chain 196. Every transaction, with block and gas, is listed in [docs/DEPLOYMENTS.md](docs/DEPLOYMENTS.md).

| What | Address / id |
|---|---|
| COIN-OP processor (TapeOut CPU #441; circuits are ERC-721) | `0xf51fb89babe6280b6a6Dc698e38B34909076DC2E` |
| Transistors (ERC-1155: NAND = 0, LATCH = 1) | `0xD1b8565b5A326A15B122976978502EB57a568EF9` |
| Circuit #3 **CARRY** (250 NAND, 27 LATCH) | tapeout `0x00ea35af…cfd7` |
| Circuit #4 **BIT RAIN** (449 NAND, 70 LATCH) | tapeout `0x526008c9…361d` |
| Circuits #1 counter4 and #2 lfsr16 (early test circuits; #1 holds the lobby site) | |
| TournamentHub | `0x5751d48dBdda49bAC6360f14186842E77B5D3Fd5` |
| CabinetEngine | `0xbC719517ee2093c1486C4e0D0De38A88467426aF` |
| ReplayVerifier | `0x769ce8134685757d59621Cd5a9c52163aBE8bB12` |
| ChallengeRelay (TapeSend; no owner, no funds) | `0xda55eb83a9801Cb29E4b33277990D9C408FaEc35` |
| Coin box, cabinet 1 (BIT RAIN) | `0x2f9378D82Ac8f92cf53fcDd2D191B667fE240F1f` |
| Coin box, cabinet 2 (CARRY) | `0xD3e0ff8C59C13Bc9dEe7192eDD499e064D6134BD` |
| Lobby container (hosts the site; sends TapeSend messages) | `0x996907b94e58d33C469Fc6ac572C0a212D06b507` |

## How COIN-OP uses TapeOut
| TapeOut piece | Used for |
|---|---|
| **Processor + transistors** (`createCPU`, `mint`, `tapeout`) | our own CPU; every game is a circuit NFT on it |
| **`step()` / `eval()`** | verification: the chip re-runs disputed play |
| **Containers (ERC-6551)** | one coin box per cabinet, holding its prize pools |
| **DeWEB** (SiteRegistry, DomainBinding) | the whole site is stored on X Layer and served at `1.2.441.tape` |
| **TapeSend** | ghost challenges between players; the watchtower sends a payout receipt after settlement |
| **Verilog → Yosys/ABC → cells** | our compiler from RTL to TapeOut netlists ([docs/COMPILER.md](docs/COMPILER.md)) |

## Business model
- **Sponsored tournaments.** Brands, projects and communities fund prize pools in USDT0. A sponsor gets a tournament
  on a cabinet and a report of what the chain says happened. Season 0 is funded by the COIN-OP team.
- **Fees.** The hub carries a platform fee and a creator fee for each tournament (`platformBps`, `creatorBps`).
  Season 0 sets both to 0. The fork test in [step 5](#reproduce-it) pays both splits.
- **Creators.** Creators tape out and list their own cabinets, and the creator fee on tournaments run on their
  cabinet pays them.
- **Next:** paid-entry skill pools (disabled in v0: `PaidPoolsNotInV0`), more cabinets and a creator studio.

## Repository
| Path | What |
|---|---|
| [contracts/](contracts/) | Foundry: TournamentHub, CabinetEngine, ReplayVerifier, ChallengeRelay |
| [circuits/](circuits/) | Verilog sources and behavioural models for CARRY and BIT RAIN |
| [compiler/](compiler/) | Verilog → TapeOut netlist (Yosys/ABC as WebAssembly, then our cell mapper) |
| [sim/](sim/) | reference simulator, bit-exact with the chain |
| [web/](web/) | the arcade: Vite + React static site, EN/中文, deployed to DeWEB |
| [watchtower/](watchtower/) | `coinop` CLI (verify, challenge, finalize, settle) and the TapeSend relay |
| [scripts/](scripts/) | DeWEB publishing and gas measurement |
| [deployments/](deployments/) | raw transaction logs (site publish) |
| [brand/](brand/) | profile assets, launch reel and thread cards (rebuilt by [brand/reel](brand/reel)) |
| [docs/](docs/) | technical documentation ([index](docs/README.md)) |

## Build and test
Last run on 2026-12-06 from a fresh clone of this repository. Everything passed:

| Suite | Command | Tests |
|---|---|---|
| web, watchtower, compiler, sim | `pnpm test` (about 2.5 min) | 224 + 119 + 49 + 28 |
| contracts, unit and invariant | `forge test --no-match-path "test/fork/*"` in `contracts/` (about 5 min) | 65 |
| contracts, mainnet fork (full loop) | `forge test --fork-url https://rpc.xlayer.tech --match-path test/fork/CoinOpFlow.t.sol` | 5 |

**Hosting.** The site needs no server, because it lives on DeWEB. The watchtower and the TapeSend relay run on
Railway ([docs/WATCHTOWER.md](docs/WATCHTOWER.md#hosting)), and their status page is
https://watchtower-production-4c9ee657.up.railway.app/.

## Documentation
| Doc | What it covers |
|---|---|
| [CAB1.md](docs/CAB1.md) | the CAB-1 cabinet I/O standard every game follows |
| [CABINETS.md](docs/CABINETS.md) | CARRY and BIT RAIN: rules, gate counts, how the numbers were measured |
| [NETLIST.md](docs/NETLIST.md) | TapeOut netlist format and evaluation semantics, and simulator parity evidence |
| [COMPILER.md](docs/COMPILER.md) | the Verilog → netlist compiler and its parity checks |
| [CONTRACTS.md](docs/CONTRACTS.md) | contract design, storage, invariants and gas |
| [WATCHTOWER.md](docs/WATCHTOWER.md) | the verifier and keeper, failure modes, hosting |
| [TAPESEND.md](docs/TAPESEND.md) | ghost challenges and payout receipts over TapeSend |
| [SECURITY.md](docs/SECURITY.md) | trust model, risks, Slither triage, pre-launch review |
| [DEPLOYMENTS.md](docs/DEPLOYMENTS.md) | every mainnet address and transaction |
| [DEPLOY.md](docs/DEPLOY.md) | the deployment and DeWEB publishing runbook |
| [RESEARCH.md](docs/RESEARCH.md) · [S4.md](docs/S4.md) | X Layer and TapeOut facts checked on chain, and container/DeWEB/TapeSend fork tests |

## Built during the event
Everything in this repository was written during the hackathon:
- The first commit is from 2026-11-16: the scaffold, then the netlist decoder and the simulator.
- The processor and circuits were taped out on mainnet from 2026-11-22.
- The contracts went live on 2026-12-05, and Season 0 began on 2026-12-06.

The full history is in git.

## Risks
**The COIN-OP contracts and the TapeOut integrations are unaudited.** Tests, simulator parity and our own pre-launch
review (2026-12-05) are not a security audit, so prize pools are kept small.
- **Upgradeable infrastructure.** The owners of the upstream factory, container, site and messaging contracts can
  upgrade them, and prize promotions may lose funds.
- **Optimistic settlement.** A false score that nobody challenges before the challenge deadline is paid. Our
  watchtower challenges automatically, and anyone can challenge through the public verifier.
- **Human play is not proven.** One person can use several wallets. Verification proves that a run is genuine, not
  that a human played it.
- **Commit-slot fills.** Someone with many wallets can fill a tournament's 5,000 commit slots and lock out late
  players. Players already in still compete, and no funds are lost.
- **Sponsoring is open.** The watchtower guards tournaments whose player bond covers a challenge's gas (0.001 OKB,
  which is the bond the Sponsor page uses).

Details are in [docs/SECURITY.md](docs/SECURITY.md).

## License
[MIT](LICENSE)

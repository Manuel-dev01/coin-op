<p align="center">
  <img src="brand/coinop-header-1500x500.png" alt="COIN-OP: every machine is a chip" width="100%">
</p>

<p align="center">
  <b>English</b> · <a href="README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <a href="https://1-2-441.tapekit.org/"><img alt="Live on mainnet" src="https://img.shields.io/badge/live-1--2--441.tapekit.org-ffb547"></a>
  <a href="docs/DEPLOYMENTS.md"><img alt="X Layer mainnet, chain 196" src="https://img.shields.io/badge/X%20Layer-mainnet%20%C2%B7%20chain%20196-000000"></a>
  <a href="https://1-2-441.tapekit.org/"><img alt="DeWEB 1.2.441.tape" src="https://img.shields.io/badge/DeWEB-1.2.441.tape-6e56cf"></a>
  <a href="#engineering-proof"><img alt="Tests" src="https://img.shields.io/badge/tests-490%20passing-2ea44f"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue"></a>
  <a href="https://x.com/coinop_tape"><img alt="X @coinop_tape" src="https://img.shields.io/badge/%F0%9D%95%8F-%40coinop__tape-000000"></a>
</p>

# COIN-OP

**Every game in this arcade is a chip.** Each game's complete logic, from its rules and score to its lives and its
8×8 screen, is a circuit of NAND gates and latches: compiled from Verilog, taped out with TapeOut on X Layer.
**There is no game server and no trusted scoreboard:** before a prize leaves the cabinet's own ERC-6551 coin box, any
score can be replayed gate by gate on chain with `processor.step()`.

<p align="center">
  <a href="https://1-2-441.tapekit.org/"><b>▶ Play live on mainnet</b></a> ·
  <a href="https://1-2-441.tapekit.org/#/proof"><b>Verify the chips on chain</b></a> ·
  <a href="https://watchtower-production-4c9ee657.up.railway.app/"><b>Watchtower live status</b></a> ·
  <a href="docs/README.md"><b>Architecture docs</b></a>
</p>

### 60-second walkthrough (no code, no wallet)
1. **Play.** Open https://1-2-441.tapekit.org/ and play BIT RAIN (← → to catch data bits, dodge glitch pairs). The
   browser runs a simulator that is bit-exact with the chip. Scroll the home page to look inside the machine: the
   screen is the chip's output pins, and your presses are its inputs.
2. **Verify.** Open [Proof](https://1-2-441.tapekit.org/#/proof), pick BIT RAIN #4 and press *Run verification*. Your
   browser downloads the netlist from the processor, rebuilds all 519 cells, runs random `step()` calls locally and
   on chain, and shows **MATCH** (about 20 s on the public RPC).
3. **Follow the money.** Open [Tournaments](https://1-2-441.tapekit.org/#/tournaments): each prize pool sits in the
   cabinet's own coin box, an ERC-6551 container whose USDT0 balance you can check in any X Layer explorer.
4. **Watch the referee.** The [watchtower status page](https://watchtower-production-4c9ee657.up.railway.app/)
   re-runs every revealed claim, 24/7. A fake gets challenged, and the chip re-runs the disputed ticks on chain.

Built for **X Layer TapeOut Accelerate** (Oct 16 – Dec 7 2026). The site is in English and Chinese and works in the
OKX Wallet in-app browser.

## Contents
- [Why](#why)
- [Architecture](#architecture)
- [How COIN-OP uses TapeOut](#how-coin-op-uses-tapeout)
- [Engineering proof](#engineering-proof)
- [Reproduce it](#reproduce-it)
- [On mainnet](#on-mainnet)
- [Business model and creators](#business-model-and-creators)
- [Repository](#repository)
- [Built during the event](#built-during-the-event)
- [Risks and security](#risks-and-security)
- [License](#license)

## Why
Online prize games run on trust: clients get modded, scores get faked, a server decides who wins, and prizes
sometimes never arrive.

COIN-OP removes the game server. A game is a chip on X Layer, and a score is a seed plus the buttons pressed each
tick, so anyone can replay it on that chip. A fake score can be struck out on chain by anyone. The prize money sits
in the cabinet's own container, and only the engine contract can move it, to verified results.

## Architecture
```mermaid
flowchart TB
  subgraph BUILD["Build time"]
    V["Verilog cabinet<br/>circuits/*.v"] --> C["Compiler<br/>Yosys/ABC as WebAssembly<br/>+ TapeOut cell mapper"]
    C --> N["Netlist bytes<br/>NAND + LATCH cells"]
    N -->|"tapeout()"| P["COIN-OP processor, CPU #441<br/>circuits are ERC-721<br/>#3 CARRY · #4 BIT RAIN"]
  end
  subgraph PLAY["Play and settle"]
    S["Browser simulator<br/>bit-exact with step()"] -->|"commit: hash + bond"| H["TournamentHub<br/>commit–reveal"]
    H -->|"reveal: seed + inputs"| W["Watchtower, 24/7<br/>re-runs every claim"]
    W -->|"challenge a fake"| R["ReplayVerifier<br/>processor.step() on one 30-tick chunk"]
    R -->|"WrongScore: claim struck out"| H
    H -->|"finalize: prize legs"| E["CabinetEngine"]
    E -->|"pays from"| B["Coin box<br/>ERC-6551 container"]
    B -->|"USDT0"| WIN["Winners"]
    E -.->|"TapeSend receipt"| WIN
  end
  P -. "netlist" .-> S
  P -. "step()" .-> R
  D["DeWEB · 1.2.441.tape<br/>the site, stored on X Layer"] -.-> S
```

**How a tournament runs**
1. **Play** free in the browser. The simulator is bit-exact with the chip, so a run that scores here scores on chain.
2. **Commit** a hash of the run with a small bond (0.001 OKB). Scores stay hidden until entries close, so nobody can
   copy or extend a run.
3. **Reveal** the seed and inputs after the close. The watchtower re-runs every claim.
4. **Challenge.** For 30 minutes, anyone can dispute a claim. `ReplayVerifier` re-runs the disputed 30-tick chunk
   gate by gate with the processor's own `step()`. A fake is struck out and its bond goes to the challenger.
5. **Finalize.** `TournamentHub` ranks the surviving claims, and `CabinetEngine` pays the prizes in one batch from the
   cabinet's coin box. Unawarded prizes go back to the sponsor. The relay sends each winner a TapeSend receipt.

## How COIN-OP uses TapeOut
| TapeOut primitive | What we built on it | Docs |
|---|---|---|
| **Processor + transistors** (`createCPU`, `mint`) | Our own processor, CPU #441 (`0xf51f…DC2E`), with its own NAND and LATCH transistors (ERC-1155) | [DEPLOYMENTS](docs/DEPLOYMENTS.md) |
| **Tape-out → circuit NFTs** (ERC-721) | Two original cabinets on our **CAB-1** I/O standard: **BIT RAIN** #4 (449 NAND + 70 LATCH = 519 cells) and **CARRY** #3 (250 NAND + 27 LATCH = 277 cells) | [CAB1](docs/CAB1.md), [CABINETS](docs/CABINETS.md) |
| **`step()` / `eval()`** | `ReplayVerifier` re-runs a disputed chunk on chain. A TypeScript simulator (`sim/`) is bit-exact with `step()`, and the Proof page checks it live against the chain | [CONTRACTS](docs/CONTRACTS.md), [NETLIST](docs/NETLIST.md) |
| **Containers** (ERC-6551) | `CabinetEngine` holds each cabinet NFT and opens one coin box per cabinet. A tournament can pay only verified results, and only from its own pool | [CONTRACTS](docs/CONTRACTS.md), [S4](docs/S4.md) |
| **DeWEB** (SiteRegistry, DomainBinding) + **TapeKit** | The whole EN/中文 site is stored on X Layer and served at `1.2.441.tape` | [DEPLOY](docs/DEPLOY.md) |
| **TapeSend** (DeWebHub) | Ghost challenges (the `ChallengeRelay` request board plus a relay) and payout receipts, sent from the lobby container and read by the site's inbox | [TAPESEND](docs/TAPESEND.md) |
| **Verilog → cells** | `compiler/`: Yosys/ABC as WebAssembly plus our cell mapper. It rebuilds circuits #3 and #4 byte for byte, and powers browser tape-out for creators (`#/create`) | [COMPILER](docs/COMPILER.md) |

## Engineering proof
Every suite below passed on 2026-12-06:

| Suite | Command | Tests |
|---|---|---|
| web (site logic, sponsor and creator flows) | `pnpm test` | 224 |
| watchtower (verifier, keeper, relay) | `pnpm test` | 119 |
| compiler (mapper, RTL and model parity, cabinets) | `pnpm test` | 49 |
| sim (netlist decoder, evaluator) | `pnpm test` | 28 |
| contracts, unit and invariant | `forge test --no-match-path "test/fork/*"` in `contracts/` | 65 |
| contracts, mainnet fork: the full loop | `forge test --fork-url https://rpc.xlayer.tech --match-path test/fork/CoinOpFlow.t.sol` | 5 |
| **Total** | | **490** |

The tests that matter most for trust are also one-command checks against mainnet:
- [`rebuild-onchain.ts`](compiler/scripts/rebuild-onchain.ts): our Verilog compiles to the exact netlist bytes on chain.
- [`verify-cabinets.ts`](sim/scripts/verify-cabinets.ts): the simulator matches `processor.step()` bit for bit.
- [`CoinOpFlow.t.sol`](contracts/test/fork/CoinOpFlow.t.sol): a fake score is struck out and the winners are paid from
  the coin box.

## Reproduce it
Every claim in this README can be checked from a fresh clone:
- Steps 1–4 and 6 only read from X Layer mainnet. They need no key, no wallet and no funds, and they send nothing.
- Step 5 runs on a local fork.

**Requirements:** Node 20+, pnpm (`corepack enable` installs the pinned version) and, for step 5 only,
[Foundry](https://book.getfoundry.sh/getting-started/installation). Yosys ships inside the npm dependencies as
WebAssembly, so there is nothing else to install.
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

**2. The browser simulator is bit-exact with the chip** (about a minute). This runs recorded rows and a 60-tick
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
`test_fork_fullLoop_fakeChallenged_winnerPaidFromContainer` runs the whole loop on a fork, against the real TapeOut
contracts (factory, transistors, containers) and the COIN-OP contracts, with a test cabinet taped out on a fresh
processor:
1. A sponsor funds a 100 USDT0 pool into the coin box.
2. Two players commit and reveal honest runs. A third reveals a fabricated high score, which leads the leaderboard.
3. A challenge against an honest chunk fails. The watchtower's challenge re-runs the fake's final chunk with `step()`.
   The verdict is `WrongScore`: the claim is struck out, and its bond goes to the watchtower.
4. After the challenge window, `finalize` pays out of the container: 1st place 50 USDT0, 2nd place 25, the creator
   split 10 and the platform split 5. The unfilled 3rd prize goes back to the sponsor, and the coin box ends at 0.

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

## Business model and creators
- **Sponsored tournaments.** Brands, projects and communities fund prize pools in USDT0, from their own wallet on the
  [Sponsor](https://1-2-441.tapekit.org/#/sponsor) page. A sponsor gets a tournament on a cabinet and a record of what
  the chain says happened. Season 0 is funded by the COIN-OP team.
- **Fees.** Each tournament carries a platform fee and a creator fee (`platformBps`, `creatorBps`). Season 0 sets
  both to 0. The fork test in [step 5](#reproduce-it) pays both splits.
- **Creators.** Anyone can check a cabinet file against CAB-1, play it, tape it out and list it from their own wallet
  on the [Create](https://1-2-441.tapekit.org/#/create) page. The creator fee on every tournament run on their cabinet
  pays them.
- **Next:** Season 1 with ecosystem sponsors and fees switched on, more cabinets, and paid-entry skill pools where
  allowed (disabled in v0 by contract: `PaidPoolsNotInV0`).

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
| [brand/](brand/) | profile assets, launch reel, thread cards and the demo video sources |
| [docs/](docs/) | technical documentation, with a one-minute reading path ([index](docs/README.md)) |

**Hosting.** The site needs no server, because it lives on DeWEB. The watchtower and the TapeSend relay run on
Railway ([docs/WATCHTOWER.md](docs/WATCHTOWER.md#hosting)).

## Built during the event
Everything in this repository was written during the hackathon:
- The first commit is from 2026-11-16: the scaffold, then the netlist decoder and the simulator.
- The processor and circuits were taped out on mainnet from 2026-11-22.
- The site went live on DeWEB on 2026-11-29.
- The contracts went live on 2026-12-05, and Season 0 began on 2026-12-06.

The full history is in git.

## Risks and security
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
- **Single-key admin.** The contracts' admin is one wallet today. It cannot move pools, claims, bonds or cabinets;
  moving it to a multisig is planned.

The trust model, Slither triage and pre-launch checklist are in [docs/SECURITY.md](docs/SECURITY.md).

## License
[MIT](LICENSE)

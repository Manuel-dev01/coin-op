# COIN-OP: every machine is a chip

**An arcade on X Layer where every game is a TapeOut circuit, and the chip itself checks every winning score before
it pays.**

▶ **Play:** https://1-2-441.tapekit.org/ (on-chain name `1.2.441.tape`; works in the OKX Wallet in-app browser) ·
EN / 中文 · 𝕏 [@coinop_tape](https://x.com/coinop_tape)

Built for **X Layer TapeOut Accelerate** (Build X Series), Oct 16 – Dec 7 2026.

---

## What it is
Each game's complete logic, from its rules and score to lives and the 8×8 display, is a sequential circuit of NAND
gates and latches. The circuit is taped out on our own TapeOut processor on X Layer.
- **Players** play free in the browser on a bit-exact simulator of that circuit, then enter sponsored tournaments.
- **Winning runs** are a seed plus the buttons pressed each tick. Anyone can re-run them on the chip with `step()`.
- **Prizes** sit in each cabinet's own ERC-6551 container (its "coin box"). Only our engine contract can move them,
  and only to verified results.

**Why it matters.** Online prize games run on trust: modded clients, fake scores, servers that decide who wins, prizes
that never arrive. In COIN-OP, there is no game server to trust, and a fake score can be struck out on-chain by anyone.

## How a tournament works
```
 play (browser, bit-exact)  →  commit (hidden hash + small bond)  →  close
   →  reveal (seed + inputs)  →  30-min challenge window  →  finalize  →  pay from the coin box
                                         │
                       watchtower re-runs every claim, 24/7;
                       a dispute re-executes a 30-tick chunk with processor.step()
```
- **Commit–reveal:** scores stay hidden until entries close, so a run can't be copied or extended.
- **Challenge:** anyone can dispute a revealed claim. `ReplayVerifier` re-executes the disputed chunk gate by gate
  on the processor, and a fake claim is struck out and its bond goes to the challenger.
- **Payout:** `TournamentHub` schedules the legs, and `CabinetEngine` pays them out of the cabinet's container.

## Try it
1. Open https://1-2-441.tapekit.org/ and play **BIT RAIN** (← → catch data bits, dodge glitch pairs) or **CARRY**
   (press A when the pulse reaches the gate). Free play needs no wallet.
2. Open a tournament, connect a wallet on X Layer, and commit your best run (free entry; 0.001 OKB bond, credited
   back after finalize if your claim stands).
3. After the close, come back and reveal, in the same browser or from your backup file.
4. After the challenge window, the top scores are paid in USDT0.

Other pages:
- **Proof** (`#/proof`): verify a circuit live against the chain.
- **Sponsor** (`#/sponsor`): fund a tournament from your wallet.
- **Create** (`#/create`): check a cabinet file, play it, tape it out and list it from your wallet.
- **TapeSend ghost challenges:** send a friend your run as a ghost to race.

## Verify it yourself
Nothing here needs a key, and nothing is sent.
```bash
pnpm install
pnpm -C watchtower coinop verify <claimId>          # re-run a claim on the simulator and on chain (0 = verified, 1 = fraud)
pnpm -C sim exec tsx scripts/verify-cabinets.ts     # netlist, circuit info and chained step() ticks vs the simulator
pnpm -C web exec tsx scripts/verify-live.ts         # the Proof page's check, from the command line
pnpm -C web exec tsx scripts/metrics.ts             # season numbers, read only from chain (with the block)
```
Every number COIN-OP publishes comes from the chain or from a script in this repo. Free play is not on chain, so it
is never counted.

## On X Layer mainnet (chain 196)
| What | Address / id |
|---|---|
| COIN-OP processor (TapeOut CPU #441, circuits are ERC-721) | `0xf51fb89babe6280b6a6Dc698e38B34909076DC2E` |
| Transistors (ERC-1155: NAND = 0, LATCH = 1) | `0xD1b8565b5A326A15B122976978502EB57a568EF9` |
| Circuit #3 **CARRY**: 250 NAND, 27 LATCH | tapeout `0x00ea35af…cfd7` |
| Circuit #4 **BIT RAIN**: 449 NAND, 70 LATCH | tapeout `0x526008c9…361d` |
| Circuits #1 counter4, #2 lfsr16 (spike circuits; #1 is the lobby site's container) | |
| TournamentHub | `0x5751d48dBdda49bAC6360f14186842E77B5D3Fd5` |
| CabinetEngine | `0xbC719517ee2093c1486C4e0D0De38A88467426aF` |
| ReplayVerifier | `0x769ce8134685757d59621Cd5a9c52163aBE8bB12` |
| ChallengeRelay (TapeSend; no owner, no funds) | `0xda55eb83a9801Cb29E4b33277990D9C408FaEc35` |
| Coin box, cabinet 1 (BIT RAIN) | `0x2f9378D82Ac8f92cf53fcDd2D191B667fE240F1f` |
| Coin box, cabinet 2 (CARRY) | `0xD3e0ff8C59C13Bc9dEe7192eDD499e064D6134BD` |
| Lobby container (hosts the site; sends TapeSend messages) | `0x996907b94e58d33C469Fc6ac572C0a212D06b507` |

Every deployment transaction, with block and gas, is in [docs/STATUS.md](docs/STATUS.md) ("Deployed"). The web app
reads its addresses from [web/src/config/deployments.ts](web/src/config/deployments.ts).

## How COIN-OP uses TapeOut
| TapeOut piece | Used for |
|---|---|
| **Processor + transistors** (`createCPU`, `mint`, `tapeout`) | our own CPU; every game is a circuit NFT on it |
| **`step()` / `eval()`** | verification: the chip re-runs disputed play |
| **Containers (ERC-6551)** | one coin box per cabinet, holding its prize pools |
| **DeWEB** (SiteRegistry, DomainBinding) | the whole site is stored on X Layer and served at `1.2.441.tape` |
| **TapeSend** | ghost challenges between players; the watchtower sends a payout receipt after settlement |
| **Verilog → Yosys/ABC → cells** | our compiler from RTL to TapeOut netlists ([compiler/](compiler/), [docs/COMPILER.md](docs/COMPILER.md)) |

## Business model
- **Sponsored tournaments.** Brands, projects and communities fund prize pools in USDT0. A sponsor gets a
  tournament on a cabinet and a report of what the chain says happened. Season 0 is funded by the COIN-OP team.
- **Fees.** The hub carries a platform fee and a creator fee per tournament (`platformBps`, `creatorBps`). Season 0
  sets both to 0.
- **Creators** tape out and list their own cabinets. A creator fee on tournaments run on their cabinet pays them.
- **Later:** paid-entry skill pools (disabled in v0: `PaidPoolsNotInV0`), more cabinets, a creator studio.

## Repository
| Path | What |
|---|---|
| [contracts/](contracts/) | Foundry: TournamentHub, CabinetEngine, ReplayVerifier, ChallengeRelay ([docs/CONTRACTS.md](docs/CONTRACTS.md)) |
| [circuits/](circuits/) | Verilog sources and models for CARRY and BIT RAIN ([docs/CABINETS.md](docs/CABINETS.md), [docs/CAB1.md](docs/CAB1.md)) |
| [compiler/](compiler/) | Verilog → TapeOut netlist |
| [sim/](sim/) | reference simulator, bit-exact with the chain ([docs/NETLIST.md](docs/NETLIST.md)) |
| [web/](web/) | the arcade: Vite + React static site, EN/中文, deployed to DeWEB |
| [watchtower/](watchtower/) | `coinop` CLI: verify, challenge, finalize, settle; TapeSend relay ([docs/WATCHTOWER.md](docs/WATCHTOWER.md)) |
| [brand/](brand/) | X profile assets, launch reel and thread cards (rebuilt by [brand/reel](brand/reel)) |
| [docs/](docs/) | spec, research, security, hosting and the status log |

**Build and test.** Run `pnpm install`, then `pnpm test`. Last run (2026-12-06), all passing:
- web: 224 tests
- watchtower: 119
- compiler: 49
- sim: 28
- contracts: 65 (`forge test --no-match-path "test/fork/*"`; fork tests run against `https://rpc.xlayer.tech`)

**Hosting.** The site needs no server: it is on DeWEB. The watchtower and the TapeSend relay run on Railway
([docs/HOSTING.md](docs/HOSTING.md)). Their status page is
https://watchtower-production-4c9ee657.up.railway.app/.

## Built during the event
Everything in this repository was written during the hackathon. The first commit is 2026-11-16 (scaffold, then the
netlist decoder and simulator), and the processor and circuits were taped out on mainnet from 2026-11-22. The
history is in git and in [docs/STATUS.md](docs/STATUS.md).

## Risks (please read)
**The COIN-OP contracts and TapeOut integrations are unaudited.** Tests, simulator parity and our own pre-launch
review (2026-12-05) are not a security audit. Prize pools are kept small.
- **Upgradeable infrastructure.** Upstream factory, container, site and messaging contracts can be upgraded by their
  owners, and prize promotions may lose funds.
- **Optimistic settlement.** A false score that nobody challenges before the challenge deadline is paid. Our
  watchtower challenges automatically, and anyone can challenge with the public verifier.
- **Human play is not proven.** One person can use several wallets. Verification proves a run is genuine, not that
  a human played it.
- **Commit-slot fills.** Someone with many wallets can fill a tournament's 5,000 commit slots and lock out late
  players. Players already in still compete, and no funds are lost.
- **Sponsoring is open.** The watchtower guards tournaments whose player bond covers a challenge's gas (0.001 OKB,
  the bond the Sponsor page uses).

Details: [docs/SECURITY.md](docs/SECURITY.md) · verified chain facts: [docs/RESEARCH.md](docs/RESEARCH.md).

---
*Working on this repo with a coding agent? Start from [CLAUDE.md](CLAUDE.md) and [MASTER_PROMPT.md](MASTER_PROMPT.md).*

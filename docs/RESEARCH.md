# Research: verified facts (2026-11-16)

Anything marked **TBC** has not been verified yet and is assigned to a spike in SPEC.md §9.

## 1. Hackathon
- **Window:** Oct 16 2026 – Dec 7 2026, 23:59 UTC. The event page calls the deadline "provisional". There is an offline Demo Day for shortlisted teams; date and city not announced.
- **Prizes:** 1st 20,000 USDT (1) · 2nd 10,000 (5) · 3rd 6,000 (5). Paid in stages against milestones. Winners need a self-custodial wallet and must pass eligibility/KYC checks (18+). Winners also get X Layer PR support.
- **Criteria:**
  - User value and commercial potential
  - Innovation
  - Ecosystem integration (DeWEB, FabX, TapeCode, TapeKit, TapeSend)
  - Product readiness and UX
  - Demo video ≤3 min
- **Submission requires:**
  - A description covering product, target users and how to reach them, revenue model, and why users pay and stay.
  - The processor address and circuit IDs.
  - An access link.
  - The TapeOut features used.
  - A statement of what was built during the event.
- **FAQ:**
  - Not everything has to be a circuit.
  - We don't need our own processor (we will create one anyway).
  - Revenue is not required yet.
  - X Layer is mandatory.

## 2. TapeOut protocol (whitepaper, tapeout.net)
- **Transistor:** an ERC-1155 token, NAND or LATCH. A LATCH holds 1 bit and updates on every tick.
- **Circuit:** an ERC-721 NFT. Its netlist is on-chain data (a "defined byte format"), not code.
- **Tape-out:** burns one transistor per gate and mints the circuit NFT. The canvas simulates in the browser for free before you commit.
- **Factory:** anyone can deploy a processor ("CPU") with a fixed transistor supply. Every clone has identical bytecode, so circuits on any processor can call each other through REF.
- **Evaluation:** `eval` is a free view call that anyone can make, or that any contract can embed. A circuit cannot call out and has no writable state, so it is safe to run a stranger's logic.
- **Freeze:** processors have been frozen since 2026-10-22 (the beacons have no owner). The factory is still upgradeable.
- **Founder:** Blonskr (a teenager). First processor: "Behemoth", a 4004-class CPU on BNB Chain clocked at 2.22 Hz.

## 3. Measured on X Layer mainnet (reproduce with `scripts/measure-gas.sh`)
- **Latest block** 76,070,121: gasLimit **210,000,000**, baseFee **20,000,000 wei (0.02 gwei)**.
- **Cerebr processor** (circuits contract) `0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF`: a beacon proxy, 295 bytes.
  - Beacon `0xf70d1ed4f62CF3780157B0b421b7E2F45bD0991C` → implementation `0x977f217887E085D298Cb3819cDAD5A0ee35F29B2` (12,562 bytes).
- **Implementation selectors** (from its bytecode):
  - Matched: `eval(uint256,bytes)` 0x934d06ea · `step(uint256,bytes,bytes)` 0xe8281a1a · `netlist(uint256)` 0x3fc4be56 · `nextId()` 0x61b8ce8c · `transistors()` 0x6fbd1719.
  - Standard: ERC-721, ERC-165, name/symbol/tokenURI, `factory()` 0xc45a0155.
  - **Unresolved (TBC in S2):** 0x084d60f1 0x2d2c5565 0x36e07b61 0x7bd3ac1d 0x8f15b414 0xadfb2b69 0xd113b95c. Candidates include `tapeout(...)`, per-circuit metadata (nIn/nOut/gate counts), naming and REF helpers.
- **Gas:**

  | Circuit | Call | Result | Gas |
  |---|---|---|---|
  | #16, 4,130-byte netlist (≈590 cells) | `eval(16, 0x000000)` | `0x1000` | **1,405,707** (≈2.3k per gate) |
  | #12, 437 bytes (62 cells, 11 REF) | `eval` | — | **533,080** |
  | #14, 127 bytes (18 cells, has LATCH) | `eval` | revert "has latch: use step" | — |
  | #14 | `step(14, 0x00, 0x01)` | `(0x01, 0x00)` | **91,804** |

  The order of the two values `step` returns (new state vs outputs) is TBC in S1.
- **Netlist format** (Cerebr and Hardline READMEs):
  - Cells are 7 bytes: `opcode | u24 | u24`.
  - NAND opcode: presumably `00` (TBC in S1).
  - `LATCH` = `01 · d:u24`.
  - `REF` = `02 · cpu:address · id:u64 · nIn:u8 · nOut:u8 · inputs`.
  - IO is bit-packed, LSB first.
  - Wire numbering, input wires, how output wires are selected, and evaluation order are TBC in S1.

## 4. Ecosystem contracts (X Layer and Base share addresses)
| Contract | Address |
|---|---|
| Processor factory | `0x1f09DAeFA827f02CBb40967cc91b259763760761` |
| Container opener (ERC-6551; `open()`, `accountOf()`) | `0x536adD8F30f03b69f6fbF29d425A816A0dC50106` |
| Circuit market | `0xd89f358c48a7B632c9845af2a02A32eB90DD75DB` |
| DeWEB SiteRegistry (proxy) | `0xd6EFb7adCc9c83dC4924Ad56f6a8E4e969b9ADB6` |
| DeWEB DomainBinding (proxy) | `0x68809Fd2fb343aA57D0aeB7f33Defe477c9666f9` |
| TapeSend DeWebHub | UUPS proxy, same address on every chain. **Address TBC** (TapeKit `send/contracts`) |
| Drops contract (TapeOut's published bytecode, deployed ownerless by Cerebr) | `0xf037a5543f19619a2291009ae1542b71d50ff9b9` |
| USDT0 on X Layer | **TBC** (look up on the OKX explorer) |

- **Factory call shape** (from Cerebr): `createCPU(name, symbol, story, supply, unitPrice)`, e.g. 1,000,000 transistors at 0.00001 OKB. Exact types TBC. arcade-chips used 0.00000001 OKB per unit.
- **DeWEB names:** `<#ID>.2.<processor>.tape` (area code 2 = X Layer). The TapeKit Service Worker gateway serves `https://<id>-<proc>.tapekit.org/` for BSC; the **X Layer hostname format is TBC**. Sites need a paid activation (status `unpaid` otherwise).
- **Container ownership:** the container is the ERC-6551 account of a circuit NFT, controlled by whoever holds the NFT. The `execute` signature is TBC in S4.

## 5. Ecosystem tools
- **DeWEB / TapeKit:** sites live on-chain inside containers. TapeKit is the browser kernel and gateway; it checks every file's length and SHA-256 against two independent nodes. Repo: https://github.com/TapeOutProtocol/TapeKit (see SPEC.md, GUIDE.md, App. B interfaces).
- **TapeSend:** the DeWEB messaging layer. E2E encrypted, on-chain inbox and outbox, `@tapekit/send`, clients for web, desktop and mobile. Reported live on X Layer since 2026-09-19.
- **TapeCode:** text → DeWEB app (launched 2026-10-10).
- **FabX (fabx.tech):** the X Layer community miner.
  - 100 tasks, about 6,977 active miners, 7,200 $FAB/day (99% to verified miners).
  - Hashrate = (burn basis + design premium) × processor weight.
  - **Miners tied to a popular DeWEB get higher weight.** Staking BEM/OKB adds a boost.
  - FabX's genesis transistors are reportedly sold out. Irrelevant to us, since we run our own processor.
- **BEM PoD (BNB Chain):** 21M cap, 7,200/day; 20,780 rigs (20,132 verified); 552,713 minted (2026-11-16).
- **OKX Onchain OS (2026):** Wallet API, DEX routing (500+ DEXs), x402 payments with zero gas on X Layer, Agentic Wallet, Agent Payments Protocol (Apr 29) with Payment SDK.

## 6. Competitor landscape (about 80 public repos, Aug–Nov 2026)
| Cluster | Count | Examples |
|---|---|---|
| Agent and policy circuits | ~14 | leolabs-agent-firewall, CircuitGuard Capsule, fusebox, latch, TapeSafe |
| Circuit-AI games | ~14 | NAND Arena, EmberWorld, tapeouttank, NullState, X Arena, arcade-chips, TapeLife |
| Dev tools | ~14 | Forgeout, tapeout-compiler, Hardline, CircuitDesk, TapeProof |
| Escrow and jobs | ~9 | Lathe, TapeLock, latchwork, Gavelock, TapeAPI |
| Launch and tax circuits | 6 | — |
| Randomness | 5 | — |
| Neural | 4 | Cerebr, AlephTape |
| Education | 3 | — |

**Closest to us, and how we differ:**
- **arcade-chips:** a payout circuit (94 NAND) plus an internal vault trial. Its demo points can't be redeemed.
- **tapeouttank:** circuits play as AI tanks.
- **EmberWorld:** circuits are tactical AI. It was featured at Demo Day #1.
- **NAND Arena:** circuits are bots refereed on-chain.

**None of them makes the game itself the chip, with replay-verified payouts from a machine-owned coin box.**

**Projects to beat:**
- **Cerebr:** neural compiler, own processor, every primitive used, 7-view bilingual dApp, video.
- **NAND Arena:** live on mainnet.
- **EmberWorld:** polish.
- **Forgeout:** real FabX data.
- **AlephTape:** ZK coprocessor live.

## 7. Open questions for the organizers (Telegram)
1. Demo Day date and city? Is remote presentation possible? (visa lead time)
2. Are sponsor-funded prize tournaments, and opt-in paid skill pools, acceptable?
3. FabX DeWEB acceleration: how is traffic measured, how do miners tie to a site, and can a project register?
4. DeWEB on X Layer: activation fee, maximum site size, gateway hostname for area code 2?
5. TapeSend on X Layer: DeWebHub address; endpoints for EOAs versus containers?
6. Official ABI or SDK docs for `createCPU` / `mint` / `tapeout`?
7. Is Dec 7 final?

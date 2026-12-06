# Research: verified facts (2026-11-16)

These are facts about X Layer and TapeOut that were checked on chain before the build. Anything marked **TBC** was
not verified at the time of writing.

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

  `step` returns **(newState, outputs)**, confirmed in S1. See docs/NETLIST.md.

### 3a. Resolved in S1 (2026-11-16, block ≈76,076,125)
- **Remaining processor selectors** (each hashes to the selector, and the read functions were called on mainnet):

  | Selector | Function | Value on Cerebr's processor |
  |---|---|---|
  | `0x084d60f1` | `circuitInfo(uint256)` | `(nIn, nOut, nState, gateCount)`; gateCount is flattened |
  | `0x7bd3ac1d` | `tapeout(bytes,uint32,uint32)` payable | — |
  | `0xadfb2b69` | `TAPEOUT_FEE()` | 1.3e15 wei = **0.0013 OKB** |
  | `0x2d2c5565` | `TREASURY()` | `0xEBeceDeA36e598b64E17f8d519EB77441C539F76` |
  | `0x36e07b61` | `transistorsContract()` | `0x84b5a5c6fE305319458113b87c09a2A241427D2D` |
  | `0x8f15b414` | `initialize(string,string,address,address)` | — |
  | `0xd113b95c` | `sweepFees()` | — |

- **Factory** `0x1f09…0761`:
  - An ERC-1967 proxy whose implementation is `0x336e9F0F4c3fEe7C8c803377e4DEA00293f4ae2a`. The owner is
    `0xB3D85b42A045c1A88D800CAD0F55d2566a4D3138` and `isSealed() = false`, so it is still upgradeable.
  - `createCPU(string,string,string,uint256,uint256)` (`0x47f9b5fd`) is present.
  - Fees and limits, **all in BEM base units** (BEM `0x60e62Efa9405d6873C5deaBD4E6CC91c25363952`, 8 decimals, pulled with `transferFrom`; corrected 2026-11-21 by the S2 fork run): `deployFee` = 1e7 (0.1 BEM), `protocolFee` = 1e6 (0.01 BEM per mint call), `MAX_MINT_PRICE` = 1e12 (10,000 BEM per
    transistor), `MAX_DEPLOY_FEE` = 1e10, `MAX_PROTOCOL_FEE` = 1e9.
  - `cpuCount` = 425. `circuitBeacon` = `0xf70d…991C`, `transistorBeacon` = `0x1059Ad62cAbB6a6925bb65aA617300556c60A51B`,
    `protocolWallet` = `0x571d447f4f24688eC35Ccf07f1D6993655F6aF15`, `bem` = `0x60e62Efa9405d6873C5deaBD4E6CC91c25363952`.
- **Opener** `0x536a…0106`:
  - Not a proxy. It has `open(address,uint256)` payable, `accountOf(address,uint256)`, `isOpened(address,uint256)`
    and `FEE()`.
  - **`FEE()` = 8e16 wei = 0.08 OKB per container opened.** That is above our 0.05 OKB ask-first threshold. Budget
    0.08 OKB per cabinet container plus the lobby container.
- **Public RPC eth_call gas cap: 50,000,000.** Requests above it are silently clamped. Reproduce with
  `scripts/measure-rpc-cap.sh`.
- **Source of candidate ABIs:** the tapeout.net frontend ABI fragments and netlist module, extracted in Cerebr's repo
  (`sdk/reference/`, MIT). We treat them as hypotheses until confirmed on-chain.
- **Netlist format.** Superseded by docs/NETLIST.md: LATCH is 4 bytes, there is no header, and the u24 fields
  are big-endian. Original notes (Cerebr and Hardline READMEs):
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
| TapeSend DeWebHub | `0xe61A9C7213a6Aa616C246a2B569e555B417b25ee` (UUPS proxy; implementation `0xf6b86f44bD039bACc8D3670971D556202d579261`; see docs/S4.md) |
| Drops contract (TapeOut's published bytecode, deployed ownerless by Cerebr) | `0xf037a5543f19619a2291009ae1542b71d50ff9b9` |
| USDT0 on X Layer | `0x779Ded0c9e1022225f8E0630b35a9b54bE713736` (USD₮0, 6 decimals, proxy; read on-chain 2026-11-22) |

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

## 8. Getting BEM on X Layer (verified 2026-11-21, read-only)
- **The token:** BEM on X Layer, `0x60e62Efa9405d6873C5deaBD4E6CC91c25363952`, is a native LayerZero v2 OFT, not a proxy.
  - Owner `0xB3D85b42A045c1A88D800CAD0F55d2566a4D3138` (the same owner as the TapeOut factory).
  - Its peer on BSC is the OFTAdapter `0xa84b8d3893de6e9922f2b29be1e1b115845f5e72`, which wraps the canonical BSC BEM
    `0x5ce033B2bFCa3Af30b3e8C8457DeaF776A8b695a`.
  - The adapter holds exactly the X Layer supply, so X Layer BEM is fully backed by BEM locked on BSC.
- **Liquidity:** Uniswap v3 BEM/WOKB 1% pool `0x2CcF8aa17F5DF9Fb5D51C9de12135a913fF29f7A`.
  - `factory.getPool` returns it from UniswapV3Factory `0x4B2ab38DBF28D31D467aA8993f6c2585981D6804`.
  - Reserves: about 2,700 BEM and 233 WOKB.
  - QuoterV2 `0xd1b797d92d87b688193a2b976efc8d577d204343`: 0.16 BEM costs 0.02036 OKB.
- **Route the team uses:** swap OKB → BEM in the X Layer / OKX Wallet app, then send to the deployer. Always check the
  contract address, because look-alike "BEM" tokens exist.
- **Risk to disclose:** the OFT owner can reconfigure the bridge peers (README risk section).

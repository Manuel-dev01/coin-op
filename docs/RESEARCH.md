# Verified facts: X Layer and TapeOut

These are the facts about X Layer and TapeOut that COIN-OP is built on. Each was checked on chain before we relied on
it (first pass 2026-11-16; container, DeWEB and TapeSend details in [S4.md](S4.md)). The contract interfaces in
`contracts/src/interfaces/` cite the sections below. Section numbers are kept stable for that reason.

Upgradeable upstream contracts can change after the dates given here. Re-read anything that moves money before
relying on it.

## 1. How to reproduce
- **Gas and selectors (§3):** `scripts/measure-gas.sh` (read-only, no key) and
  `forge test --fork-url https://rpc.xlayer.tech --match-path test/fork/ProcessorSmoke.t.sol` in `contracts/`.
- **RPC call cap (§3a):** `scripts/measure-rpc-cap.sh`.
- **Containers, DeWEB, TapeSend:** the fork tests listed in [S4.md](S4.md).
- **Netlist format and `step()` semantics:** [NETLIST.md](NETLIST.md).

## 2. TapeOut protocol (whitepaper, tapeout.net)
- **Transistor:** an ERC-1155 token, NAND or LATCH. A LATCH holds 1 bit and updates on every tick.
- **Circuit:** an ERC-721 NFT. Its netlist is on-chain data in a fixed byte format, not code.
- **Tape-out:** burns one transistor per gate and mints the circuit NFT.
- **Factory:** anyone can deploy a processor ("CPU") with a fixed transistor supply. Every clone has identical
  bytecode, so circuits on any processor can call each other through REF.
- **Evaluation:** `eval` is a view call that anyone can make or any contract can embed. A circuit cannot call out and
  has no writable state, so running a stranger's logic is safe. Circuits with a LATCH use `step` instead.
- **Freeze:** processors are frozen (their beacons have no owner) since 2026-10-22. The factory is still upgradeable.

## 3. Measured on X Layer mainnet
- **Block 76,070,121:** gasLimit **210,000,000**, baseFee **20,000,000 wei (0.02 gwei)**.
- **Reference processor** (Cerebr's circuits contract) `0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF`: a beacon proxy,
  295 bytes. Beacon `0xf70d1ed4f62CF3780157B0b421b7E2F45bD0991C` → implementation
  `0x977f217887E085D298Cb3819cDAD5A0ee35F29B2` (12,562 bytes).
- **Processor selectors** (found in the implementation bytecode, and each hashes to its signature):
  - `eval(uint256,bytes)` 0x934d06ea · `step(uint256,bytes,bytes)` 0xe8281a1a · `netlist(uint256)` 0x3fc4be56 ·
    `nextId()` 0x61b8ce8c · `transistors()` 0x6fbd1719.
  - Standard: ERC-721, ERC-165, name/symbol/tokenURI, `factory()` 0xc45a0155.
  - The remaining seven are resolved in §3a.
- **Gas:**

  | Circuit | Call | Result | Gas |
  |---|---|---|---|
  | #16, 4,130-byte netlist (≈590 cells) | `eval(16, 0x000000)` | `0x1000` | **1,405,707** (≈2.3k per gate) |
  | #12, 437 bytes (62 cells, 11 REF) | `eval` | — | **533,080** |
  | #14, 127 bytes (18 cells, has LATCH) | `eval` | revert "has latch: use step" | — |
  | #14 | `step(14, 0x00, 0x01)` | `(0x01, 0x00)` | **91,804** |

  `step` returns **(newState, outputs)**. See [NETLIST.md](NETLIST.md).

### 3a. Factory, opener and the rest of the processor ABI (block ≈76,076,125)
- **Remaining processor selectors** (each hashes to the selector; the read functions were called on mainnet):

  | Selector | Function | Value on the reference processor |
  |---|---|---|
  | `0x084d60f1` | `circuitInfo(uint256)` | `(nIn, nOut, nState, gateCount)`; gateCount is flattened |
  | `0x7bd3ac1d` | `tapeout(bytes,uint32,uint32)` payable | — |
  | `0xadfb2b69` | `TAPEOUT_FEE()` | 1.3e15 wei = **0.0013 OKB** |
  | `0x2d2c5565` | `TREASURY()` | `0xEBeceDeA36e598b64E17f8d519EB77441C539F76` |
  | `0x36e07b61` | `transistorsContract()` | `0x84b5a5c6fE305319458113b87c09a2A241427D2D` |
  | `0x8f15b414` | `initialize(string,string,address,address)` | — |
  | `0xd113b95c` | `sweepFees()` | — |

- **Factory** `0x1f09…0761`:
  - An ERC-1967 proxy, implementation `0x336e9F0F4c3fEe7C8c803377e4DEA00293f4ae2a`. The owner is
    `0xB3D85b42A045c1A88D800CAD0F55d2566a4D3138` and `isSealed() = false`, so it is still upgradeable.
  - `createCPU(string,string,string,uint256,uint256)` (`0x47f9b5fd`).
  - Fees and limits are **in BEM base units** (BEM `0x60e62Efa9405d6873C5deaBD4E6CC91c25363952`, 8 decimals, pulled
    with `transferFrom`; confirmed by a fork run on 2026-11-21): `deployFee` = 1e7 (0.1 BEM), `protocolFee` = 1e6
    (0.01 BEM per mint call), `MAX_MINT_PRICE` = 1e12, `MAX_DEPLOY_FEE` = 1e10, `MAX_PROTOCOL_FEE` = 1e9.
  - `circuitBeacon` = `0xf70d…991C`, `transistorBeacon` = `0x1059Ad62cAbB6a6925bb65aA617300556c60A51B`,
    `protocolWallet` = `0x571d447f4f24688eC35Ccf07f1D6993655F6aF15`.
- **Opener** `0x536a…0106`: not a proxy. `open(address,uint256)` payable, `accountOf(address,uint256)`,
  `isOpened(address,uint256)`, `FEE()`. **`FEE()` = 8e16 wei = 0.08 OKB per container.**
- **Public RPC `eth_call` gas cap: 50,000,000.** Requests above it are silently clamped. This is why a disputed claim
  is re-run in 30-tick chunks rather than whole.
- **Netlist format:** documented in [NETLIST.md](NETLIST.md) (no header; NAND 7 bytes, LATCH 4 bytes, big-endian u24
  wire fields; IO bit-packed, LSB first).

## 4. Ecosystem contracts (X Layer)
| Contract | Address |
|---|---|
| Processor factory | `0x1f09DAeFA827f02CBb40967cc91b259763760761` |
| Container opener (ERC-6551; `open()`, `accountOf()`) | `0x536adD8F30f03b69f6fbF29d425A816A0dC50106` |
| Circuit market | `0xd89f358c48a7B632c9845af2a02A32eB90DD75DB` |
| DeWEB SiteRegistry (proxy) | `0xd6EFb7adCc9c83dC4924Ad56f6a8E4e969b9ADB6` |
| DeWEB DomainBinding (proxy) | `0x68809Fd2fb343aA57D0aeB7f33Defe477c9666f9` |
| TapeSend DeWebHub | `0xe61A9C7213a6Aa616C246a2B569e555B417b25ee` (UUPS proxy; implementation `0xf6b86f44bD039bACc8D3670971D556202d579261`; see [S4.md](S4.md)) |
| USDT0 | `0x779Ded0c9e1022225f8E0630b35a9b54bE713736` (USD₮0, 6 decimals, ERC-1967 proxy) |

- **DeWEB names:** `<#ID>.2.<processor number>.tape` (area code 2 = X Layer), served by the TapeKit gateway at
  `https://<#ID>-2-<processor number>.tapekit.org/`. COIN-OP's site is `1.2.441.tape` →
  https://1-2-441.tapekit.org/.
- **Container ownership:** a container is the ERC-6551 account of a circuit NFT, controlled by whoever holds the NFT.
  Behaviour and fees: [S4.md §1](S4.md#1-container-payout).

## 5. Ecosystem tools
- **DeWEB / TapeKit:** sites live on chain inside containers. TapeKit is the browser kernel and gateway; it checks
  every file's length and SHA-256. Repo: https://github.com/TapeOutProtocol/TapeKit (its SPEC.md and GUIDE.md
  describe the interfaces).
- **TapeSend:** the DeWEB messaging layer, with on-chain inboxes and outboxes (`@tapekit/send`). Live on X Layer
  since 2026-09-19.
- **TapeCode:** text → DeWEB app.
- **FabX:** the X Layer community miner. Miners tied to a popular DeWEB site get a higher weight.

## 6. Questions these checks settled
| Question before the build | Answer | Where |
|---|---|---|
| What does `step` return? | `(newState, outputs)` | §3, [NETLIST.md](NETLIST.md) |
| Can a whole game be verified in one call? | No: the RPC caps `eth_call` at 50M gas, so disputes re-run one 30-tick chunk | §3a, [CONTRACTS.md](CONTRACTS.md) |
| Can a contract hold a cabinet and pay from its container? | Yes, through `execute` / `executeBatch`, for a fee per call | [S4.md §1.3](S4.md#13-behaviour-proved-on-the-fork-s4containertest) |
| What does DeWEB activation cost on X Layer? | `monthlyFee() = 0`, so it is free today | [S4.md §2.3](S4.md#23-how-a-site-is-published-proved-by-s4dewebtest) |
| Who can send TapeSend messages "as" a container? | Its holder, calling the hub directly | [S4.md §3.3](S4.md#33-behaviour-proved-on-the-fork-s4tapesendtest) |
| Is the USDT0 address the real token? | Yes, by on-chain metadata (name, symbol, decimals, supply) | [S4.md §1.1](S4.md#11-addresses-all-read-on-chain-checksummed-with-cast-to-check-sum-address) |

## 7. Upgrade risk
The factory, the container beacon, SiteRegistry, DomainBinding, DeWebHub and the BEM bridge (§8) all have owners
who can change them today. COIN-OP discloses this in the README and in [SECURITY.md](SECURITY.md), and keeps prize
pools small.

## 8. Getting BEM on X Layer (verified 2026-11-21, read-only)
BEM pays for transistors on a new processor.
- **The token:** BEM on X Layer, `0x60e62Efa9405d6873C5deaBD4E6CC91c25363952`, is a native LayerZero v2 OFT, not a
  proxy.
  - Owner `0xB3D85b42A045c1A88D800CAD0F55d2566a4D3138` (the same owner as the TapeOut factory).
  - Its peer on BSC is the OFTAdapter `0xa84b8d3893de6e9922f2b29be1e1b115845f5e72`, which wraps the canonical BSC
    BEM `0x5ce033B2bFCa3Af30b3e8C8457DeaF776A8b695a`. The adapter holds exactly the X Layer supply, so X Layer BEM is
    fully backed by BEM locked on BSC.
- **Liquidity:** Uniswap v3 BEM/WOKB 1% pool `0x2CcF8aa17F5DF9Fb5D51C9de12135a913fF29f7A` (UniswapV3Factory
  `0x4B2ab38DBF28D31D467aA8993f6c2585981D6804`).
- **Route:** swap OKB → BEM in the OKX Wallet app. Check the contract address, because look-alike "BEM" tokens exist.
- **Risk:** the OFT owner can reconfigure the bridge peers.

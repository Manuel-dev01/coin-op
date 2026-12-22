# Mainnet deployments (X Layer, chain 196)

This is every COIN-OP deployment and setup transaction on X Layer mainnet. Any X Layer block explorer
will show them. Live season numbers come from
`pnpm -C web exec tsx scripts/metrics.ts`. They are not recorded here.

The app reads these addresses from [web/src/config/deployments.ts](../web/src/config/deployments.ts). Foundry's
records are in [contracts/script/deployments/](../contracts/script/deployments/), and the standard-JSON inputs for
explorer verification are in [contracts/script/verification/](../contracts/script/verification/).

## Processor, circuits, contracts and coin boxes
| What | Address / ID | Tx |
|---|---|---|
| COIN-OP processor (circuits, ERC-721) | `0xf51fb89babe6280b6a6Dc698e38B34909076DC2E` (factory `cpuAt(441)`) | createCPU `0x0ea87abe7406f88325a0f2a9895b00fd17e08924ef6328585d332ba54264acaa` (block 76,586,176, gas 774,019) |
| COIN-OP transistors (ERC-1155; NAND = 0, LATCH = 1) | `0xD1b8565b5A326A15B122976978502EB57a568EF9` | same tx |
| BEM approve(factory, 0.1 BEM) | — | `0xbde59876825d07c431af50e53d05fa1ad0c716a645cba2faf10eed8fa0aa5797` (block 76,586,164, gas 46,393) |
| BEM approve(transistors, 0.0224 BEM) | — | `0xc04768bd92621eee0d8b2586c84ffcf22f6f8933c23a9a4a3fbda1fcf616d927` (block 76,590,273, gas 46,381) |
| mint 200 NAND (id 0) | balance 200 | `0x79fb21b4cc25b47c6e6fae217783c7dbc22f20ef8d185762f6b8d68086d49330` (block 76,590,276, gas 196,099) |
| mint 40 LATCH (id 1) | balance 40 | `0x819223d18b4520c4091e226923a8f5797d8cd1026a299e8447ae6e4bb8c8c63e` (block 76,590,278, gas 103,034) |
| Circuit #1 counter4 (34 cells: 30 NAND, 4 LATCH) | `0xf51f…DC2E` id 1 | tapeout `0x971905c0097dd003ea9b1fe10659a94a954161dbb6a8c607b861a1da1b10f87d` (block 76,590,429, gas 345,265) |
| Circuit #2 lfsr16 (124 cells: 108 NAND, 16 LATCH) | `0xf51f…DC2E` id 2 | tapeout `0xf81d12107180d6e7dae9a68abb8c9bbb3fa939d9dfac54c7fea8bb723018eeaf` (block 76,590,433, gas 552,980) |
| BEM approve(transistors, 0.02714 BEM) | — | `0x123bc74d3f5d361981f20fe31e425297de2ad7a6f366e2885fc4038259d6d44f` (block 76,785,154) |
| mint 637 NAND, 77 LATCH | all used | `0x9163e47dbd9b2c16ed7fd867d347962eea7b3d2b33861b9fe491b0acf4a9ebe4` (76,785,157), `0x1a9cd44992f9044c2b3c0c4044be8b0433fe49593fe1f149e21dd373a6a14c20` (76,785,161) |
| **Circuit #3 CARRY** (250 NAND, 27 LATCH) | `0xf51f…DC2E` id 3 | tapeout `0x00ea35afba58e7c51063d686539a314825ba741f6fbbf02512ea53e1fd1ecfd7` (block 76,785,164, gas 974,534) |
| **Circuit #4 BIT RAIN** (449 NAND, 70 LATCH) | `0xf51f…DC2E` id 4 | tapeout `0x526008c9bef8a30f47a69760607f9463a498d698af48763b671d0aef3a2f361d` (block 76,785,167, gas 1,608,519) |
| **Lobby container** (circuit #1, ERC-6551) | `0x996907b94e58d33C469Fc6ac572C0a212D06b507` | open `0xe7231537649a32bb79b46b8722f2baee43a77bf8ce742e84a1dd07243e37de73` (block 77,214,706, 0.08 OKB fee) |
| **Lobby site** `1.2.441.tape`, https://1-2-441.tapekit.org/ | 22 files, 494,176 B | 38 publish tx + bind `0xb6de0d6c67da452d0b0f47f0e4fa537b33214681d117e83173fbe818b7f82dc8`; all hashes in `deployments/lobby-2026-11-29.txt` |
| **ChallengeRelay** (TapeSend request board; no owner, no funds) | `0xda55eb83a9801Cb29E4b33277990D9C408FaEc35` | deploy `0x6201f2dc3736e9fdab0b00d0c35598185a9ca8d03f95d2cc38acb26bca00861e` (block 77,254,021, gas 336,110); runtime bytecode identical to `forge inspect` |
| **TapeSend test** (first `hub.send` from the lobby container to a team wallet) | hub `0xe61A…25ee` | `0xfdeded7360736f296b7bc9749556720fb6ebca0c852a8e4075eee2a9611fa5ee` (block 77,466,433, gas 188,924) |
| **ReplayVerifier** | `0x769ce8134685757d59621Cd5a9c52163aBE8bB12` | `0x6d75600cb572c0d805ed0efc2ac9d5a868f3eef54a138b684b942efe3b24a04c` (block 77,713,515, gas 1,107,652) |
| **CabinetEngine** (admin = deployer) | `0xbC719517ee2093c1486C4e0D0De38A88467426aF` | `0xf5f18edbbdbfaadb015bdf91be5404e1fe02ec4e6679a68d8a2a2adb85ab25c2` (block 77,713,522, gas 2,894,704) |
| **TournamentHub** (admin and platform = deployer) | `0x5751d48dBdda49bAC6360f14186842E77B5D3Fd5` | `0x0a845edea8265e6a00ae439c00735450686f78303759fb97bf43e78a169e8c84` (block 77,713,574, gas 5,155,465) |
| engine.setHub (permanent) | — | `0x403a4b1f28363d3b9b72e97534202aac46f5353a426f8d1072045f9d2353a8c5` (block 77,714,124, gas 47,392) |
| engine float 0.02 OKB | — | `0x6136558e82451f0346027016bdf8e582aaf1cfca495169fa0e260ec309ad6b17` (block 77,714,239) |
| CARRY #3 NFT → engine (permanent) | — | `0x881dd2b80d66ae3ee83fc374d15e4271ac7e9d7e20023602530a32ebdbcca363` (block 77,714,348, gas 96,319) |
| BIT RAIN #4 NFT → engine (permanent) | — | `0x17c3115fdaa0c8efa978b8b29916604a298cc66a5c1ce50b881729cfb919b230` (block 77,714,580, gas 79,219) |
| **Cabinet 1 = BIT RAIN** coin box | `0x2f9378D82Ac8f92cf53fcDd2D191B667fE240F1f` | list `0xc49a1a9880077b44611ba5ba68db6820cc08ef34993f1002bc1a83e585ba05e0` (block 77,714,658, gas 1,664,784, 0.08 OKB) |
| **Cabinet 2 = CARRY** coin box | `0xD3e0ff8C59C13Bc9dEe7192eDD499e064D6134BD` | list `0x3069ea087c542af3f41991ffe5ab5be7e231065c14dd1bd223520039f5247b53` (block 77,714,750, gas 1,077,700, 0.08 OKB) |

All site publish transactions are in [deployments/lobby-2026-11-29.txt](../deployments/lobby-2026-11-29.txt). Later
republishes go through [scripts/publish-deweb.ts](../scripts/publish-deweb.ts), which reads the files back from
chain after publishing.

## Season 0
| What | Tx |
|---|---|
| Tournament #1, BIT RAIN (cabinet 1): USDT0 approve | `0x78b5e4d302c95506f82b771587c9a68bf21e52af361518d2b633b90b1cb057d5` |
| Tournament #1: createTournament (24.661289 USDT0 into the coin box) | `0x3a1c4b5f301a791c5bf1c47a1fa1e9fee9e83fbb1a03a5a8fa8f9a4cdfc8c441` (block 77,758,176) |
| Tournament #2, CARRY (cabinet 2): USDT0 approve | `0xaa7eb5f99496d7373b954117ca9983c74633950de96befca3a8bbb2c8c0936a4` |
| Tournament #2: createTournament (24.661289 USDT0 into the coin box) | `0xaa7a097d208a2c89d22b0cea0c227abc3dd463ba726cd757f5bb24a4f151916b` (block 77,758,230) |
| Hub opened to any sponsor (`setPaused(false)`) | `0xed543299cc94ddc199545af68dc219f84e3b3a2f59c7ac51ccbf5ff05062379b` (block 77,765,241) |
| Tournament #1: finalize by the watchtower. No entries, so the whole pool (24.661289 USDT0) went back to the sponsor in the same tx | `0x6168970188961f2d0bb6f5861339e37bd0a8652354c0969f16516510d8726b86` (block 77,827,172) |
| Tournament #2: finalize by the watchtower. No entries, so the whole pool (24.661289 USDT0) went back to the sponsor in the same tx | `0xde45f12d51eb6e91fbf74d3588d3e6fcfaf199dd893ba61bdd877be78e2fe4e8` (block 77,827,177) |
| Tournament #3, BIT RAIN (cabinet 1): USDT0 approve (the two refunds, recycled) | `0xd386e2f12b03b903ef16b7365ca382f3fcfca7d8c027bdded90b1207749b5a4b` (block 77,827,467) |
| Tournament #3: createTournament (49.322578 USDT0 into the coin box; entries close 2026-12-07 14:00 UTC) | `0x05e9950e296134afe478fec589ba14acaf751b001eedfa637481300c5e1b3219` (block 77,827,632) |
| Tournament #3: finalize by the watchtower. No entries, so the whole pool (49.322578 USDT0) went back to the sponsor in the same tx | `0xfb97b2b6c7fa4aceaded2e418187ce7e39b57f24e084b972393ac65a85cc266e` (block 77,906,370) |
| Tournament #4, BIT RAIN (cabinet 1): USDT0 approve (the T3 refund, recycled) | `0x9fb0d3e076074e45a67c53d519924ddda6090e7bb91e0eecffc54b89052ae636` (block 77,910,675) |
| Tournament #4: createTournament (49.322578 USDT0 into the coin box; 7 days, entries close 2026-12-14 22:00 UTC) | `0xd9697668a5716bd5467649e92779401c210ba4e22bf8c7065fdc87503b44d6fe` (block 77,910,849) |
| Tournament #4: finalize by the watchtower. No entries, so the whole pool (49.322578 USDT0) went back to the sponsor in the same tx | `0xb522b97d4d052a764a2e6183ac0d5822464e53350eb2dd569147ae35982851c9` (block 78,539,975) |
| Season 0 wound down (user decision 2026-12-18): deployer sent the recycled 49.322578 USDT0 to the user's wallet `0x1c30…Af13` | `0xc61c4291489cc581e7e109fb091b84fa8a193b141eb7f771f303f45ce2925dd5` (block 78,793,476) |
| Deployer OKB swept to the user's wallet (0.104856 OKB). A first attempt with a 21,000 gas limit reverted (the wallet is an EIP-7702 account and needs ~21,220) | failed `0x0bbaa5528bc5477f053faf7729ba8b632cd775b7793791842841e24c77ee2a39`; sent `0x8f175e586e64b3e19bbe3bd39060c728a8775cc6bda50b9f18af2e90fff590f9` (block 78,793,585) |

## Hosted services
The [watchtower](WATCHTOWER.md#hosting) and the TapeSend relay have their own hot wallets:

| Service | Wallet |
|---|---|
| Watchtower (verifies claims, challenges fakes, finalizes and settles) | `0x6b99056C5Bc03fa844826C5BE2aAA29e8dF7434d` |
| TapeSend relay (holds the lobby NFT, circuit #1) | `0x0f51F6cF7bd0001460e238391Be683aCa7367a9A` |

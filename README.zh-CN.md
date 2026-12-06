<p align="center">
  <img src="brand/coinop-header-1500x500.png" alt="COIN-OP：每一台街机，都是一颗芯片" width="100%">
</p>

<p align="center">
  <a href="README.md">English</a> · <b>简体中文</b>
</p>

<p align="center">
  <a href="https://1-2-441.tapekit.org/"><img alt="开始游戏" src="https://img.shields.io/badge/play-1--2--441.tapekit.org-ffb547"></a>
  <a href="docs/DEPLOYMENTS.md"><img alt="X Layer 主网" src="https://img.shields.io/badge/X%20Layer-mainnet%20%C2%B7%20chain%20196-000000"></a>
  <a href="#构建与测试"><img alt="测试" src="https://img.shields.io/badge/tests-485%20passing-2ea44f"></a>
  <a href="LICENSE"><img alt="许可证：MIT" src="https://img.shields.io/badge/license-MIT-blue"></a>
  <a href="https://x.com/coinop_tape"><img alt="X @coinop_tape" src="https://img.shields.io/badge/%F0%9D%95%8F-%40coinop__tape-000000"></a>
</p>

# COIN-OP

**X Layer 上的链上街机：每一款游戏都是一颗 TapeOut 电路，每一个获奖成绩都先由芯片本身复算，再发奖金。**

每款游戏的全部逻辑，包括规则、计分、生命值和 8×8 画面，都是一个由 NAND 门和锁存器（LATCH）组成的时序电路，流片在我们自己的
TapeOut 处理器上：
- 玩家在浏览器里免费游玩，运行的是与该电路比特级一致的模拟器。
- 玩家可以参加有赞助奖池的锦标赛。
- 获奖的对局会在芯片上用 `step()` 重新执行，奖金从每台街机自己的 ERC-6551 投币箱（coin box）中支付。

为 **X Layer TapeOut Accelerate** 黑客松打造（2026 年 10 月 16 日 – 12 月 7 日）。主网已上线：
https://1-2-441.tapekit.org/（链上域名 `1.2.441.tape`）。网站提供中英文界面，可在 OKX Wallet 内置浏览器中使用。

## 目录
- [为什么做这个](#为什么做这个)
- [锦标赛如何运作](#锦标赛如何运作)
- [上手试玩](#上手试玩)
- [自行复现](#自行复现)
- [主网部署](#主网部署)
- [COIN-OP 如何使用 TapeOut](#coin-op-如何使用-tapeout)
- [商业模式](#商业模式)
- [仓库结构](#仓库结构)
- [构建与测试](#构建与测试)
- [文档](#文档)
- [黑客松期间完成](#黑客松期间完成)
- [风险提示](#风险提示)
- [许可证](#许可证)

## 为什么做这个
线上有奖游戏一直建立在信任之上：客户端可以被修改，分数可以伪造，由服务器决定谁赢，奖金也可能迟迟不到账。

COIN-OP 去掉了游戏服务器：
- 游戏本身就是 X Layer 上的一颗芯片。
- 一个成绩就是“种子 + 每一拍按下的按键”，任何人都能在这颗芯片上重放它。
- 伪造的成绩可以被任何人在链上推翻。
- 奖金存放在街机自己的容器里，只有引擎合约可以动用，而且只能付给经过验证的结果。

## 锦标赛如何运作
```
 游玩（浏览器，比特级一致）  →  提交承诺（隐藏哈希 + 少量保证金）  →  截止
   →  揭示（种子 + 输入）  →  30 分钟挑战期  →  结算  →  从投币箱付奖
                                   │
                    守望者（watchtower）全天候重跑每一个成绩；
                    一次挑战会用 processor.step() 重新执行一段 30 拍的区块
```
- **承诺–揭示：** 报名截止前成绩保持隐藏，别人无法复制或续写你的对局。
- **挑战：** 任何人都可以对已揭示的成绩发起挑战。`ReplayVerifier` 在处理器上逐门重新执行有争议的区块。伪造的成绩会被判无效，
  其保证金归挑战者所有。
- **付奖：** `TournamentHub` 安排各项奖金，`CabinetEngine` 从街机的容器中支付。

## 上手试玩
1. 打开 https://1-2-441.tapekit.org/，选一款游戏（免费模式无需钱包）：
   - **BIT RAIN：** 用 ← → 接住数据位，躲开故障对。
   - **CARRY：** 脉冲到达门时按 A。
2. 进入一场锦标赛，在 X Layer 上连接钱包，提交你的最佳对局。报名免费，需要 0.001 OKB 保证金；结算后，如果你的成绩成立，
   保证金会退回到你的余额中。
3. 报名截止后回来揭示对局：在同一个浏览器里，或者用你的备份文件。
4. 挑战期结束后，前几名以 USDT0 领取奖金。

其他页面：
- **验证**（`#/proof`）：实时对照链上数据验证电路。
- **赞助**（`#/sponsor`）：用你的钱包为锦标赛出资。
- **创作**（`#/create`）：检查街机文件、试玩，并用你的钱包流片和上架。
- **幽灵挑战：** 通过 TapeSend 把你的对局发给好友，让 TA 来挑战。

## 自行复现
本文的每一项说法，都可以在全新克隆的仓库里验证：
- 第 1–4 步和第 6 步只读取 X Layer 主网：不需要私钥、钱包或资金，也不发送任何交易。
- 第 5 步在本地分叉链上运行。

**需要：**
- Node 20+。
- pnpm（`corepack enable` 会安装指定版本）。
- [Foundry](https://book.getfoundry.sh/getting-started/installation)，仅第 5 步需要。

Yosys 以 WebAssembly 形式包含在 npm 依赖中，无需另外安装。
```bash
git clone --recursive https://github.com/Manuel-dev01/coin-op && cd coin-op
corepack enable && pnpm install          # 约 1 分钟
```

**1. 链上的游戏与我们的 Verilog 编译结果逐字节一致**（约 15 秒）
```bash
pnpm -C compiler exec tsx scripts/rebuild-onchain.ts
# carry/carry.v -> circuit #3: built 1858 B 0xc13f… · chain 1858 B 0xc13f… · MATCH
# bitrain/bitrain.v -> circuit #4: built 3423 B 0x0144… · chain 3423 B 0x0144… · MATCH
```

**2. 浏览器模拟器与芯片比特级一致**（约 1 分钟）。这一步把录制的数据行和一局 60 拍的连续对局分别交给主网上的
`processor.step()` 和模拟器运行，并逐位比较。
```bash
pnpm -C sim exec tsx scripts/verify-cabinets.ts
# {"name":"carry","id":"3",...,"netlistOk":true,"infoOk":true,"rows":40,"rowsOk":40,"ticks":60,"ticksOk":60}
# {"name":"bitrain","id":"4",...,"netlistOk":true,"infoOk":true,"rows":40,"rowsOk":40,"ticks":60,"ticksOk":60}
pnpm -C web exec tsx scripts/verify-live.ts     # 网站“验证”页面的检查，命令行版：ALL MATCH
```

**3. 亲自重跑任意一个锦标赛成绩。** 成绩揭示后，成绩编号会列在
[守望者状态页](https://watchtower-production-4c9ee657.up.railway.app/)上。
```bash
pnpm -C watchtower coinop verify <claimId>      # 退出码 0 = 已验证，1 = 伪造，2 = 无法验证
```

**4. 直接从链上读取赛季数据**（输出里会注明读取时的区块）
```bash
pnpm -C web exec tsx scripts/metrics.ts
```

**5. 亲眼看到伪造成绩被推翻、冠军从投币箱领奖**（主网分叉，约 90 秒）
```bash
cd contracts && forge test --fork-url https://rpc.xlayer.tech --match-path test/fork/CoinOpFlow.t.sol -vv
```
`test_fork_fullLoop_fakeChallenged_winnerPaidFromContainer` 在分叉链上跑完整流程：使用真实的 TapeOut 合约（工厂、晶体管、容器）和 COIN-OP 合约，以及在新建处理器上流片的一台测试街机：
1. 赞助方把 100 USDT0 奖池注入投币箱。
2. 两名玩家提交并揭示真实对局；第三名玩家揭示一个伪造的高分，一度登顶排行榜。
3. 针对真实区块的挑战失败。守望者用 `step()` 重跑伪造成绩的最后一个区块，判定为 `WrongScore`：该成绩被判无效，
   其保证金归守望者。
4. 挑战期结束后，`finalize` 从容器中付奖：
   - 第一名 50 USDT0，第二名 25；伪造者分文不得。
   - 创作者分成（10）和平台分成（5）照常支付。
   - 无人获得的第三名奖金退回赞助方。

   投币箱最终归零。

该测试套件中的其他测试会在真实芯片上检查模拟器一致性，并打印实测 gas。

**6. 在本地运行街机**
```bash
pnpm -C web dev                                 # http://localhost:5173，读取的是同一批主网合约
```

COIN-OP 公布的每一个数字都来自链上，或来自本仓库中的脚本。免费模式不上链，因此从不计入统计。

## 主网部署
X Layer，链 ID 196。每一笔交易（含区块和 gas）都列在 [docs/DEPLOYMENTS.md](docs/DEPLOYMENTS.md)。

| 内容 | 地址 / 编号 |
|---|---|
| COIN-OP 处理器（TapeOut CPU #441，电路为 ERC-721） | `0xf51fb89babe6280b6a6Dc698e38B34909076DC2E` |
| 晶体管（ERC-1155：NAND = 0，LATCH = 1） | `0xD1b8565b5A326A15B122976978502EB57a568EF9` |
| 电路 #3 **CARRY**（250 NAND，27 LATCH） | 流片交易 `0x00ea35af…cfd7` |
| 电路 #4 **BIT RAIN**（449 NAND，70 LATCH） | 流片交易 `0x526008c9…361d` |
| 电路 #1 counter4 与 #2 lfsr16（早期测试电路；#1 承载大厅网站） | |
| TournamentHub | `0x5751d48dBdda49bAC6360f14186842E77B5D3Fd5` |
| CabinetEngine | `0xbC719517ee2093c1486C4e0D0De38A88467426aF` |
| ReplayVerifier | `0x769ce8134685757d59621Cd5a9c52163aBE8bB12` |
| ChallengeRelay（TapeSend；无所有者，不持有资金） | `0xda55eb83a9801Cb29E4b33277990D9C408FaEc35` |
| 投币箱，1 号街机（BIT RAIN） | `0x2f9378D82Ac8f92cf53fcDd2D191B667fE240F1f` |
| 投币箱，2 号街机（CARRY） | `0xD3e0ff8C59C13Bc9dEe7192eDD499e064D6134BD` |
| 大厅容器（托管网站；发送 TapeSend 消息） | `0x996907b94e58d33C469Fc6ac572C0a212D06b507` |

## COIN-OP 如何使用 TapeOut
| TapeOut 组件 | 用途 |
|---|---|
| **处理器 + 晶体管**（`createCPU`、`mint`、`tapeout`） | 我们自己的 CPU；每款游戏都是其上的一枚电路 NFT |
| **`step()` / `eval()`** | 验证：由芯片重跑有争议的对局 |
| **容器（ERC-6551）** | 每台街机一个投币箱，存放其奖池 |
| **DeWEB**（SiteRegistry、DomainBinding） | 整个网站存储在 X Layer 上，通过 `1.2.441.tape` 访问 |
| **TapeSend** | 玩家之间的幽灵挑战；结算后守望者发送付奖回执 |
| **Verilog → Yosys/ABC → 单元** | 我们从 RTL 到 TapeOut 网表的编译器（[docs/COMPILER.md](docs/COMPILER.md)） |

## 商业模式
- **赞助锦标赛：** 品牌、项目方和社区用 USDT0 出资设立奖池。赞助方获得一台街机上的一场锦标赛，以及一份依据链上数据生成的报告。
  第 0 赛季由 COIN-OP 团队出资。
- **费用：** 每场锦标赛设有平台费和创作者费（`platformBps`、`creatorBps`）。第 0 赛季两者均为 0。[第 5 步](#自行复现)
  的分叉测试会实际支付这两项分成。
- **创作者：** 创作者可以流片并上架自己的街机；在其街机上举办的锦标赛，创作者费归创作者所有。
- **下一步：** 付费参赛的技巧奖池（v0 中已禁用：`PaidPoolsNotInV0`）、更多街机，以及创作工作室。

## 仓库结构
| 路径 | 内容 |
|---|---|
| [contracts/](contracts/) | Foundry：TournamentHub、CabinetEngine、ReplayVerifier、ChallengeRelay |
| [circuits/](circuits/) | CARRY 与 BIT RAIN 的 Verilog 源码和行为模型 |
| [compiler/](compiler/) | Verilog → TapeOut 网表（WebAssembly 版 Yosys/ABC，加上我们的单元映射器） |
| [sim/](sim/) | 参考模拟器，与链上比特级一致 |
| [web/](web/) | 街机前端：Vite + React 静态站点，中英文，部署在 DeWEB |
| [watchtower/](watchtower/) | `coinop` 命令行工具（验证、挑战、结算）与 TapeSend 中继 |
| [scripts/](scripts/) | DeWEB 发布与 gas 测量 |
| [deployments/](deployments/) | 原始交易记录（网站发布） |
| [brand/](brand/) | 品牌素材、发布短片与推文配图（由 [brand/reel](brand/reel) 生成） |
| [docs/](docs/) | 技术文档（[索引](docs/README.md)，英文） |

## 构建与测试
最近一次运行：2026-12-06，在全新克隆的本仓库中全部通过。

| 测试套件 | 命令 | 测试数 |
|---|---|---|
| web、watchtower、compiler、sim | `pnpm test`（约 2.5 分钟） | 224 + 119 + 49 + 28 |
| 合约：单元与不变量测试 | 在 `contracts/` 中运行 `forge test --no-match-path "test/fork/*"`（约 5 分钟） | 65 |
| 合约：主网分叉（完整流程） | `forge test --fork-url https://rpc.xlayer.tech --match-path test/fork/CoinOpFlow.t.sol` | 5 |

**托管：** 网站无需服务器，部署在 DeWEB 上。守望者与 TapeSend 中继运行在 Railway 上
（[docs/WATCHTOWER.md](docs/WATCHTOWER.md#hosting)），状态页：https://watchtower-production-4c9ee657.up.railway.app/。

## 文档
技术文档为英文，索引见 [docs/README.md](docs/README.md)：
- 街机 I/O 标准（CAB1）与两台街机（CABINETS）；
- 网表格式（NETLIST）与编译器（COMPILER）；
- 合约（CONTRACTS）、守望者（WATCHTOWER）与 TapeSend（TAPESEND）；
- 安全（SECURITY）、部署记录（DEPLOYMENTS）与运行手册（DEPLOY）；
- 链上核实的事实（RESEARCH、S4）。

## 黑客松期间完成
本仓库的全部内容都在黑客松期间写成：
- 首次提交于 2026-11-16：项目脚手架，随后是网表解码器和模拟器。
- 处理器与电路自 2026-11-22 起在主网流片。
- 合约于 2026-12-05 上线，第 0 赛季于 2026-12-06 开始。

完整历史见 git 记录。

## 风险提示
**COIN-OP 合约及其 TapeOut 集成均未经审计。** 测试、模拟器一致性检查和我们自己的上线前审查（2026-12-05）都不能替代安全审计，
因此奖池规模保持在较小水平。
- **可升级的基础设施：** 上游的工厂、容器、站点和消息合约可被其所有者升级，奖金活动存在资金损失的可能。
- **乐观结算：** 在挑战截止前无人挑战的虚假成绩会被支付。我们的守望者会自动发起挑战，任何人也都可以通过公开的验证器发起挑战。
- **无法证明是真人在玩：** 一个人可以使用多个钱包。验证只能证明对局是真实的，不能证明是真人操作。
- **承诺名额被占满：** 拥有大量钱包的人可以占满一场锦标赛的 5,000 个承诺名额，使后来的玩家无法加入。已加入的玩家照常比赛，
  资金不会损失。
- **赞助对所有人开放：** 守望者会守护玩家保证金足以覆盖挑战 gas 的锦标赛（0.001 OKB，即“赞助”页面使用的保证金）。

详情见 [docs/SECURITY.md](docs/SECURITY.md)（英文）。

## 许可证
[MIT](LICENSE)

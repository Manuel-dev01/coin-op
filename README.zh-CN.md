<p align="center">
  <img src="brand/coinop-header-1500x500.png" alt="COIN-OP：每一台街机，都是一颗芯片" width="100%">
</p>

<p align="center">
  <a href="README.md">English</a> · <b>简体中文</b>
</p>

<p align="center">
  <a href="https://1-2-441.tapekit.org/"><img alt="主网已上线" src="https://img.shields.io/badge/live-1--2--441.tapekit.org-ffb547"></a>
  <a href="docs/DEPLOYMENTS.md"><img alt="X Layer 主网，链 ID 196" src="https://img.shields.io/badge/X%20Layer-mainnet%20%C2%B7%20chain%20196-000000"></a>
  <a href="https://1-2-441.tapekit.org/"><img alt="DeWEB 1.2.441.tape" src="https://img.shields.io/badge/DeWEB-1.2.441.tape-6e56cf"></a>
  <a href="#工程证明"><img alt="测试" src="https://img.shields.io/badge/tests-490%20passing-2ea44f"></a>
  <a href="LICENSE"><img alt="许可证：MIT" src="https://img.shields.io/badge/license-MIT-blue"></a>
  <a href="https://x.com/coinop_tape"><img alt="X @coinop_tape" src="https://img.shields.io/badge/%F0%9D%95%8F-%40coinop__tape-000000"></a>
</p>

# COIN-OP

**这个街机厅里的每一款游戏，都是一颗芯片。** 每款游戏的全部逻辑，包括规则、计分、生命值和 8×8 画面，都是由 NAND 门和锁存器
（LATCH）组成的电路：用 Verilog 编写、编译，再通过 TapeOut 流片在 X Layer 上。**没有游戏服务器，也没有需要信任的计分板：**
奖金离开街机自己的 ERC-6551 投币箱之前，任何成绩都可以用 `processor.step()` 在链上逐门重放。

<p align="center">
  <a href="https://1-2-441.tapekit.org/"><b>▶ 在主网上开玩</b></a> ·
  <a href="https://1-2-441.tapekit.org/#/proof"><b>在链上验证芯片</b></a> ·
  <a href="https://watchtower-production-4c9ee657.up.railway.app/"><b>守望者实时状态</b></a> ·
  <a href="docs/README.md"><b>架构文档</b></a>
</p>

### 60 秒体验（无需代码，无需钱包）
1. **玩。** 打开 https://1-2-441.tapekit.org/，玩《比特雨》（BIT RAIN，用 ← → 接住数据位、躲开故障对）。浏览器运行的是与芯片
   比特级一致的模拟器。在首页向下滚动，就能看到机器内部：屏幕是芯片的输出引脚，你的按键就是它的输入。
2. **验证。** 打开[验证页](https://1-2-441.tapekit.org/#/proof)，选择 BIT RAIN #4，点击 *Run verification*。浏览器会从处理器
   下载网表，重建全部 519 个单元，在本地和链上运行随机的 `step()` 调用，并显示 **MATCH**（使用公共 RPC 约 20 秒）。
3. **追踪奖金。** 打开[锦标赛](https://1-2-441.tapekit.org/#/tournaments)：每个奖池都存放在街机自己的投币箱里，一个
   ERC-6551 容器，其 USDT0 余额可以在任何 X Layer 浏览器上查看。
4. **看裁判工作。** [守望者状态页](https://watchtower-production-4c9ee657.up.railway.app/)全天候重跑每一个已揭示的成绩。
   伪造成绩会被挑战，由芯片在链上重跑有争议的那几拍。

为 **X Layer TapeOut Accelerate** 黑客松打造（2026 年 10 月 16 日 – 12 月 7 日）。网站提供中英文界面，可在 OKX Wallet 内置
浏览器中使用。

## 目录
- [为什么做这个](#为什么做这个)
- [系统架构](#系统架构)
- [COIN-OP 如何使用 TapeOut](#coin-op-如何使用-tapeout)
- [工程证明](#工程证明)
- [自行复现](#自行复现)
- [主网部署](#主网部署)
- [商业模式与创作者](#商业模式与创作者)
- [仓库结构](#仓库结构)
- [黑客松期间完成](#黑客松期间完成)
- [风险与安全](#风险与安全)
- [许可证](#许可证)

## 为什么做这个
线上有奖游戏一直建立在信任之上：客户端可以被修改，分数可以伪造，由服务器决定谁赢，奖金也可能迟迟不到账。

COIN-OP 去掉了游戏服务器。游戏本身就是 X Layer 上的一颗芯片，一个成绩就是“种子 + 每一拍按下的按键”，任何人都能在这颗芯片上
重放它。伪造的成绩可以被任何人在链上推翻。奖金存放在街机自己的容器里，只有引擎合约可以动用，而且只能付给经过验证的结果。

## 系统架构
```mermaid
flowchart LR
  subgraph BUILD["构建阶段"]
    V["Verilog 街机<br/>circuits/*.v"] --> C["编译器<br/>Yosys/ABC（WebAssembly）<br/>+ TapeOut 单元映射"]
    C --> N["网表字节<br/>NAND + LATCH 单元"]
    N -->|"tapeout()"| P["COIN-OP 处理器，CPU #441<br/>电路即 ERC-721<br/>#3 CARRY · #4 BIT RAIN"]
  end
  subgraph PLAY["游玩与结算"]
    S["浏览器模拟器<br/>与 step() 比特级一致"] -->|"承诺：哈希 + 保证金"| H["TournamentHub<br/>承诺–揭示"]
    H -->|"揭示：种子 + 输入"| W["守望者，7×24<br/>重跑每一个成绩"]
    W -->|"挑战伪造成绩"| R["ReplayVerifier<br/>processor.step() 重跑 30 拍"]
    R -->|"WrongScore：成绩作废"| H
    H -->|"结算：奖金分项"| E["CabinetEngine"]
    E -->|"从中支付"| B["投币箱<br/>ERC-6551 容器"]
    B -->|"USDT0"| WIN["赢家"]
    E -.->|"TapeSend 收据"| WIN
  end
  P -. "网表" .-> S
  P -. "step()" .-> R
  D["DeWEB · 1.2.441.tape<br/>网站存储在 X Layer 上"] -.-> S
```

**一场锦标赛的流程**
1. **游玩：** 在浏览器里免费玩。模拟器与芯片比特级一致，在这里得到的分数，在链上也一样。
2. **承诺：** 提交对局的哈希和少量保证金（0.001 OKB）。报名截止前成绩保持隐藏，别人无法复制或续写你的对局。
3. **揭示：** 截止后公开种子和输入。守望者会重跑每一个成绩。
4. **挑战：** 30 分钟内，任何人都可以对成绩发起挑战。`ReplayVerifier` 用处理器自身的 `step()` 逐门重跑有争议的 30 拍。伪造
   成绩被判无效，保证金归挑战者。
5. **结算：** `TournamentHub` 对有效成绩排名，`CabinetEngine` 从街机的投币箱一次性批量付奖。未颁发的奖金退回赞助方。中继会
   通过 TapeSend 给每位赢家发送收据。

## COIN-OP 如何使用 TapeOut
| TapeOut 组件 | 我们在其上构建了什么 | 文档 |
|---|---|---|
| **处理器 + 晶体管**（`createCPU`、`mint`） | 我们自己的处理器 CPU #441（`0xf51f…DC2E`），以及它自己的 NAND 与 LATCH 晶体管（ERC-1155） | [DEPLOYMENTS](docs/DEPLOYMENTS.md) |
| **流片 → 电路 NFT**（ERC-721） | 两款遵循我们 **CAB-1** I/O 标准的原创街机：**BIT RAIN** #4（449 NAND + 70 LATCH = 519 个单元）和 **CARRY** #3（250 NAND + 27 LATCH = 277 个单元） | [CAB1](docs/CAB1.md)、[CABINETS](docs/CABINETS.md) |
| **`step()` / `eval()`** | `ReplayVerifier` 在链上重跑有争议的区块；TypeScript 模拟器（`sim/`）与 `step()` 比特级一致，验证页实时对照链上检查 | [CONTRACTS](docs/CONTRACTS.md)、[NETLIST](docs/NETLIST.md) |
| **容器**（ERC-6551） | `CabinetEngine` 持有每台街机的 NFT，并为每台街机开设一个投币箱。一场锦标赛只能付给经过验证的结果，而且只能从它自己的奖池中支付 | [CONTRACTS](docs/CONTRACTS.md)、[S4](docs/S4.md) |
| **DeWEB**（SiteRegistry、DomainBinding）+ **TapeKit** | 整个中英文网站存储在 X Layer 上，通过 `1.2.441.tape` 访问 | [DEPLOY](docs/DEPLOY.md) |
| **TapeSend**（DeWebHub） | 幽灵挑战（`ChallengeRelay` 请求板 + 中继）和付奖收据，从大厅容器发出，并由网站的收件箱读取 | [TAPESEND](docs/TAPESEND.md) |
| **Verilog → 单元** | `compiler/`：WebAssembly 版 Yosys/ABC 加我们的单元映射器。它能逐字节重建 #3 和 #4 号电路，也支撑创作者在浏览器里流片（`#/create`） | [COMPILER](docs/COMPILER.md) |

## 工程证明
以下测试全部于 2026-12-06 通过：

| 测试套件 | 命令 | 测试数 |
|---|---|---|
| web（网站逻辑、赞助与创作流程） | `pnpm test` | 224 |
| watchtower（验证、维护、中继） | `pnpm test` | 119 |
| compiler（映射器、RTL 与模型一致性、街机） | `pnpm test` | 49 |
| sim（网表解码、求值） | `pnpm test` | 28 |
| 合约：单元与不变量测试 | 在 `contracts/` 中运行 `forge test --no-match-path "test/fork/*"` | 65 |
| 合约：主网分叉，完整流程 | `forge test --fork-url https://rpc.xlayer.tech --match-path test/fork/CoinOpFlow.t.sol` | 5 |
| **合计** | | **490** |

与信任最相关的测试，也都可以一条命令对照主网检查：
- [`rebuild-onchain.ts`](compiler/scripts/rebuild-onchain.ts)：我们的 Verilog 编译结果与链上网表字节完全一致。
- [`verify-cabinets.ts`](sim/scripts/verify-cabinets.ts)：模拟器与 `processor.step()` 比特级一致。
- [`CoinOpFlow.t.sol`](contracts/test/fork/CoinOpFlow.t.sol)：伪造成绩被判无效，赢家从投币箱领到奖金。

## 自行复现
本文的每一项说法，都可以在全新克隆的仓库里验证：
- 第 1–4 步和第 6 步只读取 X Layer 主网：不需要私钥、钱包或资金，也不发送任何交易。
- 第 5 步在本地分叉链上运行。

**需要：** Node 20+、pnpm（`corepack enable` 会安装指定版本），以及仅第 5 步需要的
[Foundry](https://book.getfoundry.sh/getting-started/installation)。Yosys 以 WebAssembly 形式包含在 npm 依赖里，无需另外安装。
```bash
git clone --recursive https://github.com/Manuel-dev01/coin-op && cd coin-op
corepack enable && pnpm install          # 约一分钟
```

**1. 链上的游戏，正是我们的 Verilog 编译出来的结果**（约 15 秒）
```bash
pnpm -C compiler exec tsx scripts/rebuild-onchain.ts
# carry/carry.v -> circuit #3: built 1858 B 0xc13f… · chain 1858 B 0xc13f… · MATCH
# bitrain/bitrain.v -> circuit #4: built 3423 B 0x0144… · chain 3423 B 0x0144… · MATCH
```

**2. 浏览器模拟器与芯片比特级一致**（约一分钟）。这一步把录制的数据行和一局 60 拍的连续游戏，分别送进主网上的
`processor.step()` 和模拟器，逐位比较。
```bash
pnpm -C sim exec tsx scripts/verify-cabinets.ts
# {"name":"carry","id":"3",...,"netlistOk":true,"infoOk":true,"rows":40,"rowsOk":40,"ticks":60,"ticksOk":60}
# {"name":"bitrain","id":"4",...,"netlistOk":true,"infoOk":true,"rows":40,"rowsOk":40,"ticks":60,"ticksOk":60}
pnpm -C web exec tsx scripts/verify-live.ts     # 在命令行里运行网站“验证”页的检查：ALL MATCH
```

**3. 亲自重跑任意一个锦标赛成绩。** 成绩揭示后，成绩编号会列在[守望者状态页](https://watchtower-production-4c9ee657.up.railway.app/)上。
```bash
pnpm -C watchtower coinop verify <claimId>      # 退出码 0 = 已验证，1 = 伪造，2 = 无法验证
```

**4. 直接从链上读取赛季数据。** 输出会注明读取时的区块号。
```bash
pnpm -C web exec tsx scripts/metrics.ts
```

**5. 亲眼看伪造成绩被推翻、赢家从投币箱领到奖金**（主网分叉，约 90 秒）
```bash
cd contracts && forge test --fork-url https://rpc.xlayer.tech --match-path test/fork/CoinOpFlow.t.sol -vv
```
`test_fork_fullLoop_fakeChallenged_winnerPaidFromContainer` 在分叉链上跑完整个流程：对接真实的 TapeOut 合约（工厂、晶体管、
容器）和 COIN-OP 合约，并使用一台在新处理器上流片的测试街机：
1. 赞助方向投币箱注入 100 USDT0 奖池。
2. 两名玩家提交并揭示诚实的对局。第三名玩家揭示一个伪造的高分，暂时登上榜首。
3. 针对诚实区块的挑战失败。守望者的挑战用 `step()` 重跑伪造成绩的最后一个区块，判定为 `WrongScore`：成绩作废，保证金归守望者。
4. 挑战期结束后，`finalize` 从容器中付款：第 1 名 50 USDT0，第 2 名 25，创作者分成 10，平台分成 5。空缺的第 3 名奖金退回赞助方，
   投币箱最终余额为 0。

**6. 在本地运行街机厅**
```bash
pnpm -C web dev                                 # http://localhost:5173，读取同一组主网合约
```

COIN-OP 公布的每一个数字都来自链上或本仓库中的脚本。免费游玩不上链，因此从不计入。

## 主网部署
X Layer，链 ID 196。所有交易及其区块和 gas 都列在 [docs/DEPLOYMENTS.md](docs/DEPLOYMENTS.md) 中。

| 名称 | 地址 / 编号 |
|---|---|
| COIN-OP 处理器（TapeOut CPU #441；电路为 ERC-721） | `0xf51fb89babe6280b6a6Dc698e38B34909076DC2E` |
| 晶体管（ERC-1155：NAND = 0，LATCH = 1） | `0xD1b8565b5A326A15B122976978502EB57a568EF9` |
| 电路 #3 **CARRY**（250 NAND，27 LATCH） | 流片交易 `0x00ea35af…cfd7` |
| 电路 #4 **BIT RAIN**（449 NAND，70 LATCH） | 流片交易 `0x526008c9…361d` |
| 电路 #1 counter4 和 #2 lfsr16（早期测试电路；#1 承载大厅网站） | |
| TournamentHub | `0x5751d48dBdda49bAC6360f14186842E77B5D3Fd5` |
| CabinetEngine | `0xbC719517ee2093c1486C4e0D0De38A88467426aF` |
| ReplayVerifier | `0x769ce8134685757d59621Cd5a9c52163aBE8bB12` |
| ChallengeRelay（TapeSend；无所有者，不持有资金） | `0xda55eb83a9801Cb29E4b33277990D9C408FaEc35` |
| 投币箱，街机 1（BIT RAIN） | `0x2f9378D82Ac8f92cf53fcDd2D191B667fE240F1f` |
| 投币箱，街机 2（CARRY） | `0xD3e0ff8C59C13Bc9dEe7192eDD499e064D6134BD` |
| 大厅容器（托管网站；发送 TapeSend 消息） | `0x996907b94e58d33C469Fc6ac572C0a212D06b507` |

## 商业模式与创作者
- **赞助锦标赛：** 品牌、项目和社区在[赞助页](https://1-2-441.tapekit.org/#/sponsor)用自己的钱包以 USDT0 出资奖池。赞助方
  获得一场在某台街机上举办的锦标赛，以及一份链上发生了什么的记录。第 0 赛季由 COIN-OP 团队出资。
- **费用：** 每场锦标赛都设有平台费和创作者费（`platformBps`、`creatorBps`）。第 0 赛季两者均设为 0。[第 5 步](#自行复现)中的
  分叉测试会支付这两项分成。
- **创作者：** 任何人都可以在[创作页](https://1-2-441.tapekit.org/#/create)按 CAB-1 检查街机文件、试玩，并用自己的钱包流片和
  上架。在其街机上举办的每场锦标赛，创作者费都归创作者。
- **下一步：** 引入生态赞助方并开启费用的第 1 赛季、更多街机，以及在合规地区开放的付费技巧赛（v0 合约中禁用：`PaidPoolsNotInV0`）。

## 仓库结构
| 路径 | 内容 |
|---|---|
| [contracts/](contracts/) | Foundry：TournamentHub、CabinetEngine、ReplayVerifier、ChallengeRelay |
| [circuits/](circuits/) | CARRY 和 BIT RAIN 的 Verilog 源码与行为模型 |
| [compiler/](compiler/) | Verilog → TapeOut 网表（WebAssembly 版 Yosys/ABC，再经我们的单元映射器） |
| [sim/](sim/) | 参考模拟器，与链上比特级一致 |
| [web/](web/) | 街机厅：Vite + React 静态网站，中英文，部署在 DeWEB 上 |
| [watchtower/](watchtower/) | `coinop` 命令行工具（verify、challenge、finalize、settle）与 TapeSend 中继 |
| [scripts/](scripts/) | DeWEB 发布与 gas 测量 |
| [deployments/](deployments/) | 原始交易记录（网站发布） |
| [brand/](brand/) | 头像素材、发布短片、推文卡片和演示视频源文件 |
| [docs/](docs/) | 技术文档，含一分钟阅读路线（[索引](docs/README.md)） |

**托管：** 网站部署在 DeWEB 上，不需要服务器。守望者和 TapeSend 中继运行在 Railway 上（[docs/WATCHTOWER.md](docs/WATCHTOWER.md#hosting)）。

## 黑客松期间完成
本仓库的全部内容都在黑客松期间完成：
- 第一次提交是 2026-11-16：项目脚手架，随后是网表解码器和模拟器。
- 处理器和电路自 2026-11-22 起在主网上流片。
- 网站于 2026-11-29 在 DeWEB 上线。
- 合约于 2026-12-05 上线，第 0 赛季于 2026-12-06 开始。

完整历史见 git 记录。

## 风险与安全
**COIN-OP 合约及其 TapeOut 集成均未经审计。** 测试、模拟器一致性检查和我们自己的上线前审查（2026-12-05）都不等同于安全审计，因此
奖池规模保持在较小水平。
- **可升级的基础设施：** 上游工厂、容器、网站和消息合约的所有者可以升级这些合约，有奖活动可能因此损失资金。
- **乐观结算：** 如果在挑战截止前无人挑战，虚假成绩会被支付。我们的守望者会自动挑战，任何人也都可以通过公开的验证合约发起挑战。
- **无法证明是真人在玩：** 一个人可以使用多个钱包。验证只能证明对局是真实的，不能证明是真人玩的。
- **承诺名额被占满：** 拥有大量钱包的人可以占满一场锦标赛的 5,000 个承诺名额，让后来的玩家无法加入。已经加入的玩家仍可正常比赛，
  不会损失资金。
- **赞助是开放的：** 守望者只为玩家保证金足以覆盖一次挑战 gas 的锦标赛提供保护（0.001 OKB，即赞助页使用的保证金）。
- **单密钥管理员：** 合约的管理员目前是一个钱包。它无法动用奖池、成绩、保证金或街机；计划迁移到多签。

信任模型、Slither 分析结果和上线前检查清单见 [docs/SECURITY.md](docs/SECURITY.md)。

## 许可证
[MIT](LICENSE)

/**
 * Landing copy, from designs/COIN-OP Landing v2.dc.html (T() and T2()). Changes from the design, all because the design
 * predates commit-reveal or states something the contracts do not do (docs/CONTRACTS.md §5), are marked "CHANGED".
 * {nand}/{latch}/{id} are filled from the bundled cabinets and config, never typed in.
 */
import type { Lang } from "./i18n";

const en = {
  nPlay: "Play", nTourn: "Tournaments", nProof: "Proof", nSponsor: "Sponsor", nCreate: "Create",
  heroA: "Every machine", heroB: "is a chip.", heroZh: "每一台街机，都是一颗链上芯片。",
  // CHANGED: BIT RAIN's objects are single bits and glitch pairs; nothing blinks.
  moveHint: "Move your mouse (or drag) to play. Catch the single 1s, dodge the glitch pairs. Scroll to look inside.",
  autoplay: "AUTOPLAY", you: "YOU",
  c1k: "01 · THE GAME", c1t: "The screen is the chip.",
  c1b: "Every pixel you just played is one of the chip's output pins. Under the glass are NAND gates and latches, simulated exactly in your browser at 6 ticks a second.",
  c1hint: "Move the loupe across the screen to look inside.",
  // CHANGED: the loupe shows the real netlist, one cell per gate.
  c1real: "BIT RAIN · circuit #{id} · {nand} NAND · {latch} LATCH. One cell per gate, lit when its output is 1.",
  c2k: "02 · THE REFEREE", c2t: "Only your presses leave your phone.",
  // CHANGED: a claim is re-run on chain when someone challenges it, not before every payout.
  c2b: "These are the real input and output pins of the run above. A claim is exactly these input bits. Anyone can have the chip replay them on-chain, and a claim that does not reach its score can be challenged and thrown out before anything is paid.",
  trYou: "YOUR RUN · HIGHLIGHTED TICKS ARE YOURS", trAttract: "AUTOPLAY RUN · PLAY ABOVE TO SEE YOUR OWN BITS",
  c3k: "03 · THE BANK", c3t: "The coin box pays. Nobody else can.",
  // CHANGED: commit-reveal and an optimistic challenge window, then anyone settles.
  c3b: "Each cabinet keeps its prizes in its own coin box. Runs are sealed until the close, then revealed. After 30 more minutes in which anyone can have the chip re-run a claim, the coin box pays the claims that stand.",
  // CHANGED: the real stages of a claim (docs/CONTRACTS.md §5.2).
  s1: "Committed", s2: "Revealed", s3: "Window", s4: "Settled", s5: "Paid",
  stLines: [
    "Your run is sealed on-chain: only its fingerprint is public until the close.",
    "After the close you reveal the run. Its button presses are now public.",
    "For 30 minutes anyone can have the chip re-run any part of it. A false claim is thrown out.",
    "Nobody proved it false. Anyone can now settle the tournament.",
    "The coin box paid the prizes.",
  ],
  rcptHead: "Paid by the coin box.", // CHANGED from "Paid. Every tick checked."
  sample: "SAMPLE",
  c4k: "04 · THE FLOOR", c4t: "Zoom out: every cabinet is a die on one wafer.",
  c4b: "Two dies are live today. Every other die is open for a creator to tape out a game and earn from the pools it hosts. Hover a die.",
  wBR: "On X Layer · free practice · {nand} NAND · {latch} LATCH · circuit #{id}",
  wCA: "On X Layer · free practice · {nand} NAND · {latch} LATCH · circuit #{id}",
  wOPt: "OPEN DIE", wOP: "No cabinet yet. Creators can tape out a game here and earn from every pool it hosts.",
  seeT: "Play now", crCta: "How cabinets are made",
  verifyCta: "Verify it yourself", playCta: "Play BIT RAIN",
  tK: "TODAY ON THE FLOOR", tT: "Sponsored tournaments",
  // CHANGED (launch scope): no prize tournaments at launch.
  tNote: "Prize tournaments come later. Both cabinets are open for free practice now: no wallet, no sign-up.",
  soonTag: "COMING SOON",
  tNoteLive: "Sponsors fund the prizes and the coin box pays out on chain. Entry is free; practice first with no wallet and no sign-up.",
  allT: "All tournaments",
  brDesc: "Catch the 1s. Dodge the glitches.", caDesc: "Hit A as the carry pulse crosses the gate.",
  notLive: "NOT LIVE YET", live: "LIVE", free: "FREE ENTRY", pool: "POOL", ends: "ENDS IN", played: "COMMITTED",
  practice: "Practice now", enterBtn: "Enter",
  spK: "FOR SPONSORS", spT: "Fund a tournament. Audit every play.",
  spB: "Pick a cabinet, set the pool and dates. Your report counts only what the chain can show: unique wallets, revealed runs and where every coin went.",
  spCta: "Sponsor a tournament", soon: "coming soon",
  repT: "TOURNAMENT REPORT", uw: "UNIQUE WALLETS", vr: "REVEALED RUNS", pd: "PAYOUT DISTRIBUTION",
  repNote: "Every row links to its run and transaction.",
  crK: "FOR CREATORS", crT: "Tape out your own cabinet.",
  crB: "Design a game as a circuit, preview it in the simulator, tape it out on X Layer and earn a share of every pool it hosts.",
  steps: [
    ["01", "Gates", "Build the logic from NAND gates and latches."],
    ["02", "Simulate", "Play it here, tick by tick."],
    ["03", "Tape out", "Publish the circuit on-chain and get a circuit #."],
    ["04", "Earn", "The creator share of each pool your cabinet runs, set by its sponsor."], // CHANGED: creatorBps is per tournament
  ],
  limK: "HONEST LIMITS", limSub: "READ BEFORE YOU PLAY FOR PRIZES",
  limits: [
    ["01", "Unaudited protocol", "The TapeOut protocol hasn't been audited yet, and its owner can upgrade the coin box code, so we keep prize pools small."],
    ["02", "Replays don't stop bots", "Replays prove a score is real. They can't prove a person played it. That's why each wallet gets one entry per tournament."],
    // CHANGED (added): the optimistic model in one line.
    ["03", "False claims must be challenged", "The chip re-runs a claim on-chain when someone challenges it. A false claim that nobody challenges in time stands."],
    ["04", "Skill, not gambling", "Entry is free and paid for by sponsors. You win by playing well, not by chance."],
  ],
  faqT: "Questions",
  faq: [
    ["Do I need crypto to play?", "No. Practice is free with no wallet and no sign-up. To enter a prize tournament you connect OKX Wallet and need a little OKB for gas and a refundable bond."],
    ["Is this gambling?", "No. Entry is free and sponsors fund the prizes. You win by playing well."],
    ["How can a chip check my game?", "The game is a circuit of NAND gates and latches taped out on X Layer. Your button presses are the claim; anyone can have the chip replay them on-chain during the challenge window, and a claim that does not match is thrown out."],
    ["Why do I have to come back after the close?", "So that nobody can copy your run while the tournament is open. Before the close you commit a sealed fingerprint; after it you reveal the run. Save the backup when you commit."],
    ["Why is there a wait before I'm paid?", "After the reveal window there's a 30-minute challenge window when anyone can dispute a run. Then anyone can send the settlement, and the coin box pays."],
    ["What stops bots?", "Not everything. Replays prove a score is real, not who played it. One entry per wallet per tournament limits the damage."],
    ["Can I make my own cabinet?", "Yes: any CAB-1 circuit taped out on X Layer can be listed. Tools for it on this site are not built yet."],
  ],
  foot: "An arcade where every machine is a chip. The chip is the game, the referee and the bank.",
  fArcade: "PROCESSOR", fBox: "COIN BOX · BIT RAIN", fBoxNone: "not open yet", fTape: "TAPEOUT",
  allProof: "All contracts and circuits",
  footSmall: "No trackers · fonts self-hosted · every address above is on X Layer mainnet",
};

type Dict = typeof en;
const zh: Dict = {
  nPlay: "开始玩", nTourn: "比赛", nProof: "证明", nSponsor: "赞助", nCreate: "创作",
  heroA: "每一台街机，", heroB: "都是一颗芯片。", heroZh: "Every machine is a chip.",
  moveHint: "移动鼠标或拖动即可游玩。接住单个的 1，躲开成对的故障。向下滚动，看看里面。",
  autoplay: "自动演示", you: "你",
  c1k: "01 · 游戏", c1t: "屏幕就是芯片。",
  c1b: "你刚才玩的每一个像素，都是芯片的一个输出引脚。玻璃下面是与非门和锁存器，在你的浏览器里以每秒 6 帧精确模拟。",
  c1hint: "把放大镜移到屏幕上，看看里面。",
  c1real: "BIT RAIN · 电路 #{id} · {nand} 个 NAND · {latch} 个 LATCH。每个格子是一个门，输出为 1 时亮起。",
  c2k: "02 · 裁判", c2t: "离开你手机的，只有按键。",
  c2b: "这些是上面那一局真实的输入和输出引脚。一份成绩就是这些输入比特。任何人都可以让芯片在链上重放它们，达不到所报分数的成绩可以被挑战，并在付款前被移除。",
  trYou: "你的这一局 · 高亮部分是你的按键", trAttract: "自动演示局 · 在上方玩一局，就能看到你自己的比特",
  c3k: "03 · 银行", c3t: "只有投币箱能付款，别人都不能。",
  c3b: "每台街机的奖金都存放在它自己的投币箱里。截止前成绩是密封的，截止后再揭示。之后 30 分钟内任何人都可以让芯片重跑某份成绩，期满后投币箱向成立的成绩付款。",
  s1: "已提交", s2: "已揭示", s3: "异议期", s4: "已结算", s5: "已支付",
  stLines: [
    "你的这一局已密封上链：截止前只公开它的指纹。",
    "截止后你揭示这一局，它的按键随之公开。",
    "30 分钟内任何人都可以让芯片重跑其中任意一段，虚假成绩会被移除。",
    "没有人证明它是假的，现在任何人都可以结算比赛。",
    "投币箱已支付奖金。",
  ],
  rcptHead: "投币箱已付款。",
  sample: "示例",
  c4k: "04 · 场内", c4t: "拉远看：每台街机都是同一片晶圆上的一颗芯片。",
  c4b: "今天有两颗芯片已上线。其余每一颗都留给创作者：流片一款游戏，并从它承办的奖池中获得收益。把鼠标移到芯片上看看。",
  wBR: "已在 X Layer · 免费练习 · {nand} 个 NAND · {latch} 个 LATCH · 电路 #{id}",
  wCA: "已在 X Layer · 免费练习 · {nand} 个 NAND · {latch} 个 LATCH · 电路 #{id}",
  wOPt: "空位", wOP: "还没有街机。创作者可以在这里流片一款游戏，并从它承办的每个奖池中获得收益。",
  seeT: "立即游玩", crCta: "了解街机是怎样做成的",
  verifyCta: "自己验证", playCta: "玩 BIT RAIN",
  tK: "今日场内", tT: "赞助比赛",
  tNote: "有奖比赛稍后推出。两台街机现在都可以免费练习：无需钱包，无需注册。",
  soonTag: "即将推出",
  tNoteLive: "奖金由赞助方提供，投币箱在链上付款。参赛免费；可以先练习，无需钱包和注册。",
  allT: "全部比赛",
  brDesc: "接住 1，躲开故障。", caDesc: "进位脉冲经过目标门时按下 A。",
  notLive: "尚未开放", live: "进行中", free: "免费参赛", pool: "奖池", ends: "剩余", played: "已提交",
  practice: "立即练习", enterBtn: "参赛",
  spK: "面向赞助方", spT: "赞助一场比赛，审计每一次游玩。",
  spB: "选择街机，设定奖池和时间。报告只统计链上可证明的数据：独立钱包数、已揭示成绩，以及每一笔奖金的去向。",
  spCta: "赞助比赛", soon: "即将推出",
  repT: "比赛报告", uw: "独立钱包", vr: "已揭示成绩", pd: "奖金分布",
  repNote: "每一行都链接到对应的成绩和交易。",
  crK: "面向创作者", crT: "流片你自己的街机。",
  crB: "把游戏设计成电路，在模拟器中预览，在 X Layer 上流片，并从它承办的每个奖池中获得分成。",
  steps: [
    ["01", "逻辑门", "用与非门和锁存器搭建逻辑。"],
    ["02", "模拟", "在这里逐帧试玩。"],
    ["03", "流片", "把电路发布到链上，获得电路编号。"],
    ["04", "收益", "你的街机承办的每个奖池中的创作者分成，由赞助方设定。"],
  ],
  limK: "已知限制", limSub: "参加有奖比赛前请先阅读",
  limits: [
    ["01", "协议尚未审计", "TapeOut 协议尚未经过审计，其所有者可以升级投币箱代码，因此奖池金额会保持较小。"],
    ["02", "回放无法阻止机器人", "回放能证明分数是真的，但不能证明是真人在玩。所以每个钱包每场比赛只能参赛一次。"],
    ["03", "虚假成绩需要有人质疑", "有人质疑时，芯片才会在链上重跑该成绩。若没有人及时质疑，虚假成绩也会成立。"],
    ["04", "技巧，不是赌博", "参赛免费，由赞助方出资。靠玩得好获胜，而不是靠运气。"],
  ],
  faqT: "常见问题",
  faq: [
    ["玩游戏需要加密货币吗？", "不需要。练习免费，无需钱包和注册。参加有奖比赛时需要连接 OKX 钱包，并准备少量 OKB 用于 Gas 和可退还的保证金。"],
    ["这是赌博吗？", "不是。参赛免费，奖金由赞助方提供。靠玩得好获胜。"],
    ["芯片怎么检查我的游戏？", "游戏是一个由与非门和锁存器组成、在 X Layer 上流片的电路。你的按键就是成绩；任何人都可以在异议期内让芯片在链上重放它们，对不上的成绩会被移除。"],
    ["为什么截止后还要回来？", "为了在比赛进行中没有人能抄你的这一局。截止前你提交密封的指纹，截止后再揭示。提交时请保存备份。"],
    ["为什么付款前要等待？", "揭示期之后有 30 分钟的异议期，任何人都可以对成绩提出异议。之后任何人都可以发送结算，由投币箱付款。"],
    ["怎么防止机器人？", "无法完全防止。回放证明分数是真的，但不能证明是谁在玩。每个钱包每场比赛限参赛一次，以限制影响。"],
    ["我能做自己的街机吗？", "可以：任何在 X Layer 上流片的 CAB-1 电路都可以上架。本站的相关工具尚未完成。"],
  ],
  foot: "每一台街机，都是一颗链上芯片。芯片就是游戏、裁判和银行。",
  fArcade: "处理器", fBox: "投币箱 · BIT RAIN", fBoxNone: "尚未开启", fTape: "TAPEOUT",
  allProof: "全部合约与电路",
  footSmall: "无追踪 · 字体本地托管 · 以上地址均在 X Layer 主网",
};

export type LandingText = Dict;
export const LANDING: Record<Lang, Dict> = { en, zh };
export const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (m, k: string) => (k in v ? String(v[k]) : m));

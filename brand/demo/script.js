// The demo video's timeline and voice-over, shared by demo.html (scenes, burned-in subtitles) and subs.mjs (SRT files,
// script document). Times are seconds from the start of the video. A measured, mature read is about 2.4 words a second;
// every line fits its window at that pace. Timings follow the recorded voice-over (re-timed to the picture, Dec 6).
(function (root) {
  const SCENES = [
    { id: "open", t: 0, title: "Cold open: the game is a chip", zh: "开场：这款游戏就是一颗芯片" },
    { id: "problem", t: 13, title: "The problem: prize games run on trust", zh: "问题：有奖游戏建立在信任之上" },
    { id: "built", t: 28, title: "How a cabinet is built", zh: "一台街机是怎样造出来的" },
    { id: "arcade", t: 47, title: "The arcade, live on X Layer", zh: "街机厅，已在 X Layer 上线" },
    { id: "play", t: 72, title: "Free play, desktop and OKX Wallet mobile", zh: "免费游玩：桌面端与 OKX Wallet 移动端" },
    { id: "tourney", t: 86, title: "Sponsored tournaments and the coin box", zh: "赞助锦标赛与投币箱" },
    { id: "verify", t: 100, title: "A cheater meets the chip (mainnet fork)", zh: "作弊者遇上芯片（主网分叉）" },
    { id: "proof", t: 128, title: "Verify it yourself", zh: "亲自验证" },
    { id: "grow", t: 141, title: "Sponsors, creators, business model", zh: "赞助方、创作者与商业模式" },
    { id: "stack", t: 156, title: "Built on TapeOut, numbers from chain", zh: "基于 TapeOut，数据来自链上" },
    { id: "close", t: 167, title: "Close", zh: "结尾" },
  ];
  const DURATION = 176;
  const VO = [
    [0.6, 1.7, "This is BIT RAIN.", "这是《比特雨》。"],
    [2.8, 6.2, "There's no game server behind it. No game code at all.", "它背后没有游戏服务器，也没有一行游戏代码。"],
    [7.2, 11.4, "The game is a chip: hundreds of logic gates, taped out on X Layer.", "这款游戏就是一颗芯片：数百个逻辑门，流片在 X Layer 上。"],
    [13.4, 15.5, "Online prize games run on trust.", "线上有奖游戏，一直建立在信任之上。"],
    [16.8, 22.2, "Clients get modded, scores get faked, a server picks the winner, and prizes go missing.", "客户端被修改，分数被伪造，服务器决定输赢，奖金不知所踪。"],
    [22.8, 25.9, "So we asked: what if the game itself could check the score?", "于是我们想：如果游戏本身就能核对分数呢？"],
    [28.4, 33.9, "We write each game in Verilog, and compile it with Yosys all the way down to NAND gates and latches.", "我们用 Verilog 编写每一款游戏，再用 Yosys 一路编译成 NAND 门和锁存器。"],
    [35.6, 39.4, "Then we tape it out on our own processor. The netlist lives on chain.", "然后在我们自己的处理器上流片，网表就存放在链上。"],
    [41.6, 45.4, "Rebuild it from source, and it matches the chain byte for byte.", "从源码重新编译，与链上数据逐字节一致。"],
    [47.6, 53.3, "This is COIN-OP, live on X Layer mainnet. The whole site is stored on chain, with DeWEB.", "这就是 COIN-OP，已在 X Layer 主网上线。整个网站通过 DeWEB 存储在链上。"],
    [54.0, 60.5, "Scroll down, and you're looking inside the machine. The screen is the chip's output pins. Your presses are its inputs.", "向下滚动，就能看到机器内部：屏幕是芯片的输出引脚，你的按键就是它的输入。"],
    [62.0, 69.7, "A claim is exactly those input bits, so anyone can have the chip replay it. And the prize money sits in the machine itself.", "一个成绩就是这些输入位，任何人都能让芯片重放它。而奖金，就存放在机器自己身上。"],
    [72.6, 77.7, "Play is free. No wallet, no sign-up, on a simulator that's bit-exact with the chip.", "免费游玩，无需钱包、无需注册，模拟器与芯片比特级一致。"],
    [79.0, 83.3, "And it's built for the OKX Wallet browser, in English and in Chinese.", "它专为 OKX Wallet 内置浏览器打造，支持中英文。"],
    [85.4, 93.9, "Sponsors fund tournaments in USDT0. The pool sits in the cabinet's own coin box, an ERC-6551 container.", "赞助方用 USDT0 为锦标赛出资，奖池存放在街机自己的投币箱，一个 ERC-6551 容器中。"],
    [94.0, 99.5, "Only our engine contract can move it. Scores stay sealed until the close, then players reveal.", "只有我们的引擎合约可以动用它。截止前成绩保持密封，之后玩家揭示。"],
    [100.6, 106.7, "So what happens when someone cheats? Here's the full loop on a mainnet fork, with the real contracts.", "那么，有人作弊会怎样？下面是在主网分叉上、用真实合约跑的完整流程。"],
    [107.2, 112.8, "A player reveals a fake score of 999. For now, it leads the leaderboard.", "一名玩家揭示了伪造的 999 分，暂时登上榜首。"],
    [112.9, 120.0, "The watchtower challenges it. The verifier re-runs the disputed ticks, gate by gate, with the processor's own step function.", "守望者发起挑战。验证合约调用处理器自身的 step 函数，逐门重跑有争议的那几拍。"],
    [120.1, 126.8, "Verdict: wrong score. The fake is struck out and loses its bond, and the coin box pays the honest winners.", "判定：分数错误。伪造成绩被判无效、保证金被没收，投币箱向诚实的赢家付奖。"],
    [128.6, 133.5, "Don't trust us. The Proof page downloads the netlist and rebuilds the chip in your browser.", "不必相信我们。“验证”页面会下载网表，在你的浏览器里重建这颗芯片。"],
    [135.0, 139.3, "Then it runs random step calls, here and on chain. They match.", "再在本地和链上运行随机的 step 调用：结果一致。"],
    [141.6, 146.5, "Projects sponsor tournaments from their wallet. Creators tape out cabinets from the browser.", "项目方用钱包赞助锦标赛；创作者在浏览器里流片、上架街机。"],
    [148.0, 153.7, "Each tournament carries a platform fee and a creator fee, both set to zero for Season Zero.", "每场锦标赛都设有平台费和创作者费，第 0 赛季均为零。"],
    [156.6, 166.6, "Under the hood, it's all TapeOut: our own processor, step and eval, ERC-6551 coin boxes, DeWEB hosting, and TapeSend challenges.", "底层全部基于 TapeOut：我们自己的处理器、step 与 eval、ERC-6551 投币箱、DeWEB 托管，以及 TapeSend 挑战。"],
    [170.6, 173.8, "Every machine is a chip. Play it, and check it yourself.", "每一台街机，都是一颗芯片。来玩，也来亲自验证。"],
  ];
  const api = { SCENES, DURATION, VO };
  if (typeof module !== "undefined") module.exports = api;
  else root.SCRIPT = api;
})(typeof window !== "undefined" ? window : globalThis);

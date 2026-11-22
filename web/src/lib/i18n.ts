/**
 * EN/中文 dictionary. `en` defines the key set; `zh` must have exactly the same keys (enforced by the type and
 * by test/i18n.test.ts). Use {name} placeholders for interpolation.
 */
import { createContext, createElement, useCallback, useContext, useMemo, useState, type ReactNode } from "react";

export type Lang = "en" | "zh";

const en = {
  "app.name": "COIN-OP",
  "app.tagline": "An arcade where every machine is a chip on X Layer.",
  "nav.lobby": "Lobby",
  "nav.replay": "Replay",
  "nav.proof": "Proof",
  "nav.about": "About",
  "lang.toggle": "中文",
  "wallet.connect": "Connect OKX Wallet",
  "wallet.soon": "coming soon",
  "badge.demo": "DEMO",
  "badge.mock": "MOCK",
  "badge.onchain": "on chain",
  "badge.notOnchain": "not on chain",

  "lobby.cabinets": "Cabinets",
  "lobby.play": "Play",
  "lobby.cells": "{nand} NAND · {latch} LATCH",
  "lobby.tick": "{hz} Hz · {secs} s rounds",
  "lobby.empty": "No cabinets loaded.",
  "lobby.errors": "Cabinet files that failed validation:",
  "lobby.tournaments": "Tournaments",
  "lobby.noTournaments": "No tournaments are live yet. They open once the contracts are on mainnet.",
  "lobby.demoNote": "The launch cabinets (BIT RAIN, CARRY) are still being built. The DEMO cabinet below is a test circuit that runs on the real simulator.",

  "cab.notFound": "Cabinet not found: {id}",
  "cab.score": "Score",
  "cab.lives": "Lives",
  "cab.tick": "Tick",
  "cab.seed": "Seed",
  "cab.over": "GAME OVER",
  "cab.timeUp": "TIME UP",
  "cab.ready": "READY",
  "cab.start": "Start",
  "cab.restart": "Play again",
  "cab.newSeed": "New seed",
  "cab.practice": "Practice mode: no wallet, nothing is submitted.",
  "cab.keys": "Keys: ← → move · Z / Space = A · X = B",
  "cab.sound": "Sound",
  "cab.on": "on",
  "cab.off": "off",
  "cab.replayBytes": "Replay: {ticks} ticks, {bytes} bytes packed (+2 bytes seed)",
  "cab.replayHex": "Packed input log (hex)",
  "cab.watch": "Watch replay + die shot",
  "cab.copy": "Copy share link",
  "cab.copied": "Copied",
  "cab.finalScore": "Final score {score}",
  "cab.demoWarn": "DEMO cabinet: a test circuit, not a launch game. Scores here are not eligible for anything.",

  "replay.title": "Replay viewer",
  "replay.none": "No replay in the link. Play a round in a cabinet, then open its replay.",
  "replay.bad": "This replay link could not be decoded: {err}",
  "replay.play": "Play",
  "replay.pause": "Pause",
  "replay.prev": "◀ Tick",
  "replay.next": "Tick ▶",
  "replay.tickOf": "Tick {t} / {n}",
  "replay.score": "Re-executed score: {score}",
  "replay.inputs": "Inputs this tick: {btns}",
  "replay.dieTitle": "Die shot",
  "replay.dieHelp": "Every gate of the chip, placed by logic depth (inputs and latches on the left). Lit = signal 1 at this tick.",
  "replay.legendNand": "NAND",
  "replay.legendLatch": "LATCH (state)",
  "replay.legendIo": "inputs / outputs",
  "replay.lit": "{lit} of {total} cells lit",
  "replay.seed": "Seed {seed}",

  "proof.title": "Proof",
  "proof.intro": "Everything COIN-OP runs on is on X Layer mainnet (chain 196). Check each address and transaction yourself.",
  "proof.contracts": "Contracts",
  "proof.circuits": "Circuits on the COIN-OP processor",
  "proof.setup": "Setup transactions",
  "proof.addr": "Address",
  "proof.tx": "Tx",
  "proof.block": "Block",
  "proof.gas": "Gas",
  "proof.cells": "Cells",
  "proof.explorerNote": "Links open the OKX X Layer explorer.",
  "proof.verifyTitle": "Verify it yourself",
  "proof.verifyIntro": "Your browser reads circuit #{id} from the processor over {rpc} (read-only eth_call, no wallet), rebuilds it in the local simulator, then runs {n} step() calls with random inputs on chain and locally and compares them bit for bit.",
  "proof.verifyRun": "Run verification",
  "proof.verifyRunning": "Running…",
  "proof.verifyMatch": "MATCH: the in-browser simulator agrees with on-chain step() on every tick.",
  "proof.verifyMismatch": "MISMATCH: see the rows below.",
  "proof.verifyError": "Could not finish: {err}",
  "proof.verifyBlock": "Pinned to block {block} (chain id {chain})",
  "proof.verifyNetlist": "Netlist: {bytes} bytes, keccak256 {hash}",
  "proof.verifyInfo": "circuitInfo on chain: nIn {nIn}, nOut {nOut}, nState {nState}, gates {gates} · simulator: {simGates} gates, {simState} state bits",
  "proof.colTick": "#",
  "proof.colState": "state",
  "proof.colIn": "inputs",
  "proof.colChain": "chain (newState, out)",
  "proof.colSim": "simulator",
  "proof.colOk": "ok",

  "about.title": "About COIN-OP",
  "about.p1": "Each COIN-OP cabinet's complete game logic is a sequential circuit of NAND gates and LATCH cells, taped out on the COIN-OP processor with TapeOut on X Layer.",
  "about.p2": "You play in the browser on a bit-exact simulator of that circuit. A run is just a seed and 4 button bits per tick, about 135 bytes for a 45-second round.",
  "about.p3": "Winning runs are re-executed with the processor's own step() before any payout. Prize money sits in each cabinet's ERC-6551 coin box, which only the engine contract can move.",
  "about.p4": "Risk: TapeOut contracts are unaudited. Prize pools are kept small.",
  "about.status": "Status: the processor and two test circuits are live on mainnet. Cabinets, tournaments and payouts are in development; nothing on this site pays out yet.",
} as const;

export type MsgKey = keyof typeof en;

const zh: Record<MsgKey, string> = {
  "app.name": "COIN-OP",
  "app.tagline": "每台机台都是 X Layer 上的一块芯片的街机厅。",
  "nav.lobby": "大厅",
  "nav.replay": "回放",
  "nav.proof": "证明",
  "nav.about": "关于",
  "lang.toggle": "EN",
  "wallet.connect": "连接 OKX 钱包",
  "wallet.soon": "即将推出",
  "badge.demo": "演示",
  "badge.mock": "MOCK",
  "badge.onchain": "已上链",
  "badge.notOnchain": "未上链",

  "lobby.cabinets": "机台",
  "lobby.play": "开始游戏",
  "lobby.cells": "{nand} 个 NAND · {latch} 个 LATCH",
  "lobby.tick": "{hz} Hz · 每局 {secs} 秒",
  "lobby.empty": "没有加载任何机台。",
  "lobby.errors": "以下机台文件未通过校验：",
  "lobby.tournaments": "锦标赛",
  "lobby.noTournaments": "目前还没有进行中的锦标赛。合约部署到主网后开放。",
  "lobby.demoNote": "正式机台（BIT RAIN、CARRY）仍在开发中。下方的演示机台是一个运行在真实模拟器上的测试电路。",

  "cab.notFound": "找不到机台：{id}",
  "cab.score": "得分",
  "cab.lives": "生命",
  "cab.tick": "节拍",
  "cab.seed": "种子",
  "cab.over": "游戏结束",
  "cab.timeUp": "时间到",
  "cab.ready": "准备",
  "cab.start": "开始",
  "cab.restart": "再玩一次",
  "cab.newSeed": "新种子",
  "cab.practice": "练习模式：无需钱包，不会提交任何数据。",
  "cab.keys": "按键：← → 移动 · Z / 空格 = A · X = B",
  "cab.sound": "声音",
  "cab.on": "开",
  "cab.off": "关",
  "cab.replayBytes": "回放：{ticks} 个节拍，打包后 {bytes} 字节（另加 2 字节种子）",
  "cab.replayHex": "打包后的输入记录（十六进制）",
  "cab.watch": "观看回放与芯片图",
  "cab.copy": "复制分享链接",
  "cab.copied": "已复制",
  "cab.finalScore": "最终得分 {score}",
  "cab.demoWarn": "演示机台：这是测试电路，不是正式游戏。此处得分不参与任何奖励。",

  "replay.title": "回放查看器",
  "replay.none": "链接中没有回放。先在机台中玩一局，再打开它的回放。",
  "replay.bad": "无法解析此回放链接：{err}",
  "replay.play": "播放",
  "replay.pause": "暂停",
  "replay.prev": "◀ 上一拍",
  "replay.next": "下一拍 ▶",
  "replay.tickOf": "节拍 {t} / {n}",
  "replay.score": "重新执行得分：{score}",
  "replay.inputs": "本拍输入：{btns}",
  "replay.dieTitle": "芯片图",
  "replay.dieHelp": "芯片中的每个门按逻辑深度排列（输入和锁存器在左侧）。亮起 = 该节拍信号为 1。",
  "replay.legendNand": "NAND",
  "replay.legendLatch": "LATCH（状态）",
  "replay.legendIo": "输入 / 输出",
  "replay.lit": "{total} 个单元中 {lit} 个亮起",
  "replay.seed": "种子 {seed}",

  "proof.title": "证明",
  "proof.intro": "COIN-OP 运行所依赖的一切都在 X Layer 主网（链 ID 196）上。每个地址和交易都可以自行核验。",
  "proof.contracts": "合约",
  "proof.circuits": "COIN-OP 处理器上的电路",
  "proof.setup": "部署交易",
  "proof.addr": "地址",
  "proof.tx": "交易",
  "proof.block": "区块",
  "proof.gas": "Gas",
  "proof.cells": "单元",
  "proof.explorerNote": "链接打开 OKX X Layer 浏览器。",
  "proof.verifyTitle": "自己验证",
  "proof.verifyIntro": "你的浏览器通过 {rpc} 从处理器读取电路 #{id}（只读 eth_call，无需钱包），在本地模拟器中重建，然后用随机输入在链上和本地各执行 {n} 次 step() 并逐位比较。",
  "proof.verifyRun": "开始验证",
  "proof.verifyRunning": "验证中…",
  "proof.verifyMatch": "一致：浏览器内模拟器与链上 step() 每个节拍结果完全相同。",
  "proof.verifyMismatch": "不一致：见下表。",
  "proof.verifyError": "未能完成：{err}",
  "proof.verifyBlock": "固定在区块 {block}（链 ID {chain}）",
  "proof.verifyNetlist": "网表：{bytes} 字节，keccak256 {hash}",
  "proof.verifyInfo": "链上 circuitInfo：nIn {nIn}，nOut {nOut}，nState {nState}，门数 {gates} · 模拟器：{simGates} 个门，{simState} 个状态位",
  "proof.colTick": "#",
  "proof.colState": "状态",
  "proof.colIn": "输入",
  "proof.colChain": "链上（新状态, 输出）",
  "proof.colSim": "模拟器",
  "proof.colOk": "结果",

  "about.title": "关于 COIN-OP",
  "about.p1": "每台 COIN-OP 机台的全部游戏逻辑都是由 NAND 门和 LATCH 单元组成的时序电路，通过 TapeOut 流片到 X Layer 上的 COIN-OP 处理器。",
  "about.p2": "你在浏览器中的逐位精确模拟器上游玩。一局游戏的记录只有一个种子和每个节拍 4 个按键位，45 秒一局约 135 字节。",
  "about.p3": "获胜记录在派奖前会用处理器自身的 step() 重新执行。奖金存放在每台机台的 ERC-6551 投币箱中，只有引擎合约能够转出。",
  "about.p4": "风险提示：TapeOut 合约未经审计。奖池规模保持较小。",
  "about.status": "现状：处理器和两个测试电路已在主网上线。机台、锦标赛和派奖仍在开发中；本网站目前不进行任何派奖。",
};

export const DICT: Record<Lang, Record<MsgKey, string>> = { en, zh };

export function translate(lang: Lang, key: MsgKey, vars?: Record<string, string | number>): string {
  const s = DICT[lang][key] ?? DICT.en[key] ?? key;
  return vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s;
}

const STORE_KEY = "coinop.lang";

function initialLang(): Lang {
  try {
    const v = localStorage.getItem(STORE_KEY);
    if (v === "en" || v === "zh") return v;
  } catch {
    /* storage blocked */
  }
  return typeof navigator !== "undefined" && /^zh/i.test(navigator.language) ? "zh" : "en";
}

type Ctx = { lang: Lang; setLang: (l: Lang) => void; t: (k: MsgKey, v?: Record<string, string | number>) => string };
const I18nCtx = createContext<Ctx | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(initialLang);
  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    try {
      localStorage.setItem(STORE_KEY, l);
    } catch {
      /* ignore */
    }
    document.documentElement.lang = l === "zh" ? "zh-CN" : "en";
  }, []);
  const value = useMemo<Ctx>(() => ({ lang, setLang, t: (k, v) => translate(lang, k, v) }), [lang, setLang]);
  return createElement(I18nCtx.Provider, { value }, children);
}

export function useI18n(): Ctx {
  const c = useContext(I18nCtx);
  if (!c) throw new Error("useI18n outside I18nProvider");
  return c;
}

/** Pick the active language from a {en, zh} pair. */
export const pick = (lang: Lang, t: { en: string; zh: string } | undefined) => (t ? t[lang] || t.en : "");

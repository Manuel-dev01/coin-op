// Writes the voice-over deliverables from script.js: SRT subtitles (EN, 中文) and the timestamped script document.
//   node subs.mjs [outDir]     (default: ../../submission)
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const sandbox = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(here, "script.js"), "utf8"), sandbox);
const { SCENES, VO, DURATION } = sandbox.window.SCRIPT;
const outDir = path.resolve(process.argv[2] ?? path.join(here, "../../submission"));
fs.mkdirSync(outDir, { recursive: true });

const ts = (s, sep = ",") => {
  const ms = Math.round(s * 1000), h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000), sec = Math.floor((ms % 60000) / 1000);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}${sep}${String(ms % 1000).padStart(3, "0")}`;
};
const mmss = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
for (const [lang, col] of [["en", 2], ["zh", 3]]) {
  const srt = VO.map((c, k) => `${k + 1}\n${ts(c[0])} --> ${ts(c[1])}\n${c[col]}\n`).join("\n");
  fs.writeFileSync(path.join(outDir, `coinop-demo.${lang}.srt`), srt);
}

// What is on screen in each scene (matches demo.html).
const SCREEN = {
  open: "BIT RAIN's 8×8 screen plays a recorded run of the real netlist; it slides left and the die shot of all 519 cells lights up live. Counters: 449 NAND, 70 LATCH. Title: \"The game is a chip.\" Circuit #4 on the COIN-OP processor.",
  problem: "\"Online prize games run on trust.\" Four red cards: Modded clients · Faked scores · A server picks the winner · Prizes that never arrive. Then: \"What if the game itself could check the score?\"",
  built: "Left: the real BIT RAIN Verilog scrolling. Arrow \"Yosys/ABC\" → 519 cells forming (449 amber NAND, 70 cyan LATCH). Arrow \"tapeout()\" → the CIRCUIT #4 NFT card with its tx and block. Bottom terminal: rebuild-onchain.ts prints MATCH for CARRY and BIT RAIN, byte for byte.",
  arcade: "Browser window on 1-2-441.tapekit.org (1.2.441.tape on DeWEB). The live landing: hero autoplay, then scrolling into the machine (\"The screen is the chip\", the referee pins view, \"The coin box pays\"). Side notes: Site files live on X Layer · Screen = output pins · Presses = input pins · Claim = input bits · Prize = in the coin box.",
  play: "Left: the live BIT RAIN practice page, played by the site's own bot logic (score climbing). Right: a phone showing the site in 中文 (OKX Wallet in-app browser size), then Tournament #1 in Chinese.",
  tourney: "Tournament #1 on the live site: pool 24.661289 USDT0, the coin box address, prizes 50/30/20, rules. Highlights: the pool, the ERC-6551 coin box. Notes: Only CabinetEngine can move it · Sealed until the close · Reveal, then 30-min challenge.",
  verify: "Labelled MAINNET FORK · REAL TAPEOUT + COIN-OP CONTRACTS · TEST CABINET, with the forge command. Leaderboard: Player A 49, Player B 29, then Player C 999 jumps to #1. Watchtower panel: challenge, step() rows tick through, gas counts to 9,780,245, verdict WrongScore. Player C is struck out (bond to challenger). Coin box 100 USDT0 pays 1st 50, 2nd 25, creator 10, platform 5, unfilled 3rd back to sponsor 10 → 0.00.",
  proof: "The live Proof page: Run verification on BIT RAIN #4. Steps check off (latest block, netlist downloaded, rebuilt 519/519, 8 random step() calls); the RPC wait is sped up 2.2× (labelled). Result: MATCH · browser and chain agree.",
  grow: "Two windows: the Sponsor page (pool typed in, payout split computed by contract rules) and the Create page (a cabinet file uploaded, checks pass, tape-out panel). Chips: Platform fee · Creator fee · Season 0: both 0% · Paid-entry pools: off in v0.",
  stack: "Six tiles light up: Processor + transistors · step()/eval() · ERC-6551 containers · DeWEB + TapeKit · TapeSend · Verilog → cells. Below: SEASON 0 · READ FROM CHAIN with the block number: circuits, cabinets, tournaments, USDT0 in coin boxes.",
  close: "COIN-OP logo over a live BIT RAIN screen. \"Every machine is a chip.\" / 每一台街机，都是一颗芯片。 Play: 1-2-441.tapekit.org · github.com/Manuel-dev01/coin-op · @coinop_tape.",
};

const words = (s) => s.split(/\s+/).filter(Boolean).length;
let md = `# COIN-OP demo video: voice-over script

Length **${mmss(DURATION)}** (${DURATION} s), 1920×1080, 30 fps. The video carries a music bed with sound cues; record the
voice to these timestamps and it lines up with what is on screen. Each line has a window; start on the timestamp and
finish before the next one. Lines are written for a calm, measured read (about 150 words a minute).

**Files** (in brand/demo/out/ and this folder):
- \`coinop-demo.mp4\`: the video with the music bed, no subtitles (put the voice on top of this one)
- \`coinop-demo-subs-zh.mp4\`: the same with 中文 subtitles burned in (the submission asks for Chinese subtitles)
- \`music.wav\`: the music bed alone, if you want to remix levels (keep the voice about 8–10 dB above it)
- \`coinop-demo.en.srt\`, \`coinop-demo.zh.srt\`: subtitles with the same timings, for YouTube or your editor

**Delivery.** Confident and unhurried, like a product keynote, not an ad. Smile on "COIN-OP" and on the last line. Short
pause at every full stop. Pronunciations:
- **X Layer**: "ex layer".
- **TapeOut**: "tape-out".
- **Yosys**: "YOH-sis".
- **NAND**: "nand".
- **USDT0**: "U-S-D-T zero".
- **ERC-6551**: "E-R-C sixty-five fifty-one".
- **DeWEB**: "dee-web".
- **step function**: "step function".
- **999**: "nine ninety-nine".

**AI voice.** Pick a mature, warm narrator voice (for example a documentary-style male or female voice in ElevenLabs).
Suggested settings:
- stability about 0.5, similarity about 0.75, style low;
- generate line by line and place each clip at its timestamp.

**Facts behind the lines.** Every number on screen comes from the chain or from a script in the repo:
- the netlist runs and die shot use the real BIT RAIN netlist (chain-checked with step());
- the fork-test numbers come from \`forge test … CoinOpFlow -vv\`;
- the Season 0 numbers come from \`scripts/metrics.ts\` at the block shown;
- the site footage is a recording of the live mainnet site.

---

`;
for (const sc of SCENES) {
  const next = SCENES[SCENES.indexOf(sc) + 1]?.t ?? DURATION;
  md += `## ${mmss(sc.t)}–${mmss(next)} · ${sc.title}\n*${sc.zh}*\n\n**On screen:** ${SCREEN[sc.id]}\n\n| Time | Voice-over | 中文字幕 |\n|---|---|---|\n`;
  for (const c of VO.filter((c) => c[0] >= sc.t && c[0] < next)) md += `| ${mmss(c[0])}–${mmss(c[1])} | ${c[2]} | ${c[3]} |\n`;
  md += "\n";
}
const total = VO.reduce((s, c) => s + words(c[2]), 0);
md += `---\n${VO.length} lines, ${total} words.\n`;
fs.writeFileSync(path.join(outDir, "DEMO_SCRIPT.md"), md);
for (const c of VO) { const w = words(c[2]), d = c[1] - c[0]; if (w / d > 3.0) console.log("fast line", (w / d).toFixed(2), "w/s:", c[2]); }
console.log("wrote", outDir, VO.length, "lines", total, "words");

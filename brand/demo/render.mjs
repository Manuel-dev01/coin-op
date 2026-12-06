// Renders demo.html frame by frame with headless Chrome.
//   node render.mjs preview <t,t,...|step>  -> out/sheet.jpg (stills at those times, or every <step> s)
//   node render.mjs full [zh|en] [from to]  -> out/video[-subs-zh].mp4 (silent, 30 fps H.264), or a time range
//   node render.mjs check                   -> draws every frame without encoding (catches a broken frame early)
// Needs playwright-core and ffmpeg-static (REEL_DEPS, as in brand/reel).
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const deps = process.env.REEL_DEPS ?? path.resolve(here, "../../../ferry/launch/node_modules");
const { chromium } = await import(pathToFileURL(path.join(deps, "playwright-core/index.mjs")).href);
const ffmpeg = (await import(pathToFileURL(path.join(deps, "ffmpeg-static/index.js")).href)).default;
const out = path.join(here, "out");
fs.mkdirSync(out, { recursive: true });
const mode = process.argv[2] ?? "preview";
const subs = mode === "full" && ["zh", "en"].includes(process.argv[3]) ? process.argv[3] : null;

const browser = await chromium.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", args: ["--allow-file-access-from-files"] });
const page = await (await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 })).newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
await page.goto(pathToFileURL(path.join(here, "demo.html")).href + (subs ? `?subs=${subs}` : ""));
const faces = ['400 40px "Coinop Sans"', '500 40px "Coinop Sans"', '600 40px "Coinop Sans"', '500 40px "Coinop Mono"', '600 40px "Coinop Mono"', '400 40px "Coinop Pixel"'];
await page.evaluate((f) => Promise.all(f.map((x) => document.fonts.load(x))).then(() => document.fonts.ready), faces);
if ((await page.evaluate((f) => f.map((x) => document.fonts.check(x)), faces)).includes(false)) throw new Error("a font did not load");
const { FPS, DURATION } = await page.evaluate(() => window.DEMO_META);
fs.writeFileSync(path.join(out, "cues.json"), JSON.stringify(await page.evaluate(() => window.DEMO_META.CUES)));
const frame = async (t) => {
  await page.evaluate((t) => window.render(t), t);
  if (errors.length) throw new Error(errors.join("\n"));
};

if (mode === "check") {
  // Draws every frame without encoding, so a broken frame shows up before a long render.
  const t0 = Date.now(), n = Math.round(DURATION * FPS);
  for (let f = 0; f < n; f++) await frame(f / FPS);
  console.log("check ok", n, "frames", ((Date.now() - t0) / 1000).toFixed(0) + "s");
} else if (mode === "preview") {
  const arg = process.argv[3] ?? "6";
  const times = arg.includes(",") ? arg.split(",").map(Number) : Array.from({ length: Math.ceil(DURATION / Number(arg)) }, (_, k) => k * Number(arg));
  const dir = path.join(out, "preview");
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir);
  const names = [];
  for (const t of times) {
    await frame(t);
    const name = `p${String(Math.round(t * 100)).padStart(6, "0")}.jpg`;
    await page.screenshot({ path: path.join(dir, name), type: "jpeg", quality: 82 });
    names.push([name, t]);
  }
  const html = `<body style="margin:0;background:#222;display:flex;flex-wrap:wrap;gap:6px;padding:6px;width:1940px">${names.map(([n, t]) => `<div style="position:relative"><img src="${n}" width="636"><span style="position:absolute;left:4px;top:2px;color:#ff0;font:bold 16px monospace;background:#000">${t.toFixed(1)}</span></div>`).join("")}</body>`;
  fs.writeFileSync(path.join(dir, "sheet.html"), html);
  const sp = await browser.newPage({ viewport: { width: 1952, height: 900 } });
  await sp.goto(pathToFileURL(path.join(dir, "sheet.html")).href);
  await sp.waitForTimeout(800);
  await sp.screenshot({ path: path.join(out, "sheet.jpg"), fullPage: true, type: "jpeg", quality: 80 });
  console.log("sheet", path.join(out, "sheet.jpg"), names.length);
} else {
  const from = Number(process.argv[subs ? 4 : 3] ?? 0), to = Number(process.argv[subs ? 5 : 4] ?? DURATION);
  const file = path.join(out, `video${subs ? "-subs-" + subs : ""}${from || to !== DURATION ? `-${from}-${to}` : ""}.mp4`);
  const enc = spawn(ffmpeg, ["-y", "-f", "image2pipe", "-framerate", String(FPS), "-c:v", "mjpeg", "-i", "-",
    "-c:v", "libx264", "-preset", "slow", "-crf", "16", "-pix_fmt", "yuv420p", "-r", String(FPS), "-movflags", "+faststart", file],
    { stdio: ["pipe", "ignore", "pipe"] });
  let err = "";
  enc.stderr.on("data", (d) => (err = (err + d).slice(-2000)));
  const done = new Promise((r) => enc.on("close", r));
  const f0 = Math.round(from * FPS), f1 = Math.round(to * FPS), t0 = Date.now();
  for (let f = f0; f < f1; f++) {
    await frame(f / FPS);
    const buf = await page.screenshot({ type: "jpeg", quality: 95 });
    if (!enc.stdin.write(buf)) await new Promise((r) => enc.stdin.once("drain", r));
    if (f % 300 === 0) console.log(`frame ${f}/${f1} ${((Date.now() - t0) / 1000).toFixed(0)}s`);
  }
  enc.stdin.end();
  if ((await done) !== 0) { console.error(err); process.exit(1); }
  console.log("video", file);
}
await browser.close();

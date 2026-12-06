// Renders reel.html (and the thread cards in cards.html) frame by frame with headless Chrome.
//   node render.mjs preview [step]   -> contact sheet of stills every <step> s: out/sheet.png
//   node render.mjs full             -> out/video.mp4 (silent, 30 fps, H.264) and out/cues.json
//   node render.mjs cards [lang]     -> out/card-<n>-<lang>.png for every card in cards.html (lang en | zh)
// Needs playwright-core and ffmpeg-static. They are not repo dependencies: point REEL_DEPS at a node_modules that has
// them (default: the author's ../ferry/launch/node_modules).
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const deps = process.env.REEL_DEPS ?? path.resolve(here, "../../../ferry/launch/node_modules");
const { chromium } = await import(pathToFileURL(path.join(deps, "playwright-core/index.mjs")).href);
const ffmpeg = (await import(pathToFileURL(path.join(deps, "ffmpeg-static/index.js")).href)).default;
const chrome = process.env.REEL_CHROME ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";

const out = path.join(here, "out");
const mode = process.argv[2] ?? "preview";
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: chrome });
const url = (f, q = "") => pathToFileURL(path.join(here, f)).href + q;
const faces = ['400 40px "Coinop Sans"', '500 40px "Coinop Sans"', '600 40px "Coinop Sans"', '500 40px "Coinop Mono"', '600 40px "Coinop Mono"', '400 40px "Coinop Pixel"'];
async function ready(page) {
  await page.evaluate((faces) => Promise.all(faces.map((f) => document.fonts.load(f))).then(() => document.fonts.ready), faces);
  const ok = await page.evaluate((faces) => faces.map((f) => document.fonts.check(f)), faces);
  if (ok.includes(false)) throw new Error("a font did not load: " + JSON.stringify(ok));
}

if (mode === "cards") {
  const lang = process.argv[3] ?? "en";
  const page = await (await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 })).newPage();
  page.on("pageerror", (e) => { throw e; });
  await page.goto(url("cards.html", `?lang=${lang}`));
  await ready(page);
  const n = await page.evaluate(() => document.querySelectorAll(".card").length);
  for (let k = 0; k < n; k++) {
    const el = (await page.$$(".card"))[k];
    const file = path.join(out, `card-${k + 1}-${lang}.png`);
    await el.screenshot({ path: file });
    console.log(file);
  }
} else {
  const page = await (await browser.newContext({ viewport: { width: 1080, height: 1080 }, deviceScaleFactor: 1 })).newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(url("reel.html"));
  await ready(page);
  const { FPS, DURATION } = await page.evaluate(() => window.REEL);
  fs.writeFileSync(path.join(out, "cues.json"), JSON.stringify(await page.evaluate(() => window.CUES)));
  const frame = async (t) => {
    await page.evaluate((t) => window.render(t), t);
    if (errors.length) throw new Error(errors.join("\n"));
  };
  if (mode === "preview") {
    const step = Number(process.argv[3] ?? 1);
    const dir = path.join(out, "preview");
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir);
    const names = [];
    for (let t = 0; t < DURATION; t += step) {
      await frame(t);
      const name = `p${String(Math.round(t * 100)).padStart(5, "0")}.jpg`;
      await page.screenshot({ path: path.join(dir, name), type: "jpeg", quality: 80 });
      names.push([name, t]);
    }
    const html = `<body style="margin:0;background:#222;display:flex;flex-wrap:wrap;gap:6px;padding:6px;width:1660px">${names
      .map(([n, t]) => `<div style="position:relative"><img src="${n}" width="320"><span style="position:absolute;left:4px;top:2px;color:#ff0;font:bold 14px monospace;background:#000">${t.toFixed(2)}</span></div>`)
      .join("")}</body>`;
    fs.writeFileSync(path.join(dir, "sheet.html"), html);
    const sp = await browser.newPage({ viewport: { width: 1672, height: 900 } });
    await sp.goto(pathToFileURL(path.join(dir, "sheet.html")).href);
    await sp.waitForTimeout(600);
    await sp.screenshot({ path: path.join(out, "sheet.png"), fullPage: true });
    console.log("sheet", path.join(out, "sheet.png"), names.length, "frames");
  } else {
    const total = Math.round(FPS * DURATION);
    const enc = spawn(ffmpeg, ["-y", "-f", "image2pipe", "-framerate", String(FPS), "-c:v", "png", "-i", "-",
      "-c:v", "libx264", "-preset", "slow", "-crf", "17", "-pix_fmt", "yuv420p", "-r", String(FPS), path.join(out, "video.mp4")],
      { stdio: ["pipe", "ignore", "pipe"] });
    let err = "";
    enc.stderr.on("data", (d) => (err = (err + d).slice(-2000)));
    const done = new Promise((r) => enc.on("close", r));
    const t0 = Date.now();
    for (let f = 0; f < total; f++) {
      await frame(f / FPS);
      const buf = await page.screenshot({ type: "png" });
      if (!enc.stdin.write(buf)) await new Promise((r) => enc.stdin.once("drain", r));
      if (f % 90 === 0) console.log(`frame ${f}/${total} ${((Date.now() - t0) / 1000).toFixed(0)}s`);
    }
    enc.stdin.end();
    if ((await done) !== 0) { console.error(err); process.exit(1); }
    console.log("video", path.join(out, "video.mp4"));
  }
}
await browser.close();

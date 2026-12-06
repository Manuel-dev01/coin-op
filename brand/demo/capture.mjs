// Records the live site (https://1-2-441.tapekit.org/, X Layer mainnet) for the demo video with Chrome's screencast.
// Nothing is mocked: every frame is the deployed site reading mainnet. No wallet is connected and nothing is sent.
//   node capture.mjs [shot ...]      -> capture/<shot>/f00000.jpg ... and capture/<shot>/index.json (30 fps resampled)
// Shots: landing play tournament proof sponsor create phone watchtower
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const deps = process.env.REEL_DEPS ?? path.resolve(here, "../../../ferry/launch/node_modules");
const { chromium } = await import(pathToFileURL(path.join(deps, "playwright-core/index.mjs")).href);
const SITE = "https://1-2-441.tapekit.org/";
const FPS = 30;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe" });
const desktop = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5, timezoneId: "UTC", locale: "en-US" });
const phone = await browser.newContext({
  viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, timezoneId: "Asia/Shanghai", locale: "zh-CN",
  userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
});
await phone.addInitScript(() => { try { localStorage.setItem("coinop.lang", "zh"); } catch {} });

async function open(ctx, hash = "") {
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log("  pageerror", String(e).slice(0, 200)));
  await page.goto(SITE + (hash ? "#/" + hash : ""), { waitUntil: "load", timeout: 120000 });
  await page.waitForFunction(() => document.body.innerText.length > 150, null, { timeout: 120000 });
  await sleep(2500);
  return page;
}

/** Record `fn(page)` with the screencast; frames are resampled to FPS by wall-clock time. */
async function record(name, page, fn, maxWidth) {
  const dir = path.join(here, "capture", name);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const cdp = await page.context().newCDPSession(page);
  const raw = [];
  cdp.on("Page.screencastFrame", async (f) => {
    const file = `r${String(raw.length).padStart(5, "0")}.jpg`;
    raw.push({ file, t: f.metadata.timestamp });
    fs.writeFileSync(path.join(dir, file), Buffer.from(f.data, "base64"));
    try { await cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }); } catch {}
  });
  const vp = page.viewportSize();
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: maxWidth ?? Math.round(vp.width * 1.5), maxHeight: 3000, everyNthFrame: 1 });
  const t0 = Date.now() / 1000;
  await fn(page);
  const t1 = Date.now() / 1000;
  await cdp.send("Page.stopScreencast");
  await sleep(300);
  if (!raw.length) throw new Error(name + ": no frames");
  const n = Math.floor((t1 - t0) * FPS);
  const frames = [];
  let j = 0;
  for (let i = 0; i < n; i++) {
    const t = t0 + i / FPS;
    while (j + 1 < raw.length && raw[j + 1].t <= t) j++;
    frames.push(raw[j].file);
  }
  fs.writeFileSync(path.join(dir, "index.json"), JSON.stringify({ fps: FPS, duration: n / FPS, frames }));
  console.log(`${name}: ${raw.length} raw frames, ${n} at ${FPS} fps (${(n / FPS).toFixed(1)} s)`);
}

/** Smooth scroll to y over ms (ease in-out), in the page. */
const scrollTo = (page, y, ms) => page.evaluate(([y, ms]) => new Promise((done) => {
  const y0 = window.scrollY, t0 = performance.now();
  const f = (now) => {
    const u = Math.min(1, (now - t0) / ms), e = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
    window.scrollTo(0, y0 + (y - y0) * e);
    u < 1 ? requestAnimationFrame(f) : done();
  };
  requestAnimationFrame(f);
}), [y, ms]);

/** The site's own BIT RAIN heuristic (web/src/engine/bots.ts) on the live DOM grid: a lit cell is an object. */
async function botPlay(page, ms) {
  const end = Date.now() + ms;
  let held = null;
  while (Date.now() < end) {
    const lit = await page.evaluate(() => {
      const grids = [...document.querySelectorAll('[role="img"]')].filter((g) => g.children.length === 64);
      const g = grids.sort((a, b) => b.getBoundingClientRect().width - a.getBoundingClientRect().width)[0];
      return g ? [...g.children].map((c) => (c.style.opacity === "1" ? 1 : 0)) : null;
    });
    let key = null;
    if (lit) {
      const at = (x, y) => lit[y * 8 + x] === 1;
      let px = 3;
      for (let x = 0; x < 8; x++) if (at(x, 7)) { px = x; break; }
      for (let y = 6; y >= 1 && key === null; y--) {
        const lanes = [0, 1, 2, 3, 4, 5, 6, 7].filter((x) => at(x, y));
        if (!lanes.length) continue;
        const pair = lanes.length >= 2 && lanes[0] % 2 === 0 && lanes[1] === lanes[0] + 1;
        if (pair) { if (y >= 4 && (px === lanes[0] || px === lanes[1])) key = px < 4 ? "ArrowRight" : "ArrowLeft"; continue; }
        const d = Math.sign(lanes[0] - px);
        key = d < 0 ? "ArrowLeft" : d > 0 ? "ArrowRight" : "";
      }
    }
    if (key !== held) {
      if (held) await page.keyboard.up(held);
      if (key) await page.keyboard.down(key);
      held = key || null;
    }
    await sleep(60);
  }
  if (held) await page.keyboard.up(held);
}

const shots = {
  async landing() {
    const page = await open(desktop);
    await record("landing", page, async (p) => {
      await sleep(4500);
      for (const [y, dwell] of [[1150, 3500], [2250, 3500], [3600, 3500], [5200, 4000]]) { await scrollTo(p, y, 1600); await sleep(dwell); }
    });
    await page.close();
  },
  async play() {
    const page = await open(desktop, "cabinet/bit-rain");
    await record("play", page, async (p) => {
      await sleep(1200);
      await p.keyboard.press("ArrowRight");
      await botPlay(p, 22000);
    });
    await page.close();
  },
  async tournament() {
    const page = await open(desktop, "tournaments");
    await record("tournament", page, async (p) => {
      await sleep(3500);
      await p.evaluate(() => { location.hash = "#/tournament/1"; });
      await sleep(5500);
      await scrollTo(p, 330, 2500);
      await sleep(3500);
    });
    await page.close();
  },
  async proof() {
    const page = await open(desktop, "proof");
    await page.getByRole("button", { name: /run verification/i }).waitFor({ timeout: 60000 });
    await sleep(1000);
    await record("proof", page, async (p) => {
      await sleep(2000);
      await p.getByRole("button", { name: /run verification/i }).click();
      await sleep(17000);
    });
    await page.close();
  },
  async sponsor() {
    const page = await open(desktop, "sponsor");
    await record("sponsor", page, async (p) => {
      await sleep(2500);
      const pool = p.locator("input").first();
      await pool.click();
      await pool.press("Control+A");
      await pool.type("100", { delay: 220 });
      await sleep(1800);
      await p.getByText("Top 10", { exact: true }).click();
      await sleep(2200);
      await p.getByText("Top 3", { exact: true }).click();
      await sleep(2500);
    });
    await page.close();
  },
  async create() {
    const page = await open(desktop, "create");
    await record("create", page, async (p) => {
      await sleep(3000);
      const input = p.locator('input[type="file"]').first();
      await input.setInputFiles(path.resolve(here, "../../web/src/cabinets/carry.json"));
      await sleep(3500);
      await scrollTo(p, 600, 2500);
      await sleep(4000);
    });
    await page.close();
  },
  async phone() {
    const page = await open(phone);
    await record("phone", page, async (p) => {
      await sleep(4500);
      await scrollTo(p, 900, 1800);
      await sleep(2500);
      await p.evaluate(() => { location.hash = "#/tournament/1"; window.scrollTo(0, 0); });
      await sleep(5000);
    }, 1170);
    await page.close();
  },
  async watchtower() {
    const page = await desktop.newPage();
    await page.goto("https://watchtower-production-4c9ee657.up.railway.app/", { waitUntil: "load", timeout: 60000 });
    await sleep(1500);
    await record("watchtower", page, async (p) => { await sleep(3000); await scrollTo(p, 500, 2500); await sleep(2500); });
    await page.close();
  },
};

const want = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(shots);
for (const s of want) {
  console.log("shot", s);
  await shots[s]();
}
await browser.close();

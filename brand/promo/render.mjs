// Renders a promo card in this folder to out/<name>-<lang>.png with headless Chrome.
//   node render.mjs t4 en   -> out/t4-en.png
// Same deps as ../reel/render.mjs: REEL_DEPS (playwright-core) and REEL_CHROME.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const deps = process.env.REEL_DEPS ?? path.resolve(here, "../../../ferry/launch/node_modules");
const { chromium } = await import(pathToFileURL(path.join(deps, "playwright-core/index.mjs")).href);
const chrome = process.env.REEL_CHROME ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";

const [name = "t4", lang = "en"] = process.argv.slice(2);
const out = path.join(here, "out");
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: chrome });
const page = await (await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 })).newPage();
page.on("pageerror", (e) => { throw e; });
await page.goto(pathToFileURL(path.join(here, `${name}.html`)).href + `?lang=${lang}`);
const faces = ['400 40px "Coinop Sans"', '600 40px "Coinop Sans"', '500 40px "Coinop Mono"', '600 40px "Coinop Mono"', '400 40px "Coinop Pixel"'];
await page.evaluate((f) => Promise.all(f.map((x) => document.fonts.load(x))).then(() => document.fonts.ready), faces);
const file = path.join(out, `${name}-${lang}.png`);
await (await page.$(".card")).screenshot({ path: file });
console.log(file);
await browser.close();

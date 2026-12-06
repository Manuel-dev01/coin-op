// Synthesizes the demo's music bed (no licensed music: square/triangle/noise voices) and muxes it under the video.
// It is mixed low so a voice-over sits on top. Event sounds follow demo.html's on-screen timings.
//   node audio.mjs            -> out/music.wav, out/coinop-demo.mp4 (and out/coinop-demo-subs-zh.mp4 if rendered)
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const deps = process.env.REEL_DEPS ?? path.resolve(here, "../../../ferry/launch/node_modules");
const ffmpeg = (await import(pathToFileURL(path.join(deps, "ffmpeg-static/index.js")).href)).default;
const S = JSON.parse(fs.readFileSync(path.join(here, "out", "cues.json"), "utf8"));
const DEMO = JSON.parse(fs.readFileSync(path.join(here, "data.js"), "utf8").replace(/^window\.DEMO = /, "").replace(/;\s*$/, ""));

const SR = 48000, DUR = 176, N = SR * DUR;
const L = new Float32Array(N), R = new Float32Array(N);
const BPM = 96, BEAT = 60 / BPM, BAR = 4 * BEAT;
const hz = (m) => 440 * 2 ** ((m - 69) / 12);
let seed = 11;
const noise = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2147483648) - 1;
const add = (i, v, pan = 0) => { if (i >= 0 && i < N) { L[i] += v * (1 - Math.max(0, pan)); R[i] += v * (1 + Math.min(0, pan)); } };
function voice(t0, dur, midi, { wave = "square", vol = 0.1, pan = 0, duty = 0.5, attack = 0.005, release = 0.08, vib = 0 } = {}) {
  const i0 = Math.round(t0 * SR), n = Math.round((dur + release) * SR); let ph = 0;
  for (let k = 0; k < n; k++) {
    const t = k / SR, f = hz(midi) * (1 + vib * Math.sin(2 * Math.PI * 5 * t));
    ph = (ph + f / SR) % 1;
    const s = wave === "square" ? (ph < duty ? 1 : -1) : wave === "tri" ? 4 * Math.abs(ph - 0.5) - 1 : Math.sin(2 * Math.PI * ph);
    const env = Math.min(1, t / attack) * (t < dur ? 1 : Math.max(0, 1 - (t - dur) / release));
    add(i0 + k, s * env * vol, pan);
  }
}
function kick(t0, vol = 0.35) { const i0 = Math.round(t0 * SR); let ph = 0; for (let k = 0; k < SR * 0.25; k++) { const t = k / SR; ph += (48 + 100 * Math.exp(-t * 30)) / SR; add(i0 + k, Math.sin(2 * Math.PI * ph) * Math.exp(-t * 14) * vol); } }
function hat(t0, vol = 0.03, len = 0.035) { const i0 = Math.round(t0 * SR); let prev = 0; for (let k = 0; k < SR * len; k++) { const x = noise(); add(i0 + k, (x - prev) * Math.exp(-k / (SR * len * 0.3)) * vol, 0.3); prev = x; } }
function swell(t1, len = 1.2, vol = 0.08) { const i0 = Math.round((t1 - len) * SR); let lp = 0; for (let k = 0; k < SR * len; k++) { const u = k / (SR * len); lp += (0.02 + 0.4 * u * u) * (noise() - lp); add(i0 + k, lp * u * u * vol * 3, Math.sin(u * 5) * 0.4); } }
function thud(t0, vol = 0.3) { const i0 = Math.round(t0 * SR); let lp = 0, ph = 0; for (let k = 0; k < SR * 0.9; k++) { const t = k / SR; lp += 0.05 * (noise() - lp); ph += 42 / SR; add(i0 + k, (Math.sin(2 * Math.PI * ph) * 0.8 + lp) * Math.exp(-t * 4) * vol); } }
const coin = (t, vol = 0.06) => { voice(t, 0.07, 83, { vol }); voice(t + 0.07, 0.25, 88, { vol, release: 0.2 }); };
const blip = (t, m = 84, vol = 0.04) => voice(t, 0.04, m, { vol, duty: 0.25, release: 0.03 });

// Harmony: Am F C G (A minor), one bar each. Sections choose which layers play.
const prog = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]];
const inScene = (t, a, b) => t >= S[a] - 0.01 && t < (b ? S[b] : DUR);
for (let bar = 0; bar * BAR < DUR - 2; bar++) {
  const t = bar * BAR, ch = prog[bar % 4];
  const quiet = inScene(t, "problem", "built"); // problem: pad and drone only
  const tense = inScene(t, "verify", "proof");
  const close = inScene(t, "close");
  // pad: soft triangle chord
  for (const m of ch) voice(t, BAR * 0.98, m + 12, { wave: "tri", vol: close ? 0.03 : 0.024, attack: 0.5, release: 0.6, vib: 0.002 });
  if (close) continue;
  // bass
  if (t >= S.built - 0.01 && !quiet) for (let b = 0; b < (tense ? 8 : 4); b++) voice(t + b * BEAT / (tense ? 2 : 1), tense ? 0.14 : 0.3, ch[0] - 12, { wave: "tri", vol: 0.1 });
  if (quiet || t < S.open + 0.01) voice(t, BAR, ch[0] - 24, { wave: "sine", vol: 0.06, attack: 0.4, release: 0.5 });
  // arpeggio (arcade, play, tourney, grow, stack)
  const arp = ["arcade", "play", "tourney", "grow", "stack"].some((s) => inScene(t, s, { arcade: "play", play: "tourney", tourney: "verify", grow: "stack", stack: "close" }[s]));
  if (arp) for (let s = 0; s < 8; s++) voice(t + s * BEAT / 2, 0.12, ch[s % 3] + 24, { vol: 0.016, duty: 0.125, pan: s % 2 ? 0.35 : -0.35 });
  // drums
  if (t >= S.arcade - 0.01 && !tense) for (let b = 0; b < 4; b++) { kick(t + b * BEAT, b % 2 ? 0.16 : 0.24); hat(t + b * BEAT + BEAT / 2); }
  if (tense) for (let b = 0; b < 8; b++) hat(t + b * BEAT / 2, 0.02);
}
// Open: the cabinet's 6 Hz tick, then the "is a chip" hit
for (let t = 0.4; t < 7.2; t += 1 / 6) blip(t, 96, 0.012);
voice(7.2, 1.2, 69, { vol: 0.05, release: 0.8 }); voice(7.2, 1.2, 76, { vol: 0.04, release: 0.8 });
// Scene swells
for (const k of Object.keys(S)) if (S[k] > 1) swell(S[k], 1.0, 0.05);
// Built: the rebuild MATCH lines (built scene: 15.0 + 0.6k after the scene start)
for (let k = 0; k < 2; k++) { blip(S.built + 15.0 + k * 0.6, 88, 0.035); blip(S.built + 15.06 + k * 0.6, 95, 0.03); }
// Verify: one blip per step() row (13.6 + 5.2 k / n), the verdict thud, then a coin per payout leg (22.4 + 0.7k)
const nT = DEMO.fork.challengeTicks;
for (let k = 0; k < nT; k++) blip(S.verify + 13.6 + (5.2 * (k + 1)) / nT, 81 + (k % 2) * 3, 0.035);
thud(S.verify + 19.6, 0.32);
voice(S.verify + 19.6, 0.9, 45, { vol: 0.05, release: 0.6 }); voice(S.verify + 19.6, 0.9, 48, { vol: 0.045, release: 0.6 });
for (let k = 0; k < 5; k++) coin(S.verify + 22.4 + 0.7 * k + 0.6);
// Proof: the MATCH chime when the result appears (proofT in demo.html: click 2.1 s, 2.2x, MATCH at settledAt)
const pf = DEMO.captures.proof, last = pf.frames[pf.frames.length - 1], done = pf.frames.indexOf(last) / pf.fps;
const matchAt = S.proof + (done - 2.1) / 2.2 + 1.8;
voice(matchAt, 0.12, 84, { vol: 0.04 }); voice(matchAt + 0.1, 0.4, 91, { vol: 0.04, release: 0.3 });
// Close: resolve and a final coin
for (const m of [57, 64, 69, 72]) voice(S.close + 0.4, 6.5, m, { wave: "tri", vol: 0.045, attack: 0.4, release: 1.8 });
coin(S.close + 4.0, 0.05);

// Master: soft clip, fades, normalize to -3 dBFS peak.
let peak = 0;
for (let i = 0; i < N; i++) {
  const t = i / SR, f = Math.min(1, t / 0.5) * Math.min(1, (DUR - t) / 2.0);
  L[i] = Math.tanh(L[i] * 1.1) * f; R[i] = Math.tanh(R[i] * 1.1) * f;
  peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
}
const gn = 0.708 / (peak || 1);
const buf = Buffer.alloc(44 + N * 4);
buf.write("RIFF", 0); buf.writeUInt32LE(36 + N * 4, 4); buf.write("WAVE", 8); buf.write("fmt ", 12);
buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22); buf.writeUInt32LE(SR, 24);
buf.writeUInt32LE(SR * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34); buf.write("data", 36); buf.writeUInt32LE(N * 4, 40);
for (let i = 0; i < N; i++) { buf.writeInt16LE(Math.round(L[i] * gn * 32767), 44 + i * 4); buf.writeInt16LE(Math.round(R[i] * gn * 32767), 46 + i * 4); }
const wav = path.join(here, "out", "music.wav");
fs.writeFileSync(wav, buf);
console.log("music", wav);
for (const [v, o] of [["video.mp4", "coinop-demo.mp4"], ["video-subs-zh.mp4", "coinop-demo-subs-zh.mp4"], ["video-subs-en.mp4", "coinop-demo-subs-en.mp4"]]) {
  const src = path.join(here, "out", v);
  if (!fs.existsSync(src)) continue;
  const dst = path.join(here, "out", o);
  const r = spawnSync(ffmpeg, ["-y", "-i", src, "-i", wav, "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart", dst], { encoding: "utf8" });
  if (r.status !== 0) { console.error(r.stderr.slice(-1500)); process.exit(1); }
  console.log("video", dst, (fs.statSync(dst).size / 1e6).toFixed(1), "MB");
}

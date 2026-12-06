// Synthesizes the reel's soundtrack and muxes it onto out/video.mp4 -> out/coinop-launch-reel.mp4.
// Everything is generated here (square/triangle/noise voices), so there is no licensed music. Timings follow the scene
// cuts in reel.html (out/cues.json) and its on-screen events.
//   node audio.mjs
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const deps = process.env.REEL_DEPS ?? path.resolve(here, "../../../ferry/launch/node_modules");
const ffmpeg = (await import(pathToFileURL(path.join(deps, "ffmpeg-static/index.js")).href)).default;
const S = JSON.parse(fs.readFileSync(path.join(here, "out", "cues.json"), "utf8"));

const SR = 48000, DUR = 30, N = SR * DUR;
const L = new Float32Array(N), R = new Float32Array(N);
const BEAT = 0.5; // 120 BPM
const hz = (m) => 440 * 2 ** ((m - 69) / 12);
let seed = 7;
const noise = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2147483648) - 1;
const add = (i, v, pan = 0) => { if (i >= 0 && i < N) { L[i] += v * (1 - Math.max(0, pan)); R[i] += v * (1 + Math.min(0, pan)); } };

function voice(t0, dur, midi, { wave = "square", vol = 0.1, pan = 0, duty = 0.5, attack = 0.005, release = 0.08, slide = 0 } = {}) {
  const i0 = Math.round(t0 * SR), n = Math.round((dur + release) * SR);
  let ph = 0;
  for (let k = 0; k < n; k++) {
    const t = k / SR;
    const f = hz(midi + slide * Math.min(1, t / dur));
    ph = (ph + f / SR) % 1;
    let s = wave === "square" ? (ph < duty ? 1 : -1) : wave === "tri" ? 4 * Math.abs(ph - 0.5) - 1 : Math.sin(2 * Math.PI * ph);
    const env = Math.min(1, t / attack) * (t < dur ? 1 : Math.max(0, 1 - (t - dur) / release));
    add(i0 + k, s * env * vol, pan);
  }
}
function kick(t0, vol = 0.5) {
  const i0 = Math.round(t0 * SR); let ph = 0;
  for (let k = 0; k < SR * 0.25; k++) {
    const t = k / SR, f = 50 + 110 * Math.exp(-t * 30);
    ph += f / SR;
    add(i0 + k, Math.sin(2 * Math.PI * ph) * Math.exp(-t * 14) * vol);
  }
}
function hat(t0, vol = 0.05, len = 0.04) {
  const i0 = Math.round(t0 * SR); let prev = 0;
  for (let k = 0; k < SR * len; k++) { const x = noise(); add(i0 + k, (x - prev) * Math.exp(-k / (SR * len * 0.3)) * vol, 0.3); prev = x; }
}
function riser(t1, len = 0.8, vol = 0.12) {
  const i0 = Math.round((t1 - len) * SR); let lp = 0;
  for (let k = 0; k < SR * len; k++) {
    const u = k / (SR * len), a = 0.02 + 0.5 * u * u;
    lp += a * (noise() - lp);
    add(i0 + k, lp * u * u * vol * 3, Math.sin(u * 6) * 0.4);
  }
}
const coin = (t, vol = 0.09) => { voice(t, 0.07, 83, { vol }); voice(t + 0.07, 0.25, 88, { vol, release: 0.2 }); };
const blip = (t, m = 84, vol = 0.05) => voice(t, 0.04, m, { vol, duty: 0.25, release: 0.03 });

// A minor loop: Am F C G, one bar (4 beats = 2 s) each.
const prog = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]];
for (let bar = 0; bar < 15; bar++) {
  const t = bar * 2, ch = prog[bar % 4];
  if (t >= S.end + 1) break;
  // bass: root on every beat from the die scene
  if (t >= S.die - 0.01) for (let b = 0; b < 4; b++) voice(t + b * BEAT, 0.22, ch[0] - 12, { wave: "tri", vol: 0.16 });
  // arpeggio 16ths from the play scene, softer during the hook
  const arpVol = t >= S.play - 0.01 ? 0.035 : t >= S.die - 0.01 ? 0.025 : 0;
  if (arpVol) for (let s = 0; s < 16; s++) voice(t + s * BEAT / 4, 0.09, ch[s % 3] + 12 * (s % 6 < 3 ? 1 : 2), { vol: arpVol, duty: 0.125, pan: (s % 2 ? 0.35 : -0.35) });
  // drums
  if (t >= S.die - 0.01) for (let b = 0; b < 4; b++) kick(t + b * BEAT, 0.42);
  if (t >= S.play - 0.01) for (let b = 0; b < 8; b++) hat(t + b * BEAT / 2 + BEAT / 4, 0.045);
}
// Hook: the cabinet's own tick, a soft blip at 6 Hz, then the "is a chip" hit.
for (let t = 0.3; t < S.die; t += 1 / 6) blip(t, 96, 0.018);
voice(2.2, 0.6, 69, { vol: 0.08, release: 0.5 }); voice(2.2, 0.6, 76, { vol: 0.06, release: 0.5 });
// Scene risers
for (const c of [S.die, S.play, S.verify, S.box, S.end]) riser(c, 0.7, 0.1);
// Verify: one check blip per step() row (reel.html sceneVerify: row r at verify + 0.5 + r * 2.6/6)
for (let r = 0; r < 6; r++) { const t = S.verify + 0.5 + (r * 2.6) / 6; blip(t, 88, 0.05); blip(t + 0.06, 95, 0.04); }
// Box: a coin per prize as it lands (box + 2.5 + 0.35k)
for (let k = 0; k < 3; k++) coin(S.box + 2.5 + 0.35 * k);
// End: a held A-minor chord under the logo, fading out
for (const m of [57, 64, 69, 72]) voice(S.end, 3.6, m, { wave: "tri", vol: 0.07, attack: 0.05, release: 1.2 });
coin(S.end + 1.2, 0.07);

// Master: soft clip, fade in/out, normalise.
let peak = 0;
for (let i = 0; i < N; i++) {
  const t = i / SR, f = Math.min(1, t / 0.3) * Math.min(1, (DUR - t) / 1.2);
  L[i] = Math.tanh(L[i] * 1.2) * f; R[i] = Math.tanh(R[i] * 1.2) * f;
  peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
}
const g = 0.89 / (peak || 1);
const buf = Buffer.alloc(44 + N * 4);
buf.write("RIFF", 0); buf.writeUInt32LE(36 + N * 4, 4); buf.write("WAVE", 8); buf.write("fmt ", 12);
buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22); buf.writeUInt32LE(SR, 24);
buf.writeUInt32LE(SR * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34); buf.write("data", 36); buf.writeUInt32LE(N * 4, 40);
for (let i = 0; i < N; i++) { buf.writeInt16LE(Math.round(L[i] * g * 32767), 44 + i * 4); buf.writeInt16LE(Math.round(R[i] * g * 32767), 46 + i * 4); }
const wav = path.join(here, "out", "audio.wav");
fs.writeFileSync(wav, buf);
const final = path.join(here, "out", "coinop-launch-reel.mp4");
const r = spawnSync(ffmpeg, ["-y", "-i", path.join(here, "out", "video.mp4"), "-i", wav, "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart", final], { encoding: "utf8" });
if (r.status !== 0) { console.error(r.stderr.slice(-1500)); process.exit(1); }
console.log("reel", final, (fs.statSync(final).size / 1e6).toFixed(1), "MB");

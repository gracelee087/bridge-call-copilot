// Records the real app replaying the recorded bank call (hosted mode), as JPEG frames + a log of when each voice clip started.
// Usage: VERCEL=1 PORT=3001 node server.js   then   node video/capture.mjs [http://localhost:3001]
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const URL_ = process.argv[2] || "http://localhost:3001";
const OUT = "video/build";
fs.rmSync(`${OUT}/frames`, { recursive: true, force: true });
fs.mkdirSync(`${OUT}/frames`, { recursive: true });
const chrome = spawn(process.env.CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe",
  ["--headless=new", "--remote-debugging-port=9336", `--user-data-dir=${path.join(os.tmpdir(), "bridge-capture")}`, "--autoplay-policy=no-user-gesture-required", "--mute-audio", "--hide-scrollbars", "about:blank"]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let targets;
for (let i = 0; i < 40 && !targets; i++) { // wait until Chrome answers instead of guessing how long it needs
  await sleep(500);
  try { targets = await (await fetch("http://127.0.0.1:9336/json")).json(); } catch {}
}
if (!targets) { chrome.kill(); throw new Error("Chrome did not start"); }
const ws = new WebSocket(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0; const pending = new Map(); const frames = [];
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); }
};
const run = async (fn, arg) => (await send("Runtime.evaluate", { expression: `(${fn})(${JSON.stringify(arg ?? null)})`, returnByValue: true, userGesture: true })).result?.result?.value;
await send("Page.enable"); await send("Runtime.enable");
// Slow motion: one 1080p screenshot takes about 1.2 s here, so the page's clock, timers and audio run K times slower
// and the timestamps below are in the page's own (slowed) time. Played back at normal speed that gives about K/1.2 frames a second.
const K = Number(process.env.SLOW || 10);
await send("Page.addScriptToEvaluateOnNewDocument", { source: `(() => {
  const K = ${K}, real = Date.now.bind(Date), T0 = real(), p0 = performance.now(), pnow = performance.now.bind(performance);
  Date.now = () => T0 + (real() - T0) / K;
  performance.now = () => p0 + (pnow() - p0) / K;
  const st = window.setTimeout, si = window.setInterval;
  window.setTimeout = (f, ms, ...a) => st(f, (ms || 0) * K, ...a);
  window.setInterval = (f, ms, ...a) => si(f, (ms || 0) * K, ...a);
  window.__alog = [];
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () { this.playbackRate = 1 / K; window.__alog.push({ src: this.src.split("/").pop(), t: Date.now() }); return play.call(this); };
})()` });
await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 720, deviceScaleFactor: 1.5, mobile: false });
await send("Page.navigate", { url: URL_ });
await sleep(4000);
await run(() => {
  const e = document.getElementById("scenario"); e.value = "bank"; e.dispatchEvent(new Event("change"));
  window.scrollTo(0, 0);
});
const shot = async (name) => fs.writeFileSync(`${OUT}/${name}.png`, Buffer.from((await send("Page.captureScreenshot", { format: "png" })).result.data, "base64"));
await shot("app_idle");
await run(() => document.getElementById("btnDemo").click());
// Screenshots in a loop instead of a screencast: the screencast is limited to CSS pixels (720p), screenshots are 1080p.
const t0 = Date.now();
for (let n = 0; Date.now() - t0 < 300000 * K; n++) {
  const t = await run(() => Date.now()); // the page's slowed clock
  const data = (await send("Page.captureScreenshot", { format: "jpeg", quality: 92 })).result.data;
  const file = `frames/f_${String(frames.length).padStart(6, "0")}.jpg`;
  fs.writeFileSync(`${OUT}/${file}`, Buffer.from(data, "base64"));
  frames.push({ file, t });
  if (n % 5 === 0) {
    const st = await run(() => document.getElementById("status").textContent + "|" + document.getElementById("btnDemo").disabled);
    if (st.startsWith("Call completed") && st.endsWith("false") && n > 20) break;
    if (n % 50 === 0) console.log(`${frames.length} frames, ${Math.round((frames.at(-1).t - frames[0].t) / 1000)} s of call`);
  }
}
await sleep(500);
await shot("app_done");
const audio = await run(() => window.__alog);
fs.writeFileSync(`${OUT}/capture.json`, JSON.stringify({ frames, audio }, null, 1));
console.log(`frames ${frames.length}, clips ${audio.length}, ${(frames.at(-1).t - frames[0].t) / 1000} s`);
ws.close(); chrome.kill();

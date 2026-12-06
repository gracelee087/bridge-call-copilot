// Screenshot of a URL at 1920x1080 (1280x720 CSS px, scale 1.5). Usage: [EVAL="js to run in the page first"] node video/shot.mjs <url> <out.png> [more url/out pairs]
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const pairs = process.argv.slice(2);
const chrome = spawn(process.env.CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe",
  ["--headless=new", "--remote-debugging-port=9337", `--user-data-dir=${path.join(os.tmpdir(), "bridge-shot")}`, "--hide-scrollbars", "--allow-file-access-from-files", "about:blank"]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let targets;
for (let i = 0; i < 40 && !targets; i++) { // wait until Chrome answers instead of guessing how long it needs
  await sleep(500);
  try { targets = await (await fetch("http://127.0.0.1:9337/json")).json(); } catch {}
}
if (!targets) { chrome.kill(); throw new Error("Chrome did not start"); }
const ws = new WebSocket(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0; const pending = new Map();
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } };
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await send("Page.enable");
const scale = Number(process.env.SCALE || 1.5), w = Math.round(1920 / scale), h = Math.round(1080 / scale);
await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: scale, mobile: false });
for (let i = 0; i < pairs.length; i += 2) {
  await send("Page.navigate", { url: pairs[i] });
  await sleep(pairs[i].startsWith("http") ? 2500 : 500);
  if (process.env.EVAL) { await send("Runtime.evaluate", { expression: process.env.EVAL }); await sleep(800); } // e.g. pick a scenario first
  fs.writeFileSync(pairs[i + 1], Buffer.from((await send("Page.captureScreenshot", { format: "png" })).result.data, "base64"));
}
ws.close(); chrome.kill();

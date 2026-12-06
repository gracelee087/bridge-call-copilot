// End-to-end UI test in headless Chrome (Chrome DevTools Protocol): every button and setting, against the running app.
// Usage: npm run dev  (and, for the hosted-mode test:  VERCEL=1 PORT=3001 node server.js)
//        node scripts/ui_test.mjs [http://localhost:3000] [http://localhost:3001]
import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";

const LIVE_URL = process.argv[2] || "http://localhost:3000";
const HOSTED_URL = process.argv[3] || "";
const CHROME = process.env.CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn(CHROME, ["--headless=new", "--remote-debugging-port=9334", `--user-data-dir=${path.join(os.tmpdir(), "bridge-ui-test")}`,
  "--autoplay-policy=no-user-gesture-required", "--mute-audio", "about:blank"]);
await sleep(2500);
const targets = await (await fetch("http://127.0.0.1:9334/json")).json();
const ws = new WebSocket(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0; const pending = new Map(); const pageErrors = [];
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); }
  if (d.method === "Runtime.exceptionThrown") pageErrors.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
};
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const run = async (fn, arg) => {
  const r = await send("Runtime.evaluate", { expression: `(${fn})(${JSON.stringify(arg ?? null)})`, returnByValue: true, userGesture: true });
  if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || "eval error");
  return r.result?.result?.value;
};
await send("Runtime.enable");

const open = async (url) => { await send("Page.navigate", { url }); await sleep(2000); };
const status = () => run(() => document.getElementById("status").textContent);
const lines = (cls) => run((c) => [...document.querySelectorAll(`#transcript li.${c}:not(.live)`)].map((l) => l.textContent.replace(/^(Other side|You|Bridge \(for you\))/, "")), cls);
const stat = (label) => run((l) => { const dt = [...document.querySelectorAll("#stats dt")].find((d) => d.textContent === l); return dt ? dt.nextElementSibling.textContent : null; }, label);
const waitFor = async (what, cond, ms = 60000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await cond()) return true; await sleep(300); }
  throw new Error(`timeout waiting for: ${what} (status: ${await status()})`);
};
const myTurn = () => waitFor("my turn", async () => (await status()).startsWith("Your turn"));
const set = (o) => run((o) => { for (const [k, v] of Object.entries(o)) { const el = document.getElementById(k); if (el.type === "checkbox") el.checked = v; else el.value = v; el.dispatchEvent(new Event("change")); } }, o);
const click = (i) => run((i) => document.getElementById(i).click(), i);
const type = (form, input, text) => run(([f, i, t]) => { document.getElementById(i).value = t; document.getElementById(f).requestSubmit(); }, [form, input, text]);

const ONLY = process.env.ONLY || ""; // run only tests whose name contains this text
const results = [];
async function test(name, fn) {
  if (ONLY && !name.includes(ONLY)) return;
  const t0 = Date.now();
  try { const note = await fn(); results.push({ name, ok: true, note, s: Math.round((Date.now() - t0) / 1000) }); }
  catch (e) { results.push({ name, ok: false, note: e.message, s: Math.round((Date.now() - t0) / 1000) }); }
  const r = results.at(-1);
  console.log(`${r.ok ? "PASS" : "FAIL"} ${name} (${r.s} s)${r.note ? " — " + r.note : ""}`);
}
const assert = (c, msg) => { if (!c) throw new Error(msg); };

await test("page loads, prep card renders, scenario switch changes the card", async () => {
  await open(LIVE_URL);
  const a = await run(() => [...document.querySelectorAll("#prepFields input")].map((i) => i.dataset.key));
  await set({ scenario: "bank" });
  const b = await run(() => [...document.querySelectorAll("#prepFields input")].map((i) => i.dataset.key));
  assert(a.includes("insurance") && b.includes("iban_last_four"), `fields: ${a} / ${b}`);
  assert(await run(() => document.getElementById("btnHold").disabled && document.getElementById("btnSay").disabled), "help buttons should be disabled before a call");
  return `${a.length} → ${b.length} fields`;
});

await test("start call without the opening line; typed answer gets a reply", async () => {
  await open(LIVE_URL);
  await set({ optMic: false, optAuto: false, optOpening: false, impatience: "1" });
  await click("btnCall");
  await myTurn();
  assert((await lines("copilot")).length === 0, "Bridge should not speak when the opening line is off");
  const first = (await lines("other"))[0];
  await type("typeForm", "typeInput", "Hi, my name is Lisa Zen and I'd like to book an appointment.");
  await waitFor("second reply", async () => (await lines("other")).length >= 2);
  await myTurn();
  assert((await lines("me"))[0].includes("Lisa Zen"), "my typed line should be in the transcript");
  return `other side: "${first.slice(0, 50)}…" then "${(await lines("other"))[1].slice(0, 50)}…"`;
});

await test("“One moment” button: Bridge says the hold-on line, call continues", async () => {
  await click("btnHold");
  await waitFor("hold-on line", async () => (await lines("copilot")).some((l) => l.startsWith("One moment")));
  assert((await stat("“One moment” used")) === "1", "hold-on counter");
  await myTurn();
});

await test("“Say it for me” button: Bridge answers from the prep card", async () => {
  await waitFor("suggestion ready", async () => (await run(() => document.getElementById("suggestion").textContent)).startsWith("“"));
  const sug = await run(() => document.getElementById("suggestion").textContent);
  const before = (await lines("other")).length;
  await click("btnSay"); // pressed while the hold-on line may still be playing: must not be lost
  await waitFor("Bridge line shown", async () => (await lines("copilot")).length >= 2, 20000);
  await waitFor("other side replies", async () => (await lines("other")).length > before);
  assert((await stat("Lines Bridge said")) === "1", "Bridge line counter");
  await myTurn();
  return `Bridge said ${sug}`;
});

await test("type a line for Bridge to speak", async () => {
  const before = (await lines("other")).length;
  await type("copilotForm", "copilotInput", "Could you repeat that more slowly, please?");
  await waitFor("Bridge line shown", async () => (await lines("copilot")).some((l) => l.includes("repeat that more slowly")));
  await waitFor("other side replies", async () => (await lines("other")).length > before);
  await myTurn();
  return `reply: "${(await lines("other")).at(-1).slice(0, 60)}…"`;
});

await test("End call button", async () => {
  await click("btnCall");
  await waitFor("ended", async () => (await status()) === "You hung up");
  assert(await run(() => document.getElementById("btnHold").disabled && document.getElementById("btnCall").textContent.includes("Start call")), "buttons should reset");
});

await test("edited prep card is used (name changed to Mina Park)", async () => {
  await open(LIVE_URL);
  await set({ optMic: false, optAuto: false, optOpening: false, impatience: "1", scenario: "bank" });
  await run(() => { const i = document.querySelector('#prepFields input[data-key="name"]'); i.value = "Mina Park"; });
  await click("btnCall");
  await myTurn();
  await waitFor("suggestion ready", async () => (await run(() => document.getElementById("suggestion").textContent)).startsWith("“"));
  const sug = await run(() => document.getElementById("suggestion").textContent);
  await click("btnCall");
  assert(sug.includes("Mina Park"), `suggestion was ${sug}`);
  return sug;
});

await test("auto-help: silence → “stuck” → hold-on → Bridge says the line", async () => {
  await open(LIVE_URL);
  await set({ optMic: false, optAuto: true, optOpening: true, impatience: "1", stuckMs: "1500" });
  await click("btnCall");
  await waitFor("stuck marker", async () => (await lines("stuck")).length >= 1, 90000);
  await waitFor("Bridge line", async () => (await stat("Lines Bridge said")) === "1", 30000);
  const stuck = (await lines("stuck"))[0];
  assert(/^stuck 1\.[5-9]s/.test(stuck), `stuck after ${stuck} (setting: 1.5 s)`);
  await click("btnCall");
  return `${stuck}; Bridge: "${(await lines("copilot")).at(-1)}"`;
});

await test("no auto-help + rushed other side: nudge, then they hang up", async () => {
  await open(LIVE_URL);
  await set({ optMic: false, optAuto: false, optOpening: false, impatience: "3" });
  await click("btnCall");
  await myTurn();
  await waitFor("nudge", async () => (await lines("other")).some((l) => l.includes("Are you still there")), 20000);
  await waitFor("hang-up", async () => (await status()).startsWith("Other side hung up"), 20000);
  assert((await lines("copilot")).length === 0, "Bridge must stay silent when auto-help is off");
  return `stuck marker shown: ${(await lines("stuck")).length === 1}`;
});

await test("detector switch and status line", async () => {
  await open(LIVE_URL);
  const on = await run(() => document.getElementById("detector").textContent);
  await set({ optDetector: false });
  const off = await run(() => document.getElementById("detector").textContent);
  assert(/Detector (ready|not running)/.test(on) && off.startsWith("Detector off"), `${on} / ${off}`);
  return on;
});

await test("live demo call button runs a whole call", async () => {
  await open(LIVE_URL);
  await set({ scenario: "bank" });
  await click("btnDemo");
  await waitFor("call completed", async () => (await status()).startsWith("Call completed"), 240000);
  const stuck = Number(await stat("Times stuck")), said = Number(await stat("Lines Bridge said"));
  assert(stuck >= 1 && said === stuck, `stuck ${stuck}, Bridge lines ${said}`);
  return `stuck ${stuck}×, Bridge spoke ${said}×, caller turns: ${(await lines("me")).length}`;
});

// ---- speech path, with a scripted recogniser in place of the browser's own ----
// The browser's speech service cannot be driven from a test, so these tests replace window.SpeechRecognition with a fake
// that emits the same events (interim results, final results, errors). They check what the app does with those events,
// not how well the real recogniser hears.
await send("Page.enable");
const fakeRec = await send("Page.addScriptToEvaluateOnNewDocument", { source: `(() => {
  const f = (window.__fakeRec = { error: null, started: 0, current: null });
  class FakeRec {
    start() { f.started++; f.current = this; setTimeout(() => { if (f.error) { f.current = null; this.onerror?.({ error: f.error }); this.onend?.(); } }, 0); }
    stop() { if (f.current === this) f.current = null; setTimeout(() => this.onend?.(), 0); }
    abort() { this.stop(); }
  }
  window.__hear = (text, isFinal) => { const r = f.current; if (!r) return false; r.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal })] }); return true; };
  window.SpeechRecognition = window.webkitSpeechRecognition = FakeRec;
})()` });
const hear = async (text, isFinal) => assert(await run(([t, f]) => window.__hear(t, f), [text, isFinal]), "the app is not listening");
const liveText = () => run(() => document.getElementById("liveBubble")?.textContent.replace(/^You/, "") || "");

await test("speech: words appear while you speak; a finished sentence is sent after a short pause", async () => {
  await open(LIVE_URL);
  await set({ optAuto: false, optOpening: false, optDetector: false, impatience: "1", scenario: "bank" });
  await click("btnCall");
  await myTurn();
  await hear("my full", false);
  await sleep(300);
  const interim = await liveText();
  assert(interim.includes("my full"), `live bubble shows "${interim}"`);
  await hear("my full name is Lisa Zen", true);
  await waitFor("my line in the transcript", async () => (await lines("me")).some((l) => l.includes("my full name is Lisa Zen")), 5000);
  await waitFor("other side replies", async () => (await lines("other")).length >= 2);
  await click("btnCall");
  return `live: "${interim.trim()}" → sent: "${(await lines("me"))[0]}"`;
});

await test("speech: half a sentence, then silence, is not sent; Bridge finishes it", async () => {
  await open(LIVE_URL);
  await set({ optAuto: true, optOpening: false, optDetector: false, impatience: "1", scenario: "bank", stuckMs: "2500" });
  await click("btnCall");
  await myTurn();
  await hear("my full name is", true); // the recogniser marks a result final at any pause, also mid-sentence
  await waitFor("stuck marker", async () => (await lines("stuck")).length >= 1, 8000);
  assert((await lines("me")).length === 0, `the half sentence was sent as a finished turn: "${(await lines("me"))[0]}"`);
  await waitFor("Bridge line", async () => (await stat("Lines Bridge said")) === "1", 30000);
  const said = (await lines("copilot")).at(-1);
  assert(/Lisa Zen/.test(said), `Bridge said "${said}"`);
  await click("btnCall");
  return `${(await lines("stuck"))[0]}; Bridge: "${said}"`;
});

await test("speech: which endings count as an unfinished sentence", async () => {
  const cases = { "my date of birth is": true, "my name is": true, "I last used the": true, "the last four digits of my IBAN are": true, "it's on the": true,
    "I was born in": true, "I last used the ca ca": true, "my full name is Lisa Zen": false, "yes it is": false, "I do": false, "no": false,
    "the third of April 2001": false, "yesterday evening at a supermarket": false, "that's everything thank you": false };
  const { looksUnfinished } = await import("../public/unfinished.js");
  const got = Object.fromEntries(Object.keys(cases).map((k) => [k, looksUnfinished(k)]));
  const wrong = Object.keys(cases).filter((k) => got[k] !== cases[k]);
  assert(!wrong.length, `wrong for: ${wrong.join(" | ")}`);
  return `${Object.keys(cases).length} examples`;
});

await test("speech: blocked microphone shows a message and does not retry forever", async () => {
  await open(LIVE_URL);
  await run(() => (window.__fakeRec.error = "not-allowed"));
  await set({ optAuto: false, optOpening: false, optDetector: false, impatience: "1" });
  await click("btnCall");
  await myTurn();
  await sleep(2500);
  const msg = await run(() => document.getElementById("partial").textContent), started = await run(() => window.__fakeRec.started);
  assert(/Microphone access is blocked/.test(msg), `message: "${msg}"`);
  assert(started <= 2, `the app restarted listening ${started} times`);
  await type("typeForm", "typeInput", "My name is Lisa Zen."); // typing still works
  await waitFor("typed line sent", async () => (await lines("me")).length === 1, 5000);
  await click("btnCall");
  return msg;
});
await send("Page.removeScriptToEvaluateOnNewDocument", { identifier: fakeRec.result.identifier });

if (HOSTED_URL) {
  await test("hosted mode (no model backend): live call disabled, recorded demo replays for all 3 scenarios with recorded voices only", async () => {
    await open(HOSTED_URL);
    assert(await run(() => document.getElementById("btnCall").disabled && !document.getElementById("replayNote").hidden), "Start call should be disabled and the note visible");
    await run(() => { window.__calls = []; const f = window.fetch; window.fetch = (u, ...a) => { window.__calls.push(String(u)); return f(u, ...a); }; });
    // every spoken line must come from a recorded clip, never from the browser's own voice
    await run(() => {
      window.__v = { tts: 0, played: 0, ended: 0, errors: [] };
      const sp = speechSynthesis.speak.bind(speechSynthesis);
      speechSynthesis.speak = (u) => { window.__v.tts++; return sp(u); };
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () {
        window.__v.played++;
        this.addEventListener("ended", () => window.__v.ended++);
        this.addEventListener("error", () => window.__v.errors.push(this.src));
        return play.call(this);
      };
    });
    const out = [];
    for (const sc of ["doctor", "bank", "landlord"]) {
      await set({ scenario: sc });
      await click("btnDemo");
      await sleep(1000);
      await waitFor(`${sc} replay done`, async () => !(await run(() => document.getElementById("btnDemo").disabled)) && (await status()).startsWith("Call completed"), 400000);
      const v = await run(() => { const v = window.__v; window.__v = { tts: 0, played: 0, ended: 0, errors: [] }; return v; });
      assert(v.tts === 0, `${sc}: the browser voice was used ${v.tts}×`);
      assert(v.errors.length === 0 && v.played > 0 && v.ended === v.played, `${sc}: clips played ${v.played}, finished ${v.ended}, failed ${v.errors}`);
      out.push(`${sc}: ${(await lines("other")).length + (await lines("me")).length + (await lines("copilot")).length} lines, stuck ${await stat("Times stuck")}×, ${v.ended} voice clips, browser voice 0×`);
    }
    const api = (await run(() => window.__calls)).filter((u) => u.includes("/api/"));
    assert(api.length === 0, `replay must not call the model API, but called: ${api}`);
    return out.join("; ");
  });
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed. Page errors: ${pageErrors.length ? pageErrors.join(" | ") : "none"}`);
ws.close(); chrome.kill();
process.exit(failed.length || pageErrors.length ? 1 : 0);

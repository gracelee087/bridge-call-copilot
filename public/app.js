import { SCENARIOS, PATIENCE, LINES } from "./scenarios.js";
import { looksUnfinished } from "./unfinished.js";

const $ = (id) => document.getElementById(id);
const COMMIT_AFTER_MS = 1200; // quiet time after final speech before the turn counts as finished
const AUTO_SAY_AFTER_HOLD_MS = 2500;

let s = null; // per-call state

// ---------- setup ----------
for (const sc of SCENARIOS) $("scenario").append(new Option(sc.title, sc.id));
$("scenario").onchange = renderPrep;

function renderPrep() {
  const sc = scenario();
  $("prepFields").innerHTML = "";
  for (const [k, v] of Object.entries(sc.prep)) {
    const l = document.createElement("label");
    l.textContent = k.replace(/_/g, " ");
    const i = document.createElement("input");
    i.value = v;
    i.dataset.key = k;
    l.append(i);
    $("prepFields").append(l);
  }
}
const scenario = () => SCENARIOS.find((x) => x.id === $("scenario").value);
const prepCard = () => Object.fromEntries([...$("prepFields").querySelectorAll("input")].map((i) => [i.dataset.key, i.value]));
renderPrep();

// ---------- speech ----------
const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
let voices = [];
const loadVoices = () => (voices = speechSynthesis.getVoices().filter((v) => v.lang.startsWith("en")));
loadVoices();
speechSynthesis.onvoiceschanged = loadVoices;

const live = new Set(); // keep utterances referenced; Chrome can drop onend for GC'd utterances
function speak(text, who) {
  return new Promise((resolve) => {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "en-US";
    if (voices.length) u.voice = who === "other" ? voices[0] : voices[Math.min(1, voices.length - 1)];
    u.rate = who === "other" && Number($("impatience").value) === 3 ? 1.15 : 1;
    live.add(u);
    let done = false;
    const finish = () => { if (!done) { done = true; live.delete(u); resolve(); } };
    u.onend = u.onerror = finish;
    // Safety net: if the browser never reports the end of speech, continue anyway.
    setTimeout(finish, 1500 + text.split(/\s+/).length * 450);
    speechSynthesis.speak(u);
  });
}

function startListening() {
  if (!s || s.demo || !Rec || !$("optMic").checked || s.rec) return;
  const rec = new Rec();
  rec.lang = "en-US";
  rec.continuous = true;
  rec.interimResults = true;
  rec.onresult = (e) => {
    let interim = "";
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const t = e.results[i][0].transcript;
      if (e.results[i].isFinal) s.turnFinal += t + " ";
      else interim += t;
    }
    s.interim = interim;
    activity();
  };
  rec.onend = () => {
    s && (s.rec = null);
    if (s && s.phase === "user" && !s.micFailed) startListening(); // Chrome stops after silence; keep listening
  };
  rec.onerror = (e) => {
    // "no-speech" and "aborted" are normal; anything else means the microphone or the speech service is not usable
    const why = { "not-allowed": "Microphone access is blocked. Allow it in the browser's address bar, or type your lines below.",
      "service-not-allowed": "Speech recognition is not allowed in this browser. Type your lines below.",
      "audio-capture": "No microphone was found. Type your lines below.",
      network: "Speech recognition needs an internet connection. Type your lines below." }[e.error];
    if (why) { $("partial").textContent = why; if (s) s.micFailed = true; }
  };
  s.rec = rec;
  rec.start();
}
function stopListening() {
  if (s?.rec) {
    s.rec.onend = null;
    s.rec.abort();
    s.rec = null;
  }
}

// ---------- stutter detector (optional: local fine-tuned model, ml/serve_detector.py) ----------
// Keeps the last 3 s of mic audio at 16 kHz in memory and asks the model, twice a second during your turn,
// how likely that audio contains a stammer (block, prolongation, repetition). Nothing is stored.
const EARLY_MS = 1200; // silence after which Bridge helps if the detector heard a block
const det = { ok: false, threshold: 0.5, ctx: null, stream: null, buf: new Float32Array(48000), pos: 0, filled: 0, p: null, busy: false, at: 0 };
fetch("/api/stutter").then((r) => r.json()).then((j) => { det.ok = !!j.ok; det.threshold = j.threshold ?? 0.5; }).catch(() => {}).finally(renderDetector);
$("optDetector").onchange = renderDetector;

async function startDetector() {
  if (s?.demo || !det.ok || !$("optDetector").checked || !$("optMic").checked || det.ctx) return;
  try {
    det.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true } });
    const ctx = new AudioContext({ sampleRate: 16000 });
    const src = ctx.createMediaStreamSource(det.stream);
    const proc = ctx.createScriptProcessor(4096, 1, 1);
    proc.onaudioprocess = (e) => {
      const x = e.inputBuffer.getChannelData(0);
      for (let i = 0; i < x.length; i++) { det.buf[det.pos] = x[i]; det.pos = (det.pos + 1) % det.buf.length; }
      det.filled = Math.min(det.buf.length, det.filled + x.length);
    };
    src.connect(proc);
    proc.connect(ctx.destination); // outputs silence; needed for the processor to run
    det.ctx = ctx;
  } catch (e) {
    det.error = e.message;
  }
  renderDetector();
}
function stopDetector() {
  det.stream?.getTracks().forEach((t) => t.stop());
  det.ctx?.close();
  Object.assign(det, { ctx: null, stream: null, p: null });
  renderDetector();
}
function resetDetector() { // new turn: forget audio from before it (incl. synthetic speech)
  det.buf.fill(0);
  Object.assign(det, { filled: 0, p: null });
}
async function scoreDetector() {
  if (!det.ctx || det.busy || det.filled < 16000) return; // need at least 1 s of audio
  det.busy = true;
  const n = det.buf.length, clip = new Float32Array(n);
  clip.set(det.buf.subarray(det.pos));
  clip.set(det.buf.subarray(0, det.pos), n - det.pos);
  try {
    const r = await fetch("/api/stutter", { method: "POST", body: clip.buffer });
    const j = await r.json();
    if (r.ok && s?.phase === "user" && !s.speaking) Object.assign(det, { p: j.p, ms: j.ms });
  } catch {}
  det.busy = false;
  renderDetector();
}
const detectorHeardBlock = () => $("optDetector").checked && det.p != null && det.p >= det.threshold;
function renderDetector() {
  const el = $("detector");
  if (!LIVE) el.textContent = "Recorded demo: the detector runs only locally (python ml/serve_detector.py).";
  else if (s?.demo) el.textContent = "Demo call: no microphone, so the detector is off and Bridge uses the silence timer.";
  else if (!det.ok) el.textContent = "Detector not running (start: python ml/serve_detector.py). Using the silence timer only.";
  else if (!$("optDetector").checked) el.textContent = "Detector off. Using the silence timer only.";
  else if (det.error) el.textContent = `Detector: no mic access (${det.error})`;
  else if (det.p == null) el.textContent = `Detector ready (help early above ${Math.round(det.threshold * 100)}%)`;
  else el.textContent = `Block likelihood (last 3 s): ${Math.round(det.p * 100)}%${detectorHeardBlock() ? " — sounds like a block" : ""}`;
  el.classList.toggle("hot", detectorHeardBlock());
}

// ---------- demo call (no microphone) ----------
// A simulated caller "says" the line Bridge has prepared, word by word, as if it were being transcribed.
// Every second turn they stop mid-sentence ("It's the th- th-") so you can watch Bridge step in.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function demoTurn() {
  const call = s;
  const turn = ++call.demoTurns;
  // wait for the prepared line; the simulated caller is not "silent" yet, so keep the silence clock at zero
  for (let i = 0; i < 80 && s === call && !call.suggestion; i++) { call.lastActivity = Date.now(); await sleep(250); }
  if (s !== call || call.phase !== "user" || !call.suggestion) return;
  call.lastActivity = Date.now();
  const words = call.suggestion.split(/\s+/);
  const stuck = turn % 2 === 0 && words.length >= 4;
  const upto = stuck ? Math.max(2, Math.floor(words.length * 0.4)) : words.length;
  await sleep(700);
  for (let i = 0; i < upto; i++) {
    if (s !== call || call.phase !== "user" || call.speaking) return;
    call.interim = words.slice(0, i + 1).join(" ");
    activity();
    await sleep(260);
  }
  if (s !== call || call.phase !== "user") return;
  if (stuck) {
    const w = (words[upto].replace(/[^a-z]/gi, "").slice(0, 2) || "uh").toLowerCase();
    call.interim += ` ${w}- ${w}-`; // stays unfinished: silence follows, and Bridge's stuck detection takes over
    activity();
  } else {
    call.turnFinal = call.interim + " ";
    call.interim = "";
    activity();
  }
}

// ---------- api ----------
async function post(path, body) {
  const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
}

// ---------- call flow ----------
$("btnCall").onclick = () => (s ? endCall("You hung up") : startCall());
$("btnDemo").onclick = () => !s && (LIVE ? startCall({ demo: true }) : replayDemo());

// ---------- hosted version: no model backend, so replay demo calls recorded from the real app ----------
let LIVE = true;
fetch("/api/health").then((r) => r.json()).then((j) => { LIVE = !!j.live; }).catch(() => { LIVE = false; }).finally(() => {
  if (LIVE) return;
  $("btnCall").disabled = true;
  $("btnCall").title = "Live calls need a model backend: run Bridge locally with your own API key";
  $("btnDemo").textContent = "▶ Watch a recorded demo call";
  $("replayNote").hidden = false;
  renderDetector();
});
async function replayDemo() {
  $("btnDemo").disabled = true;
  setStatus("Calling…", "live");
  const rec = (await (await fetch("demo-calls.json")).json())[$("scenario").value];
  if (!rec) { $("btnDemo").disabled = false; return setStatus("No recording for this scenario", "ended"); }
  s = { replay: true, transcript: [], startedAt: Date.now(), stats: { stuckEvents: 0, holdOns: 0, copilotLines: 0, nudges: 0, userTurns: 0 } };
  const call = s;
  $("btnDemo").disabled = true;
  $("transcript").innerHTML = "";
  const alive = () => s === call;
  // a step with a recorded voice clip plays it; otherwise the browser's own voice is used
  const voice = (step, who) => !step.audio ? { done: speak(step.text, who), secs: Promise.resolve(0) } : (() => {
    const a = new Audio(step.audio);
    const done = new Promise((r) => { a.onended = a.onerror = r; });
    const secs = new Promise((r) => { a.onloadedmetadata = () => r(a.duration); a.addEventListener("error", () => r(0)); });
    a.play().catch(() => a.onerror());
    return { done, secs };
  })();
  const typeLive = async (text, secs) => { const w = text.split(/\s+/); const gap = secs ? (secs * 1000) / w.length : 260;
    for (let i = 1; i <= w.length && alive(); i++) { showLive(w.slice(0, i).join(" ")); await sleep(gap); } };
  for (const step of rec) {
    if (!alive()) return;
    if (step.who === "system") add("system", step.text);
    else if (step.who === "other") {
      setStatus("Other side is talking…", "live");
      const li = bubble("other", "…"), w = step.text.split(/\s+/);
      const talk = voice(step, "other");
      const gap = Math.max(70, ((await talk.secs) * 1000) / w.length);
      for (let i = 1; i <= w.length && alive(); i++) { setBubble(li, w.slice(0, i).join(" ")); await sleep(gap); }
      call.transcript.push({ who: "other", text: step.text });
      await talk.done;
    } else if (step.who === "me") {
      setStatus("Your turn — speak when ready", "live");
      await sleep(700);
      const talk = step.audio ? voice(step, "me") : null; // the simulated caller is silent unless a clip exists
      await typeLive(step.text, talk ? await talk.secs : 0); if (talk) await talk.done;
      await sleep(900);
      showLive(""); call.stats.userTurns++; add("me", step.text);
    } else if (step.who === "stuck") {
      setStatus("Your turn — speak when ready", "live");
      await sleep(700);
      const talk = step.audio && step.partial ? voice({ audio: step.audio }, "me") : null;
      if (step.partial) await typeLive(step.partial, talk ? await talk.secs : 0);
      if (talk) await talk.done;
      await sleep(2600);
      call.stats.stuckEvents++; add("stuck", step.text); setStatus("Stuck — Bridge can help", "stuck");
    } else if (step.who === "copilot") {
      if (step.text === LINES.holdOn) call.stats.holdOns++;
      else if (step.text !== LINES.opening) { call.stats.copilotLines++; showLive(""); }
      add("copilot", step.text);
      await voice(step, "copilot").done;
    }
  }
  if (!alive()) return;
  setStatus("Call completed ✅ (recorded)", "live");
  renderStats();
  $("btnDemo").disabled = false;
  s = null;
}

async function startCall({ demo = false } = {}) {
  s = {
    demo, demoTurns: 0,
    transcript: [], phase: "connecting", turnFinal: "", interim: "", lastActivity: Date.now(), lastChange: Date.now(),
    callId: crypto.randomUUID(), stuck: false, holdAt: 0, nudged: false, suggestion: null, sugToken: 0, startedAt: Date.now(),
    stats: { stuckEvents: 0, holdOns: 0, copilotLines: 0, nudges: 0, userTurns: 0 },
  };
  $("transcript").innerHTML = "";
  $("btnCall").textContent = "End call";
  $("btnCall").classList.add("end");
  setStatus("Calling…", "live");
  setHelp(true);
  s.tick = setInterval(tick, 200);
  $("btnDemo").disabled = true;
  if (demo) $("optAuto").checked = true; // the demo shows auto-help
  startDetector();
  renderDetector();
  add("system", `Calling: ${scenario().title}`);
  if ($("optOpening").checked) {
    // The caller can choose to open with a disclosure; Bridge says it for them.
    add("copilot", LINES.opening);
    await copilotSay(LINES.opening, { commit: false });
    return otherTurn(LINES.opening);
  }
  otherTurn("[call connected]");
}

// Streams the other side's reply into the transcript as it is generated,
// and speaks it sentence by sentence while the rest is still arriving.
async function otherTurn(message) {
  if (!s) return;
  const call = s;
  call.phase = "other";
  stopListening();
  setStatus("Other side is talking…", "live");
  if (call.nudged) message = `[after a long pause] ${message}`;
  const li = bubble("other", "…");
  let text = "", spoken = 0, speech = Promise.resolve();
  const visible = (t) => t.replace("[END]", "").replace(/\[E?N?D?$/, "").trim();
  const speakReady = (final) => {
    const t = visible(text);
    const upto = final ? t.length : t.slice(spoken).search(/[.?!](\s|$)/) >= 0 ? spoken + t.slice(spoken).search(/[.?!](\s|$)/) + 1 : spoken;
    if (upto > spoken) {
      const chunk = t.slice(spoken, upto).trim();
      spoken = upto;
      if (chunk) speech = speech.then(() => speak(chunk, "other"));
    }
  };
  try {
    const r = await fetch("/api/turn", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ callId: call.callId, scenario: scenario().other, impatience: Number($("impatience").value), message }) });
    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = "", result = null;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const ev = JSON.parse(buf.slice(0, i));
        buf = buf.slice(i + 1);
        if (ev.error) throw new Error(ev.error);
        if (ev.delta) {
          text += ev.delta;
          setBubble(li, visible(text) || "…");
          while (true) { const before = spoken; speakReady(false); if (spoken === before) break; }
        }
        if (ev.final !== undefined) result = ev;
      }
    }
    if (s !== call) return;
    text = result?.final ?? visible(text);
    setBubble(li, text);
    speakReady(true);
    call.transcript.push({ who: "other", text });
    await speech;
    if (s !== call) return;
    if (result?.done) return endCall("Call completed ✅", true);
    userTurn();
  } catch (e) {
    li.remove();
    add("system", `Error: ${e.message}`);
    endCall("Error");
  }
}

function userTurn() {
  if (!s) return;
  Object.assign(s, { phase: "user", wantSay: false, turnFinal: "", interim: "", stuck: false, holdAt: 0, nudged: false, lastActivity: Date.now(), lastChange: Date.now() });
  setStatus("Your turn — speak when ready", "live");
  resetDetector();
  prefetchSuggestion("");
  startListening();
  if (s.demo) demoTurn();
  $("typeInput").focus();
}

function activity() {
  if (!s) return;
  s.lastActivity = s.lastChange = Date.now();
  if (s.stuck) {
    s.stuck = false;
    setStatus("Your turn — speak when ready", "live");
  }
  showLive((s.turnFinal + s.interim).trim());
}

function tick() {
  if (!s || s.phase !== "user") return;
  const now = Date.now();
  const silence = now - s.lastActivity;
  const stuckMs = Number($("stuckMs").value);
  const pat = PATIENCE[$("impatience").value];

  // finished speaking normally? Not if the words so far look like half a sentence ("my date of birth is"):
  // then the turn stays open and the stuck timer below decides.
  if (s.turnFinal.trim() && !s.interim && now - s.lastChange > COMMIT_AFTER_MS && !looksUnfinished(s.turnFinal)) return commitUser(s.turnFinal.trim());

  if (!s.speaking && now - det.at > 500) { det.at = now; scoreDetector(); }

  // stuck detection: no speech activity for stuckMs, or a shorter silence after the detector heard a block
  const early = detectorHeardBlock() && silence > EARLY_MS;
  if (!s.stuck && (silence > stuckMs || early)) {
    s.stuck = true;
    s.stats.stuckEvents++;
    if (early && silence <= stuckMs) s.stats.detectorEarly = (s.stats.detectorEarly || 0) + 1;
    add("stuck", `stuck ${(silence / 1000).toFixed(1)}s${early ? ` · detector ${Math.round(det.p * 100)}%` : ""}`);
    setStatus("Stuck — Bridge can help", "stuck");
    const partial = (s.turnFinal + s.interim).trim();
    if (partial) prefetchSuggestion(partial); // re-ask only if they had started a sentence
    if ($("optAuto").checked && !s.holdAt) holdOn();
  }
  if ($("optAuto").checked && s.stuck && s.holdAt && s.suggestion && !s.speaking && now - s.holdAt > AUTO_SAY_AFTER_HOLD_MS) sayForMe();

  // the other side's patience (a hold-on line resets it)
  const left = Math.max(0, 1 - silence / pat.hangup);
  $("patienceBar").style.width = `${left * 100}%`;
  $("patienceBar").style.background = left > 0.5 ? "var(--ok)" : left > 0.2 ? "var(--warn)" : "var(--bad)";
  if (!s.speaking && !s.nudged && silence > pat.nudge) {
    s.nudged = true;
    s.stats.nudges++;
    add("other", LINES.nudge);
    s.speaking = true;
    speak(LINES.nudge, "other").then(() => s && (s.speaking = false));
  }
  if (!s.speaking && silence > pat.hangup) {
    add("other", LINES.hangup);
    speak(LINES.hangup, "other");
    endCall("Other side hung up ❌");
  }
}

function commitUser(text) {
  s.stats.userTurns++;
  showLive("");
  add("me", text);
  otherTurn(text);
}

async function prefetchSuggestion(partial) {
  const token = ++s.sugToken;
  s.suggestion = null;
  $("suggestion").textContent = "…";
  try {
    const r = await post("/api/assist", { callId: s.callId, prep: prepCard(), transcript: s.transcript, partial });
    if (!s || token !== s.sugToken) return;
    s.suggestion = r.say;
    $("suggestion").textContent = `“${r.say}”`;
    if (s.wantSay && s.phase === "user") sayForMe();
  } catch (e) {
    if (s && token === s.sugToken) $("suggestion").textContent = `Error: ${e.message}`;
  }
}

async function copilotSay(text, { commit }) {
  s.speaking = true;
  stopListening();
  if (commit) {
    // show it right away, then speak it
    s.stats.copilotLines++;
    showLive("");
    add("copilot", text);
  }
  await speak(text, "copilot");
  if (!s) return;
  s.speaking = false;
  s.lastActivity = Date.now();
  if (commit) otherTurn(text);
  else if (s.phase === "user") { startListening(); if (s.wantSay) sayForMe(); }
}

function holdOn() {
  if (!s || s.phase !== "user" || s.speaking) return;
  s.holdAt = Date.now();
  s.stats.holdOns++;
  add("copilot", LINES.holdOn);
  copilotSay(LINES.holdOn, { commit: false });
}

function sayForMe() {
  if (!s || s.phase !== "user") return;
  // pressed while Bridge is still speaking, or before the line is ready: remember it and say it as soon as possible
  if (s.speaking || !s.suggestion) { s.wantSay = true; return; }
  s.wantSay = false;
  copilotSay(s.suggestion, { commit: true });
}

$("btnHold").onclick = holdOn;
$("btnSay").onclick = sayForMe;
$("typeForm").onsubmit = (e) => {
  e.preventDefault();
  const t = $("typeInput").value.trim();
  if (!t || !s || s.phase !== "user") return;
  $("typeInput").value = "";
  stopListening();
  commitUser(t);
};
$("typeInput").oninput = () => s?.phase === "user" && activity();
$("copilotForm").onsubmit = (e) => {
  e.preventDefault();
  const t = $("copilotInput").value.trim();
  if (!t || !s || s.phase !== "user") return;
  $("copilotInput").value = "";
  copilotSay(t, { commit: true });
};

function endCall(reason, ok = false) {
  if (!s) return;
  clearInterval(s.tick);
  $("btnDemo").disabled = false;
  stopDetector();
  showLive("");
  stopListening();
  s.phase = "ended";
  fetch("/api/end", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ callId: s.callId }) }).catch(() => {});
  add("system", reason);
  setStatus(reason, ok ? "live" : "ended");
  renderStats();
  setHelp(false);
  $("btnCall").textContent = "📞 Start call";
  $("btnCall").classList.remove("end");
  s = null;
  renderDetector();
}

// ---------- ui helpers ----------
function bubble(who, text) {
  const li = document.createElement("li");
  li.className = who;
  li.innerHTML = `<span class="who">${{ other: "Other side", me: "You", copilot: "Bridge (for you)" }[who]}</span><span class="txt"></span>`;
  li.querySelector(".txt").textContent = text;
  $("transcript").append(li);
  li.scrollIntoView({ block: "end" });
  return li;
}
function setBubble(li, text) {
  li.querySelector(".txt").textContent = text;
  li.scrollIntoView({ block: "end" });
}
function showLive(text) {
  let li = document.getElementById("liveBubble");
  if (!text) return li?.remove();
  if (!li) {
    li = document.createElement("li");
    li.id = "liveBubble";
    li.className = "me live";
    $("transcript").append(li);
  }
  li.innerHTML = '<span class="who">You (speaking…)</span>';
  li.append(text);
  li.scrollIntoView({ block: "end" });
}
function add(who, text) {
  if (!s) return;
  if (["other", "me", "copilot"].includes(who)) s.transcript.push({ who, text });
  const li = document.createElement("li");
  li.className = who;
  const label = { other: "Other side", me: "You", copilot: "Bridge (for you)" }[who];
  if (label) li.innerHTML = `<span class="who">${label}</span>`;
  li.append(text);
  $("transcript").append(li);
  li.scrollIntoView({ block: "end" });
  renderStats();
}
function setStatus(text, cls) {
  $("status").textContent = text;
  $("status").className = `status ${cls}`;
}
function setHelp(on) {
  for (const id of ["btnHold", "btnSay", "copilotInput"]) $(id).disabled = !on;
}
function renderStats() {
  if (!s) return;
  const st = s.stats;
  const rows = [
    ["Duration", `${Math.round((Date.now() - s.startedAt) / 1000)} s`],
    ["Times stuck", st.stuckEvents],
    ["Helped early (detector)", st.detectorEarly || 0],
    ["“One moment” used", st.holdOns],
    ["Lines Bridge said", st.copilotLines],
    ["“Are you still there?”", st.nudges],
  ];
  $("stats").innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("");
}
if (!Rec) $("partial").textContent = "Speech recognition is not available in this browser. Type your lines instead (Chrome works best).";

// Show unexpected script errors on screen so they are easy to report.
window.addEventListener("error", (e) => ($("partial").textContent = `Script error: ${e.message}`));
window.addEventListener("unhandledrejection", (e) => ($("partial").textContent = `Script error: ${e.reason?.message || e.reason}`));

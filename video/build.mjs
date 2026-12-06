// Builds the demo video from: slides.html (rendered to PNG), the app capture (video/capture.mjs) and the voice clips.
// Usage: node video/build.mjs [short|full]      (needs ffmpeg and Chrome; run video/capture.mjs first)
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const MODE = process.argv[2] || "short";
const ROOT = path.resolve("video").replaceAll("\\", "/");
const B = `${ROOT}/build`, NARR = `${ROOT}/audio`, CALL = path.resolve("public/audio/bank").replaceAll("\\", "/");
const sh = (cmd, args) => { const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 1 << 26 }); if (r.status !== 0) throw new Error(`${cmd} failed:\n${r.stderr.slice(-2000)}`); return r.stdout; };
const dur = (f) => Number(sh("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]).trim());

// Narrated slides: [clip, [time each build step appears, in seconds of the clip], subtitles [start, end, text]]
const SLIDES = {
  n1: [[0, 3.6, 10.85, 14.7, 18.55], [[0, 3.6, "For most people, a phone call is a small thing."], [3.68, 6.48, "For people who stammer, it often isn't."],
    [6.8, 14.64, "In a 2025 survey by the UK charity STAMMA, 98% said phoning businesses is hard,"], [14.76, 18.56, "and 14% were hung up on during their last call."],
    [18.64, 20.96, "The hard part isn't the whole call."], [21, 24.48, "It's a few seconds of silence, on one word."]]],
  n2: [[0, 5.4, 10.6], [[0, 2, "Bridge is a call copilot."], [2.4, 5.04, "You speak for yourself, in your own voice."], [5.52, 8.72, "When a word gets stuck, Bridge holds the line,"],
    [8.8, 13.2, "then says the sentence for you, using only the facts on your prep card."], [13.28, 15.2, "It never makes anything up."]]],
  n3: [[0, 1.75, 8.55, 11.75, 18.85], [[0, 1.56, "Here is how it works."], [1.84, 8.32, "Before the call, fill in your prep card: your name, your date of birth, whatever the call will need."],
    [8.64, 11.28, "Then start the call, and just talk."], [11.84, 18.64, "If you go quiet in the middle of a sentence, Bridge says “one moment, please”, and then finishes your sentence."],
    [18.96, 25.44, "You can also press “One moment” or “Say it for me” yourself, or type a line for Bridge to say."]]],
  n4: [[0], [[0, 1.92, "Let's listen to a practice call."], [2.24, 5.44, "Lisa is calling her bank to block a lost card."]]],
  n5: [[0, 9.7, 16.8, 22.5, 28.35, 32.3], [[0, 9.44, "Under the hood, Claude Opus 5.5 plays both the bank agent and Bridge, with streaming sessions that start answering in about one second."],
    [9.76, 16.4, "To hear a stammer block, we fine-tuned a wav2vec2 speech model on the SEP-28k dataset."], [16.88, 22.28, "On speakers it has never heard, it reaches an F1 score of 0.66."],
    [22.56, 28.08, "A silence timer gets 0.49, which is no better than always answering yes."], [28.4, 32.24, "A larger WavLM model reaches 0.73."],
    [32.36, 39.68, "And in 41 test cases, Bridge gave the right fact, or asked to come back to it, and never invented one."]]],
  n6: [[0, 7.6], [[0, 2.24, "Bridge is a simulation today."], [2.48, 7.32, "It has not yet been tested with people who stammer, and that is the next step."], [7.68, 8.44, "Bridge."],
    [8.72, 12.56, "Keep your own voice, and get help only for the seconds you need it."]]],
};
const LEAD = 0.35, TAIL = 0.7; // silence before and after each narration clip

const cap = JSON.parse(fs.readFileSync(`${B}/capture.json`, "utf8"));
const f0 = cap.frames[0].t;
const frames = cap.frames.map((f) => ({ file: `${B}/${f.file}`, t: (f.t - f0) / 1000 }));
const clips = cap.audio.map((a) => ({ file: `${CALL}/${a.src}`, name: a.src, t: (a.t - f0) / 1000 }));
const clipAt = (prefix) => clips.find((c) => c.name.startsWith(prefix)).t;
const callEnd = frames.at(-1).t + 1.2;

// A frame from the middle of the call, used on the "how to use" slide (while Bridge finishes the first stuck sentence).
fs.copyFileSync(frames.findLast((f) => f.t <= clipAt("b07") + 3).file, `${B}/app_mid.jpg`);

// Render every slide step.
fs.mkdirSync(`${B}/slides`, { recursive: true });
const steps = [...Object.entries(SLIDES).flatMap(([id, [times]]) => times.map((_, k) => `${id}-${k}`)), "cut-0"];
sh("node", [`${ROOT}/shot.mjs`, ...steps.flatMap((s) => [`file:///${ROOT}/slides.html#${s}`, `${B}/slides/${s}.png`])]);
for (const s of steps) sh("ffmpeg", ["-y", "-v", "error", "-i", `${B}/slides/${s}.png`, "-pix_fmt", "yuvj420p", "-q:v", "2", `${B}/slides/${s}.jpg`]);

// Timeline: images with durations, audio clips with start times, subtitles.
const images = [], audio = [], subs = [];
let T = 0;
const speaker = { other: "Bank agent", me: "Lisa", copilot: "Bridge", hold: "Bridge" };
const lines = Object.fromEntries(JSON.parse(fs.readFileSync("public/demo-calls.json", "utf8")).bank.filter((s) => s.audio).map((s) => [path.basename(s.audio), s.partial || s.text]));
function slide(id) {
  const [times, sub] = SLIDES[id], d = dur(`${NARR}/${id}.mp3`), total = LEAD + d + TAIL;
  times.forEach((t, k) => images.push({ file: `${B}/slides/${id}-${k}.jpg`, d: (k + 1 < times.length ? times[k + 1] + LEAD : total) - (k ? t + LEAD : 0) }));
  audio.push({ file: `${NARR}/${id}.mp3`, at: T + LEAD });
  for (const [a, b, text] of sub) subs.push([T + LEAD + a, T + LEAD + b, text]);
  T += total;
}
function call(from, to) { // part of the app capture, in seconds of the call
  for (let i = 0; i < frames.length; i++) {
    const a = Math.max(frames[i].t, from), b = Math.min(i + 1 < frames.length ? frames[i + 1].t : callEnd, to);
    if (b > a) images.push({ file: frames[i].file, d: b - a });
  }
  for (const c of clips) if (c.t >= from && c.t < to) {
    audio.push({ file: c.file, at: T + c.t - from });
    const who = speaker[c.name.replace(".mp3", "").split("_")[1]];
    subs.push([T + c.t - from, T + c.t - from + dur(c.file), `[${who}] ${lines[c.name]}`]);
  }
  T += to - from;
}
for (const id of ["n1", "n2", "n3", "n4"]) slide(id);
if (MODE === "full") call(0, callEnd);
else { // short: the opening, the first stuck moment, then the end of the call
  call(0, clipAt("b08") - 0.15);
  images.push({ file: `${B}/slides/cut-0.jpg`, d: 1.8 }); T += 1.8;
  call(clipAt("b14") - 0.4, callEnd);
}
for (const id of ["n5", "n6"]) slide(id);
images.at(-1).d += 1.2; T += 1.2;

// Video (30 fps), audio mix, subtitles.
const list = images.map((i) => `file '${i.file}'\nduration ${i.d.toFixed(4)}`).join("\n") + `\nfile '${images.at(-1).file}'\n`;
fs.writeFileSync(`${B}/list_${MODE}.txt`, list);
sh("ffmpeg", ["-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", `${B}/list_${MODE}.txt`, "-vf", "fps=30,scale=1920:1080,format=yuv420p", "-c:v", "libx264", "-crf", "18", "-preset", "medium", "-t", T.toFixed(3), `${B}/video_${MODE}.mp4`]);
const filter = audio.map((a, i) => `[${i}:a]aresample=48000,aformat=channel_layouts=stereo,adelay=${Math.round(a.at * 1000)}:all=1[a${i}]`).join(";") +
  `;${audio.map((_, i) => `[a${i}]`).join("")}amix=inputs=${audio.length}:normalize=0:duration=longest,loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000,apad[out]`; // -16 LUFS: usual loudness for online video
sh("ffmpeg", ["-y", "-v", "error", ...audio.flatMap((a) => ["-i", a.file]), "-filter_complex", filter, "-map", "[out]", "-t", T.toFixed(3), "-c:a", "pcm_s16le", `${B}/audio_${MODE}.wav`]);
const out = `${ROOT}/bridge_demo${MODE === "full" ? "_full" : ""}`;
sh("ffmpeg", ["-y", "-v", "error", "-i", `${B}/video_${MODE}.mp4`, "-i", `${B}/audio_${MODE}.wav`, "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", `${out}.mp4`]);
const ts = (s) => { const ms = Math.round(s * 1000); const p = (n, w = 2) => String(n).padStart(w, "0"); return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`; };
fs.writeFileSync(`${out}.srt`, subs.sort((a, b) => a[0] - b[0]).map(([a, b, text], i) => `${i + 1}\n${ts(a)} --> ${ts(b)}\n${text}\n`).join("\n"));
console.log(`${out}.mp4  ${Math.floor(T / 60)}:${String(Math.round(T % 60)).padStart(2, "0")}  (${images.length} images, ${audio.length} audio clips, ${subs.length} subtitles)`);

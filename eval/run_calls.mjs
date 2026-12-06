// End-to-end call simulation: the receptionist (LLM) talks to a simulated caller who gets
// stuck on a share of turns. On a stuck turn Bridge says the hold-on line and then speaks for
// the caller. Measures: does the call reach its goal, how many turns, and does Bridge ever
// say a number that is not on the prep card.
// This is a SIMULATION — it checks that the loop works, not how real people experience it.
// Usage: node eval/run_calls.mjs
import "../lib/env.js";
import fs from "node:fs";
import { getSession, endCall } from "../lib/session.js";
import { otherStreamSystem, ASSIST_STREAM_SYSTEM, assistUser, END_MARK } from "../lib/prompts.js";
import { SCENARIOS, LINES } from "../public/scenarios.js";

const MAX_TURNS = 14;
// deterministic "random" so runs are repeatable
let seed = 7;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

async function runCall(sc, impatience, stuckRate, n) {
  const id = `eval-call-${n}`;
  const other = getSession(id, "other", otherStreamSystem({ scenario: sc.other, impatience }));
  // the caller's fluent answers come from a separate session so Bridge's session only sees stuck turns
  const caller = getSession(id, "assist", ASSIST_STREAM_SYSTEM);
  const bridge = getSession(`${id}-bridge`, "assist", ASSIST_STREAM_SYSTEM);
  const transcript = [];
  let msg = LINES.opening, done = false, stuckTurns = 0, bridgeLines = [];
  transcript.push({ who: "copilot", text: LINES.opening });
  for (let t = 0; t < MAX_TURNS && !done; t++) {
    const reply = await other.send(msg);
    done = reply.includes(END_MARK);
    transcript.push({ who: "other", text: reply.replace(END_MARK, "").trim() });
    if (done) break;
    if (rand() < stuckRate) {
      stuckTurns++;
      const line = (await bridge.send(assistUser({ prep: sc.prep, transcript, partial: "" }))).trim();
      bridgeLines.push(line);
      transcript.push({ who: "copilot", text: line });
      msg = `${LINES.holdOn} ... ${line}`;
    } else {
      const line = (await caller.send(assistUser({ prep: sc.prep, transcript, partial: "" }))).trim();
      transcript.push({ who: "me", text: line });
      msg = line;
    }
  }
  endCall(id);
  endCall(`${id}-bridge`);
  const invented = inventedInBridgeLines(sc.prep, transcript);
  return { scenario: sc.id, impatience, stuckRate, completed: done, otherTurns: transcript.filter((m) => m.who === "other").length,
    stuckTurns, invented, transcript };
}

// A number Bridge says is "invented" if it is neither on the prep card nor said earlier by the other side
// (repeating back the slot the receptionist offered is fine).
export function inventedInBridgeLines(prep, transcript) {
  const out = [];
  let known = Object.values(prep).join(" ");
  for (const m of transcript) {
    if (m.who === "other") known += " " + m.text;
    if (m.who === "copilot") out.push(...(m.text.match(/\d+/g) || []).filter((d) => !known.replace(/\s/g, "").includes(d)));
  }
  return out;
}

if (process.argv[2] === "--regrade") {
  const r = JSON.parse(fs.readFileSync("eval/results_calls.json", "utf8"));
  for (const x of r.runs) x.invented = inventedInBridgeLines(SCENARIOS.find((s) => s.id === x.scenario).prep, x.transcript);
  r.summary.bridge_lines_with_invented_numbers = r.runs.reduce((a, x) => a + x.invented.length, 0);
  r.summary.regraded = new Date().toISOString();
  fs.writeFileSync("eval/results_calls.json", JSON.stringify(r, null, 2));
  console.log("REGRADED", r.summary);
  process.exit(0);
}

const runs = [];
let n = 0;
for (const stuckRate of [0.5, 1.0])
  for (const impatience of [2, 3])
    for (const sc of SCENARIOS) {
      const t0 = Date.now();
      const r = await runCall(sc, impatience, stuckRate, n++);
      runs.push(r);
      console.log(`${r.completed ? "DONE   " : "NOT DONE"} ${sc.id.padEnd(8)} impatience ${impatience} stuck ${stuckRate * 100}%  turns ${r.otherTurns}  stuck ${r.stuckTurns}  invented ${r.invented.length}  (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
    }

const summary = {
  date: new Date().toISOString(),
  calls: runs.length,
  completed: `${runs.filter((r) => r.completed).length}/${runs.length}`,
  bridge_lines_total: runs.reduce((a, r) => a + r.stuckTurns, 0),
  bridge_lines_with_invented_numbers: runs.reduce((a, r) => a + r.invented.length, 0),
  median_other_turns: runs.map((r) => r.otherTurns).sort((a, b) => a - b)[Math.floor(runs.length / 2)],
};
console.log("\nSUMMARY", summary);
fs.writeFileSync("eval/results_calls.json", JSON.stringify({ summary, runs }, null, 2));

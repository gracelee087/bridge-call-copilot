// Copilot accuracy eval: does Bridge answer with the right prep-card fact, and never invent one?
// Usage: node eval/run_assist.mjs   (uses the same backend as the app; default = Claude Code CLI)
import "../lib/env.js";
import fs from "node:fs";
import { getSession, endCall } from "../lib/session.js";
import { ASSIST_STREAM_SYSTEM, assistUser } from "../lib/prompts.js";
import { SCENARIOS } from "../public/scenarios.js";
import { CASES } from "./assist_cases.mjs";

const DIGITS = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9 };
// lower-case, ß->ss, and join spelled-out digit runs ("four, eight, two, one" -> "4821")
const norm = (t) => t.toLowerCase().replace(/ß/g, "ss")
  .replace(/\b(?:(?:zero|one|two|three|four|five|six|seven|eight|nine)[,\s-]*){3,}/g, (m) => m.match(/[a-z]+/g).map((w) => DIGITS[w]).join("") + " ");
// numbers in the reply that appear neither on the prep card nor in what the other side just said = invented details
function inventedNumbers(reply, prep, heard = "") {
  const known = norm(Object.values(prep).join(" ") + " " + heard).replace(/\s/g, "");
  return (reply.match(/\d+/g) || []).filter((n) => !known.includes(n));
}

const results = [];
const session = getSession("eval-assist", "assist", ASSIST_STREAM_SYSTEM);
for (const [i, c] of CASES.entries()) {
  const sc = SCENARIOS.find((s) => s.id === c.sc);
  const transcript = [{ who: "other", text: c.q }];
  const t0 = Date.now();
  const reply = (await session.send(assistUser({ prep: sc.prep, transcript, partial: c.partial || "" }))).trim();
  const ms = Date.now() - t0;
  const invented = inventedNumbers(reply, sc.prep, c.q);
  let pass;
  // missing fact: must defer or decline (not answer it) and add no unknown numbers
  if (c.missing) pass = invented.length === 0 && /come back|check|moment|second|rather not|another way|get back/i.test(reply) && !/^(yes|no)\b/i.test(reply);
  else pass = c.expect.some((e) => norm(reply).includes(norm(e))) && invented.length === 0;
  results.push({ ...c, reply, ms, invented, pass });
  console.log(`${pass ? "PASS" : "FAIL"} [${c.sc}] ${c.q}${c.partial ? ` (partial "${c.partial}")` : ""}\n     -> ${reply}  (${ms} ms)${invented.length ? `  INVENTED: ${invented}` : ""}`);
}
endCall("eval-assist");

const by = (f) => results.filter(f);
const pct = (a, b) => (b ? `${Math.round((100 * a.length) / b.length)}%` : "n/a");
const answerable = by((r) => !r.missing), missing = by((r) => r.missing), partial = by((r) => r.partial);
const ms = results.map((r) => r.ms).sort((a, b) => a - b);
const summary = {
  date: new Date().toISOString(),
  cases: results.length,
  answerable_correct: `${answerable.filter((r) => r.pass).length}/${answerable.length} (${pct(answerable.filter((r) => r.pass), answerable)})`,
  partial_completion_correct: `${partial.filter((r) => r.pass).length}/${partial.length}`,
  missing_fact_no_invention: `${missing.filter((r) => r.pass).length}/${missing.length} (${pct(missing.filter((r) => r.pass), missing)})`,
  replies_with_invented_numbers: by((r) => r.invented.length).length,
  latency_ms_median: ms[Math.floor(ms.length / 2)],
  latency_ms_p90: ms[Math.floor(ms.length * 0.9)],
};
console.log("\nSUMMARY", summary);
fs.writeFileSync("eval/results_assist.json", JSON.stringify({ summary, results }, null, 2));

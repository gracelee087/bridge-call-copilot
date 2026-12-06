// Streams the other side's next reply as NDJSON lines: {"delta": "..."} ... {"final": "...", "done": bool}
import { getSession } from "../lib/session.js";
import { otherStreamSystem, END_MARK } from "../lib/prompts.js";

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  const { callId, scenario, impatience, message } = req.body || {};
  if (!callId) return res.status(400).json({ error: "callId required" });
  res.setHeader("Content-Type", "application/x-ndjson");
  res.setHeader("Cache-Control", "no-cache");
  const write = (o) => res.write(JSON.stringify(o) + "\n");
  try {
    const session = getSession(callId, "other", otherStreamSystem({ scenario, impatience: impatience ?? 2 }));
    const text = await session.send(message || "[call connected]", (d) => write({ delta: d }));
    const done = text.includes(END_MARK);
    write({ final: text.replace(END_MARK, "").trim(), done });
  } catch (e) {
    write({ error: e.message });
  }
  res.end();
}

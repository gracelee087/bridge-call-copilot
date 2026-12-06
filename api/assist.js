import { getSession } from "../lib/session.js";
import { ASSIST_STREAM_SYSTEM, assistUser } from "../lib/prompts.js";

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  try {
    const { callId, prep, transcript, partial } = req.body || {};
    if (!callId) return res.status(400).json({ error: "callId required" });
    const t0 = Date.now();
    const session = getSession(callId, "assist", ASSIST_STREAM_SYSTEM);
    const say = (await session.send(assistUser({ prep: prep || {}, transcript, partial }))).trim().replace(/^"|"$/g, "");
    res.status(200).json({ say, ms: Date.now() - t0 });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
}

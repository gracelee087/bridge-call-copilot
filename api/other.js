import { jsonCall } from "../lib/llm.js";
import { OTHER_SYSTEM, OTHER_SCHEMA, otherUser } from "../lib/prompts.js";

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  try {
    const { scenario, impatience, transcript } = req.body || {};
    const r = await jsonCall({ system: OTHER_SYSTEM, user: otherUser({ scenario, impatience: impatience ?? 2, transcript }), schema: OTHER_SCHEMA });
    res.status(200).json({ ...r.data, ms: r.ms });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
}

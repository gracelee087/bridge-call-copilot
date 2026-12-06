import { endCall } from "../lib/session.js";

export default async function handler(req, res) {
  endCall((req.body || {}).callId);
  res.status(200).json({ ok: true });
}

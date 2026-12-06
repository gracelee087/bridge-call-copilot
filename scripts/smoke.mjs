import "../lib/env.js";
import { jsonCall } from "../lib/llm.js";
const schema = { type: "object", properties: { say: { type: "string" } }, required: ["say"], additionalProperties: false };
for (const effort of ["low", "medium"]) {
  const r = await jsonCall({ system: "Reply with a short polite sentence.", user: "Say hello to a receptionist.", schema, effort });
  console.log(effort, r.ms + "ms", r.model, JSON.stringify(r.data));
}

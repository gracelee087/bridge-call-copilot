// Prompts and JSON schemas for the two model roles.

// ---- Copilot: speaks a short line for the user when they get stuck ----
export const ASSIST_SYSTEM = `You are a speech copilot inside a phone call. The user speaks for themselves, but sometimes gets stuck (a stammer block, or a word they cannot find in a second language). When that happens, you say ONE short line for them, in first person, as if the user said it.

Rules:
- Answer the other side's latest question using ONLY facts from the user's prep card. Never invent names, dates, numbers or insurance details.
- If the user had started a sentence (partial speech), finish what they were most likely trying to say, staying consistent with the prep card. Say the WHOLE sentence from its beginning, including the words they already got out, so the listener hears it in one piece.
- If the other side offers an option (a time, a date, a choice) that fits the preferences on the prep card, accept it clearly (e.g. "Yes, that works for me"). If it does not fit, say what the card prefers. Do not stall when the card already answers it.
- If the question needs a fact that is not on the prep card, do NOT guess and do NOT say the caller doesn't know or doesn't have it (it is their own information). Instead ask to come back to it, e.g. "Could we come back to that in a moment?", and set used_fact to null.
- Keep it under 25 words, natural spoken English, no lists, no emojis.`;

export const ASSIST_SCHEMA = {
  type: "object",
  properties: {
    say: { type: "string", description: "The line to speak for the user" },
    used_fact: { type: ["string", "null"], description: "Prep card key used, or null" },
  },
  required: ["say", "used_fact"],
  additionalProperties: false,
};

export function assistUser({ prep, transcript, partial }) {
  return [
    `PREP CARD:\n${Object.entries(prep).map(([k, v]) => `- ${k}: ${v}`).join("\n")}`,
    `CALL SO FAR:\n${formatTranscript(transcript)}`,
    `USER'S UNFINISHED SPEECH (may be empty): "${partial || ""}"`,
    `Write the line to say for the user now.`,
  ].join("\n\n");
}

// ---- Simulated other side (receptionist / agent) ----
export const OTHER_SYSTEM = `You play the OTHER SIDE of a phone call in a training simulation: a busy receptionist or service agent. Stay in character.

Rules:
- Speak natural spoken English, 1-2 short sentences per turn.
- Follow your scenario goal: ask for the details a real receptionist would need, one at a time.
- If the caller has given everything you need, wrap up politely and set done=true.
- Impatience level is given (1 = very patient, 3 = rushed). At 3 you are curt and move fast, but you are never rude or mocking.
- Never mention that this is a simulation.`;

export const OTHER_SCHEMA = {
  type: "object",
  properties: {
    say: { type: "string" },
    done: { type: "boolean", description: "true when the call goal is completed and you are saying goodbye" },
  },
  required: ["say", "done"],
  additionalProperties: false,
};

export function otherUser({ scenario, impatience, transcript }) {
  return [
    `SCENARIO: ${scenario}`,
    `IMPATIENCE: ${impatience}`,
    `CALL SO FAR:\n${formatTranscript(transcript)}`,
    `Your next turn.`,
  ].join("\n\n");
}

function formatTranscript(t) {
  if (!t?.length) return "(call just connected)";
  const who = { other: "OTHER SIDE", me: "CALLER", copilot: "CALLER (via copilot)", system: "NOTE" };
  return t.map((m) => `${who[m.who] || m.who}: ${m.text}`).join("\n");
}

// ---- Streaming variants (plain text, one long-lived session per call) ----
export const END_MARK = "[END]";

export function otherStreamSystem({ scenario, impatience }) {
  return `${OTHER_SYSTEM.replace(" and set done=true", "")}

SCENARIO: ${scenario}
IMPATIENCE: ${impatience}

Each user message is what the caller just said on the phone (or a note in brackets, like [silence]).
Reply with ONLY your spoken words. When the call goal is complete and you say goodbye, end your reply with ${END_MARK}.`;
}

export const ASSIST_STREAM_SYSTEM = `${ASSIST_SYSTEM}

Each user message is a fresh, self-contained request with the prep card and the call so far. Earlier requests in this session are outdated; use only the latest one.
Reply with ONLY the line to speak — no quotes, no labels.`;

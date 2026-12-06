// A long-lived, streaming conversation with Claude, one per role per call.
// Backend "cli": keeps one `claude -p --input-format stream-json` process alive, so each turn
// starts streaming in about a second instead of paying CLI start-up every time.
// Backend "api": Anthropic SDK streaming with the same interface (needs ANTHROPIC_API_KEY).
import { spawn } from "node:child_process";
import Anthropic from "@anthropic-ai/sdk";
import { MODEL } from "./llm.js";

const BACKEND = process.env.LLM_BACKEND || "cli";

class CliSession {
  constructor(system) {
    const env = { ...process.env };
    delete env.ANTHROPIC_API_KEY; // use the Claude Code login, not a stray key
    this.proc = spawn(process.env.CLAUDE_BIN || "claude", [
      "-p", "--input-format", "stream-json", "--output-format", "stream-json",
      "--include-partial-messages", "--verbose",
      "--system-prompt", system, "--model", MODEL, "--effort", "low",
      "--tools", "", "--strict-mcp-config", "--setting-sources", "", "--no-session-persistence",
    ], { env, windowsHide: true });
    this.buf = "";
    this.turn = null; // { onDelta, resolve, reject, text }
    this.queue = Promise.resolve();
    this.proc.stdout.on("data", (d) => this.#onData(d));
    this.proc.on("exit", () => this.turn?.reject(new Error("claude CLI session ended")));
    this.proc.on("error", (e) => this.turn?.reject(e));
  }
  #onData(d) {
    this.buf += d;
    let i;
    while ((i = this.buf.indexOf("\n")) >= 0) {
      const line = this.buf.slice(0, i).trim();
      this.buf = this.buf.slice(i + 1);
      if (!line || !this.turn) continue;
      let ev;
      try { ev = JSON.parse(line); } catch { continue; }
      if (ev.type === "stream_event" && ev.event?.delta?.type === "text_delta") {
        this.turn.text += ev.event.delta.text;
        this.turn.onDelta?.(ev.event.delta.text);
      } else if (ev.type === "result") {
        const t = this.turn;
        this.turn = null;
        ev.is_error ? t.reject(new Error(ev.result || "claude CLI error")) : t.resolve(t.text || ev.result || "");
      }
    }
  }
  // Turns are serialized: a new send waits for the previous one to finish.
  send(text, onDelta) {
    const run = () => new Promise((resolve, reject) => {
      this.turn = { onDelta, resolve, reject, text: "" };
      this.proc.stdin.write(JSON.stringify({ type: "user", message: { role: "user", content: text } }) + "\n");
    });
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    return p;
  }
  close() {
    this.proc.stdin.end();
    setTimeout(() => this.proc.kill(), 2000);
  }
}

class ApiSession {
  static client;
  constructor(system) {
    ApiSession.client ??= new Anthropic();
    this.system = system;
    this.messages = [];
    this.queue = Promise.resolve();
  }
  send(text, onDelta) {
    const run = async () => {
      this.messages.push({ role: "user", content: text });
      const stream = ApiSession.client.messages.stream({
        model: MODEL, max_tokens: 1024, system: this.system, messages: this.messages,
        output_config: { effort: "low" },
      });
      stream.on("text", (t) => onDelta?.(t));
      const msg = await stream.finalMessage();
      const out = msg.content.filter((b) => b.type === "text").map((b) => b.text).join("");
      this.messages.push({ role: "assistant", content: out });
      return out;
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    return p;
  }
  close() {}
}

// callId -> { other, assist, last }
const calls = new Map();
export function getSession(callId, role, system) {
  let c = calls.get(callId);
  if (!c) calls.set(callId, (c = {}));
  c.last = Date.now();
  return (c[role] ??= BACKEND === "api" ? new ApiSession(system) : new CliSession(system));
}
export function endCall(callId) {
  const c = calls.get(callId);
  if (!c) return;
  c.other?.close();
  c.assist?.close();
  calls.delete(callId);
}
// Close sessions left open (e.g. the tab was closed mid-call).
setInterval(() => {
  for (const [id, c] of calls) if (Date.now() - c.last > 10 * 60 * 1000) endCall(id);
}, 60 * 1000).unref();

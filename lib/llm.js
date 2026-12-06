import Anthropic from "@anthropic-ai/sdk";
import { execFile } from "node:child_process";

export const MODEL = "claude-opus-5-5";

// Two backends:
//  - "cli" (default for local dev): runs the Claude Code CLI headless, using the developer's
//    Claude Code login (subscription). Slower to start (~2-3 s), works only on this machine.
//  - "api": Anthropic SDK with ANTHROPIC_API_KEY. Needed for any hosted deployment.
const BACKEND = process.env.LLM_BACKEND || "cli";

// Returns { data, ms, backend }.
export async function jsonCall(opts) {
  const t0 = Date.now();
  const data = BACKEND === "api" ? await viaApi(opts) : await viaCli(opts);
  return { data, ms: Date.now() - t0, backend: BACKEND };
}

let client;
async function viaApi({ system, user, schema, effort = "low", maxTokens = 1024 }) {
  client ??= new Anthropic();
  // Server-side refusal fallback is enabled ("default" routing).
  const res = await client.beta.messages.create({
    model: MODEL,
    max_tokens: maxTokens,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort, format: { type: "json_schema", schema } },
    system,
    messages: [{ role: "user", content: user }],
  });
  if (res.stop_reason === "refusal") throw new Error("Model declined the request");
  return JSON.parse(res.content.filter((b) => b.type === "text").map((b) => b.text).join(""));
}

function viaCli({ system, user, schema, effort = "low" }) {
  const args = [
    "-p", user,
    "--system-prompt", system,
    "--json-schema", JSON.stringify(schema),
    "--output-format", "json",
    "--model", MODEL,
    "--effort", effort,
    "--tools", "",
    "--strict-mcp-config",
    "--setting-sources", "",
    "--no-session-persistence",
  ];
  // Drop any API key from the child env so the CLI uses the Claude Code login.
  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY;
  return new Promise((resolve, reject) => {
    execFile(process.env.CLAUDE_BIN || "claude", args, { env, timeout: 60000, maxBuffer: 4 << 20, windowsHide: true }, (err, stdout, stderr) => {
      if (err && !stdout) return reject(new Error(`claude CLI failed: ${stderr || err.message}`));
      try {
        const out = JSON.parse(stdout);
        if (out.is_error || !out.structured_output) return reject(new Error(`claude CLI: ${out.result || "no structured output"}`));
        resolve(out.structured_output);
      } catch {
        reject(new Error(`claude CLI returned non-JSON: ${stdout.slice(0, 200)}`));
      }
    });
  });
}

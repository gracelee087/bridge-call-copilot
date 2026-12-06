// Load ./.env for local dev. Values here override variables already set in the shell,
// so a stale system-wide ANTHROPIC_API_KEY does not shadow the project key. (Vercel sets env itself.)
import fs from "node:fs";
if (fs.existsSync(".env")) {
  for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !line.trim().startsWith("#")) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

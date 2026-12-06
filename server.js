import "./lib/env.js";
// Local dev server: serves public/ and routes /api/* to the same handlers Vercel uses.
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import assist from "./api/assist.js";
import other from "./api/other.js";
import turn from "./api/turn.js";
import end from "./api/end.js";
import health from "./api/health.js";

const routes = { "/api/assist": assist, "/api/other": other, "/api/turn": turn, "/api/end": end, "/api/health": health };
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".mp3": "audio/mpeg" };
const PORT = process.env.PORT || 3000;
const DETECTOR = process.env.DETECTOR_URL || "http://127.0.0.1:8766";

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  // Local stutter detector (ml/serve_detector.py): pass raw audio through, report if it is not running.
  if (url.pathname === "/api/stutter") {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    try {
      const r = await fetch(`${DETECTOR}${req.method === "POST" ? "/predict" : "/health"}`,
        req.method === "POST" ? { method: "POST", body: Buffer.concat(chunks) } : {});
      res.statusCode = r.status;
      res.setHeader("Content-Type", "application/json");
      return res.end(await r.text());
    } catch {
      res.statusCode = 503;
      res.setHeader("Content-Type", "application/json");
      return res.end(JSON.stringify({ ok: false, error: "detector not running" }));
    }
  }
  const handler = routes[url.pathname];
  if (handler) {
    let body = "";
    for await (const c of req) body += c;
    req.body = body ? JSON.parse(body) : {};
    res.status = (s) => ((res.statusCode = s), res);
    res.json = (o) => (res.setHeader("Content-Type", "application/json"), res.end(JSON.stringify(o)));
    return handler(req, res);
  }
  const file = path.join("public", url.pathname === "/" ? "index.html" : url.pathname);
  try {
    const data = await fs.readFile(file);
    res.setHeader("Content-Type", types[path.extname(file)] || "application/octet-stream");
    res.end(data);
  } catch {
    res.statusCode = 404;
    res.end("Not found");
  }
}).listen(PORT, () => console.log(`http://localhost:${PORT}`));

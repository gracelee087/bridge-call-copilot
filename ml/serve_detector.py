"""Local inference server for the fine-tuned stutter (block) detector.

POST /predict  body = 3 s of 16 kHz mono audio as little-endian float32 (48,000 samples)
               -> {"p": probability of disfluency, "threshold": t, "ms": inference time}
GET  /health   -> {"ok": true, "threshold": t}

Usage: python ml/serve_detector.py [--model ml/runs/block_detector/model] [--port 8766]
Audio is processed in memory and never written to disk.
"""
import argparse, json, os, time
from http.server import BaseHTTPRequestHandler, HTTPServer
import numpy as np
import torch
from transformers import AutoFeatureExtractor, AutoModelForAudioClassification

SR, CLIP = 16000, 3 * 16000

ap = argparse.ArgumentParser()
ap.add_argument("--model", default=os.path.join(os.path.dirname(__file__), "runs", "block_detector", "model"))
ap.add_argument("--port", type=int, default=8766)
args = ap.parse_args()

fe = AutoFeatureExtractor.from_pretrained(args.model)
model = AutoModelForAudioClassification.from_pretrained(args.model).eval()
THRESHOLD = json.load(open(os.path.join(args.model, "threshold.json")))["threshold"]


def predict(x):
    x = x[-CLIP:]
    x = np.pad(x, (CLIP - len(x), 0))
    with torch.no_grad():
        inp = fe([x], sampling_rate=SR, return_tensors="pt")
        return float(torch.softmax(model(**inp).logits, -1)[0, 1])


class Handler(BaseHTTPRequestHandler):
    def _json(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/health":
            return self._json(200, {"ok": True, "threshold": THRESHOLD})
        self._json(404, {"error": "not found"})

    def do_POST(self):
        if self.path != "/predict":
            return self._json(404, {"error": "not found"})
        n = int(self.headers.get("Content-Length", 0))
        if n == 0 or n % 4 or n > CLIP * 4 * 2:
            return self._json(400, {"error": "send float32 16 kHz audio, up to 6 s"})
        x = np.frombuffer(self.rfile.read(n), dtype="<f4").astype(np.float32)
        t0 = time.time()
        p = predict(x)
        self._json(200, {"p": round(p, 3), "threshold": THRESHOLD, "ms": round((time.time() - t0) * 1000)})

    def log_message(self, *a):
        pass


predict(np.zeros(CLIP, dtype=np.float32))  # warm-up
print(f"stutter detector ready on http://127.0.0.1:{args.port} (threshold {THRESHOLD})", flush=True)
HTTPServer(("127.0.0.1", args.port), Handler).serve_forever()

"""(A) Pick a high-precision operating point for the app: the lowest threshold whose precision on the
validation shows is >= 0.9, then report it on the test shows. (B) Score the model on clear-cut test clips
(all 3 annotators agree). Uses the same show split as training.

Usage: python operating_point.py --model runs/block_detector/model --out runs/block_detector/operating_point.json
"""
import argparse, json
import numpy as np
import torch
from sklearn.metrics import precision_score
from transformers import AutoFeatureExtractor, AutoModelForAudioClassification
from train_block_detector import load_table, label_frame, split_by_show, decode, metrics, SR

ap = argparse.ArgumentParser()
ap.add_argument("--model", default="runs/block_detector/model")
ap.add_argument("--out", default="runs/block_detector/operating_point.json")
ap.add_argument("--target", type=float, default=0.9)
args = ap.parse_args()

dev = "cuda" if torch.cuda.is_available() else "cpu"
fe = AutoFeatureExtractor.from_pretrained(args.model)
model = AutoModelForAudioClassification.from_pretrained(args.model).to(dev).eval()
tuned = json.load(open(f"{args.model}/threshold.json"))["threshold"]

base = load_table(range(7))
df, clear = label_frame(base), label_frame(base, strict=True)
del base
_, va, te = split_by_show(df)


def probs(part, bs=64):
    out = []
    with torch.no_grad(), torch.autocast(dev, enabled=dev == "cuda"):
        for i in range(0, len(part), bs):
            X = [decode(a) for a in part.audio.iloc[i:i + bs]]
            inp = {k: v.to(dev) for k, v in fe(X, sampling_rate=SR, return_tensors="pt", padding=True).items()}
            out.append(torch.softmax(model(**inp).logits.float(), -1)[:, 1].cpu().numpy())
    return np.concatenate(out)


val, test = df[df.Show.isin(va)], df[df.Show.isin(te)]
pva, pte = probs(val), probs(test)
yva, yte = val.y.values, test.y.values

grid = np.round(np.arange(0.30, 0.996, 0.01), 2)
ok = [t for t in grid if (pva >= t).sum() >= 30 and precision_score(yva, pva >= t, zero_division=0) >= args.target]
t_hi = float(min(ok)) if ok else None
res = {"target_precision": args.target, "threshold_high_precision": t_hi, "threshold_tuned_f1": tuned,
       "val_at_high": metrics(yva, pva, t_hi) if t_hi else None,
       "test_at_high": metrics(yte, pte, t_hi) if t_hi else None,
       "test_curve": [{"threshold": float(t), **metrics(yte, pte, t)} for t in (0.45, 0.6, 0.7, 0.8, 0.9, 0.95)]}
# (B) the same predictions, restricted to clear-cut test clips (a subset of the test clips)
m = test.index.isin(clear.index)
yc = clear.loc[test.index[m], "y"].values
res["clear_test"] = {"clips": int(m.sum()), "at_tuned": metrics(yc, pte[m], tuned),
                     "at_high": metrics(yc, pte[m], t_hi) if t_hi else None}
print(json.dumps(res, indent=1))
json.dump(res, open(args.out, "w"), indent=2)

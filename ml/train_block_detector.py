"""Fine-tune a stutter (disfluency) detector on SEP-28k + FluencyBank, and compare it with
simple baselines on speakers the model never saw.

Task: 3-second clip -> "disfluent" (block, prolongation, sound or word repetition) vs "fluent".
Labels: a class counts if at least 2 of the 3 annotators chose it (SEP-28k label counts).
Split: by podcast show, so the same speakers never appear in both train and test.

Data: Hugging Face mirror saeedzou/sep28k-fluencybank-stutter-dataset (audio included).
SEP-28k annotations are CC BY-NC 4.0 (Apple); audio copyright stays with the podcast owners.
We use the data only to train and evaluate; we do not redistribute it.

Usage:
  python train_block_detector.py --smoke            # tiny local CPU run to check the pipeline
  python train_block_detector.py --out runs/w2v     # full run (GPU, e.g. Colab T4)
"""
import argparse, io, json, os, random, time
import numpy as np

STUTTER = ["Block", "Prolongation", "SoundRep", "WordRep"]
REPO = "saeedzou/sep28k-fluencybank-stutter-dataset"
N_SHARDS = 7
SR = 16000
CLIP = 3 * SR


# ---------------------------------------------------------------- data
def load_table(shards, local_dir=None):
    import pyarrow.parquet as pq
    from huggingface_hub import hf_hub_download
    rows = []
    for i in shards:
        name = f"data/train-{i:05d}-of-{N_SHARDS:05d}.parquet"
        path = os.path.join(local_dir, os.path.basename(name)) if local_dir else hf_hub_download(REPO, name, repo_type="dataset")
        t = pq.read_table(path).to_pandas()
        rows.append(t)
        print(f"loaded {name}: {len(t)} clips")
    import pandas as pd
    return pd.concat(rows, ignore_index=True)


def label_frame(df, strict=False):
    """Keep clean clips with a clear majority label; add y (1 = disfluent).
    strict: keep only clear-cut clips, where all 3 annotators agree (a subset of the default clips)."""
    bad = (df.PoorAudioQuality >= 2) | (df.Music >= 2) | (df.NoSpeech >= 2) | (df.DifficultToUnderstand >= 2)
    dis = (df[STUTTER].max(axis=1) >= 2)
    flu = (df.NoStutteredWords >= 2) & ~dis
    if strict:
        dis_k, flu_k = df[STUTTER].max(axis=1) >= 3, (df.NoStutteredWords >= 3) & ~dis
    else:
        dis_k, flu_k = dis, flu
    df = df[~bad & (dis_k | flu_k)].copy()
    df["y"] = dis_k[df.index].astype(int)
    return df


def decode(audio_cell):
    import soundfile as sf
    b = audio_cell["bytes"] if isinstance(audio_cell, dict) else audio_cell
    x, sr = sf.read(io.BytesIO(b), dtype="float32")
    if x.ndim > 1:
        x = x.mean(axis=1)
    if sr != SR:
        import librosa
        x = librosa.resample(x, orig_sr=sr, target_sr=SR)
    x = x[:CLIP]
    return np.pad(x, (0, CLIP - len(x)))


def split_by_show(df, seed=0, test_frac=0.2, val_frac=0.1):
    """Whole shows go to test / val / train. Prints the shows so the split is reproducible."""
    shows = sorted(df.Show.unique())
    rng = random.Random(seed)
    rng.shuffle(shows)
    counts = df.Show.value_counts()
    test, val, n = [], [], len(df)
    for s in shows:
        if sum(counts[t] for t in test) < test_frac * n:
            test.append(s)
        elif sum(counts[v] for v in val) < val_frac * n:
            val.append(s)
    train = [s for s in shows if s not in test + val]
    return train, val, test


# ---------------------------------------------------------------- baselines
def hand_features(x):
    """Energy / pause features — what a silence-based rule can see."""
    x = x.astype(np.float32)
    frame = 400  # 25 ms
    e = np.sqrt(np.mean(x[: len(x) // frame * frame].reshape(-1, frame) ** 2, axis=1) + 1e-10)
    db = 20 * np.log10(e)
    silent = db < (db.max() - 35)
    runs, cur = [], 0
    for s in silent:
        cur = cur + 1 if s else 0
        runs.append(cur)
    zc = np.mean(np.abs(np.diff(np.sign(x))) > 0)
    return np.array([db.mean(), db.std(), silent.mean(), max(runs) * 0.025, np.mean(np.abs(np.diff(db))), zc], dtype=np.float32)


def metrics(y, p, thr=0.5):
    from sklearn.metrics import f1_score, precision_score, recall_score, roc_auc_score, accuracy_score
    yhat = (p >= thr).astype(int)
    return {
        "f1": round(float(f1_score(y, yhat)), 3),
        "precision": round(float(precision_score(y, yhat, zero_division=0)), 3),
        "recall": round(float(recall_score(y, yhat)), 3),
        "accuracy": round(float(accuracy_score(y, yhat)), 3),
        "auroc": round(float(roc_auc_score(y, p)), 3) if len(set(y)) > 1 else None,
        "n": int(len(y)), "positives": int(np.sum(y)),
    }


def best_threshold(y, p):
    from sklearn.metrics import f1_score
    grid = np.linspace(0.05, 0.95, 19)
    return float(grid[int(np.argmax([f1_score(y, (p >= t).astype(int)) for t in grid]))])


# ---------------------------------------------------------------- fine-tuning
def finetune(Xtr, ytr, Xva, yva, args):
    import torch
    from transformers import AutoFeatureExtractor, AutoModelForAudioClassification
    dev = "cuda" if torch.cuda.is_available() else "cpu"
    fe = AutoFeatureExtractor.from_pretrained(args.model)
    model = AutoModelForAudioClassification.from_pretrained(args.model, num_labels=2,
        id2label={0: "fluent", 1: "disfluent"}, label2id={"fluent": 0, "disfluent": 1}).to(dev)
    if hasattr(model, "freeze_feature_encoder"):
        model.freeze_feature_encoder()
    opt = torch.optim.AdamW([p for p in model.parameters() if p.requires_grad], lr=args.lr, weight_decay=0.01)
    pos = ytr.mean()
    lossf = torch.nn.CrossEntropyLoss(weight=torch.tensor([pos, 1 - pos], dtype=torch.float32, device=dev) * 2)
    steps = args.epochs * int(np.ceil(len(Xtr) / args.bs))
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=args.lr, total_steps=steps, pct_start=0.1)
    use_amp = dev == "cuda"
    scaler = torch.amp.GradScaler("cuda", enabled=use_amp)

    def batches(X, bs):
        for i in range(0, len(X), bs):
            inp = fe([x.astype(np.float32) for x in X[i:i + bs]], sampling_rate=SR, return_tensors="pt", padding=True)
            yield {k: v.to(dev) for k, v in inp.items()}

    def predict(X):
        model.eval()
        out = []
        with torch.no_grad(), torch.autocast(dev, enabled=use_amp):
            for b in batches(X, args.bs * 2):
                out.append(torch.softmax(model(**b).logits.float(), -1)[:, 1].cpu().numpy())
        return np.concatenate(out)

    best, best_state, hist = -1, None, []
    for ep in range(args.epochs):
        model.train()
        idx = np.random.permutation(len(Xtr))
        t0, tot = time.time(), 0.0
        for k in range(0, len(idx), args.bs):
            j = idx[k:k + args.bs]
            inp = fe([x.astype(np.float32) for x in Xtr[j]], sampling_rate=SR, return_tensors="pt", padding=True)
            inp = {a: v.to(dev) for a, v in inp.items()}
            with torch.autocast(dev, enabled=use_amp):
                logits = model(**inp).logits
            loss = lossf(logits.float(), torch.tensor(ytr[j], device=dev))
            opt.zero_grad()
            scaler.scale(loss).backward()
            scaler.step(opt)
            scaler.update()
            sched.step()
            tot += loss.item() * len(j)
        pva = predict(Xva)
        m = metrics(yva, pva)
        hist.append({"epoch": ep + 1, "train_loss": round(tot / len(Xtr), 4), "val": m, "sec": round(time.time() - t0)})
        print(json.dumps(hist[-1]))
        if m["f1"] > best:
            best = m["f1"]
            best_state = {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}
    model.load_state_dict(best_state)
    return model, fe, predict, hist


# ---------------------------------------------------------------- main
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default="facebook/wav2vec2-base")
    ap.add_argument("--shards", default="0,1,2,3,4,5,6")
    ap.add_argument("--local-dir", default=None, help="folder with already-downloaded parquet shards")
    ap.add_argument("--epochs", type=int, default=3)
    ap.add_argument("--bs", type=int, default=32)
    ap.add_argument("--lr", type=float, default=3e-5)
    ap.add_argument("--limit", type=int, default=0, help="max clips per split (0 = all)")
    ap.add_argument("--smoke", action="store_true", help="tiny CPU run: 1 shard, 1 epoch, few clips")
    ap.add_argument("--strict", action="store_true", help="train/evaluate only on clips where all 3 annotators agree")
    ap.add_argument("--out", default="runs/block_detector")
    args = ap.parse_args()
    if args.smoke:
        args.epochs, args.bs, args.limit = 1, 8, args.limit or 64
    random.seed(0); np.random.seed(0)
    os.makedirs(args.out, exist_ok=True)

    base = load_table([int(s) for s in args.shards.split(",")], args.local_dir)
    df = label_frame(base, args.strict)
    train_s, val_s, test_s = split_by_show(label_frame(base))  # same show split with or without --strict
    del base
    if args.smoke and not (train_s and val_s and test_s):  # one shard may hold few shows
        idx = np.random.permutation(len(df)); n = len(df)
        parts = {"train": df.iloc[idx[: n // 2]], "val": df.iloc[idx[n // 2: 3 * n // 4]], "test": df.iloc[idx[3 * n // 4:]]}
        print("smoke: not enough shows for a show split, using a random split (pipeline check only)")
    else:
        parts = {"train": df[df.Show.isin(train_s)], "val": df[df.Show.isin(val_s)], "test": df[df.Show.isin(test_s)]}
    split_info = {"train_shows": train_s, "val_shows": val_s, "test_shows": test_s}
    print(json.dumps(split_info))

    data = {}
    for k, part in parts.items():
        if args.limit:
            part = part.sample(min(args.limit, len(part)), random_state=0)
        X = np.stack([decode(a).astype(np.float16) for a in part.audio])  # float16 halves RAM (Colab has 12 GB)
        data[k] = (X, part.y.values.astype(int))
        print(f"{k}: {len(X)} clips, {part.y.mean():.1%} disfluent")

    del df, parts  # free the raw audio bytes
    import gc; gc.collect()
    results = {"config": {k: v for k, v in vars(args).items()}, "split": split_info,
               "counts": {k: {"clips": int(len(v[1])), "disfluent": int(v[1].sum())} for k, v in data.items()}}
    (Xtr, ytr), (Xva, yva), (Xte, yte) = data["train"], data["val"], data["test"]

    # Baseline 0: always "disfluent" (what a detector must beat on F1)
    results["baseline_always_disfluent"] = metrics(yte, np.ones(len(yte)))
    # Baseline 1: longest pause in the clip, threshold tuned on val (like the app's silence timer)
    pause = lambda X: np.array([hand_features(x)[3] for x in X])
    pva, pte = pause(Xva), pause(Xte)
    thr = float(np.quantile(pva, 0.5))
    from sklearn.metrics import f1_score
    cands = np.unique(np.quantile(pva, np.linspace(0.05, 0.95, 19)))
    thr = float(cands[int(np.argmax([f1_score(yva, (pva >= c).astype(int)) for c in cands]))])
    results["baseline_longest_pause"] = {**metrics(yte, (pte >= thr).astype(float)), "threshold_sec": round(thr, 3)}
    # Baseline 2: logistic regression on energy / pause features
    from sklearn.linear_model import LogisticRegression
    from sklearn.preprocessing import StandardScaler
    from sklearn.pipeline import make_pipeline
    F = lambda X: np.stack([hand_features(x) for x in X])
    lr = make_pipeline(StandardScaler(), LogisticRegression(max_iter=1000, class_weight="balanced")).fit(F(Xtr), ytr)
    t_lr = best_threshold(yva, lr.predict_proba(F(Xva))[:, 1])
    results["baseline_energy_logreg"] = {**metrics(yte, lr.predict_proba(F(Xte))[:, 1], t_lr), "threshold": t_lr}
    print(json.dumps({k: results[k] for k in results if k.startswith("baseline")}, indent=1))

    # Fine-tuned model
    model, fe, predict, hist = finetune(Xtr, ytr, Xva, yva, args)
    t_ft = best_threshold(yva, predict(Xva))
    t0 = time.time(); pte_ft = predict(Xte); infer_ms = (time.time() - t0) / len(Xte) * 1000
    results["finetuned"] = {**metrics(yte, pte_ft, t_ft), "threshold": t_ft, "model": args.model,
                            "history": hist, "infer_ms_per_clip": round(infer_ms, 1)}
    # precision / recall on every split, at 0.5 and at the val-tuned threshold (train vs val shows over-fitting)
    results["finetuned_splits"] = {}
    for k, (X, y) in data.items():
        p = pte_ft if k == "test" else predict(X)
        results["finetuned_splits"][k] = {"at_0.5": metrics(y, p, 0.5), "at_tuned": metrics(y, p, t_ft)}
    print(json.dumps(results["finetuned"], indent=1))
    print(json.dumps(results["finetuned_splits"], indent=1))

    model.save_pretrained(os.path.join(args.out, "model"))
    fe.save_pretrained(os.path.join(args.out, "model"))
    json.dump({"threshold": t_ft}, open(os.path.join(args.out, "model", "threshold.json"), "w"))
    json.dump(results, open(os.path.join(args.out, "results.json"), "w"), indent=2)
    print("saved", args.out)


if __name__ == "__main__":
    main()

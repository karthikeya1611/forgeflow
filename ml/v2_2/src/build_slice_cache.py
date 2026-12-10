"""Build and cache localized sink-anchored slices for v2.2.0 training/validation splits."""
from __future__ import annotations

import os
import sys
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import joblib
import numpy as np
import pandas as pd

REPO_ROOT = Path(r"c:\Users\laksh\OneDrive\ドキュメント\Desktop\forgeflow")
sys.path.insert(0, str(REPO_ROOT / "ml" / "src"))
sys.path.insert(0, str(REPO_ROOT / "ml" / "v2_2" / "src"))

from features_v2 import c_syntax_skeleton, split_c_subtokens  # noqa: E402
from program_slicer import extract_sink_anchored_slice  # noqa: E402

V22_DATA = REPO_ROOT / "ml" / "v2_2" / "data"
CACHE_PATH = V22_DATA / "sliced_train_val_cache.joblib"


def _process_one(code: str) -> tuple[np.ndarray, str, str, str, str, dict]:
    norm = str(code).replace("\r\n", "\n")
    res = extract_sink_anchored_slice(norm)
    return (
        res["features"],
        res["slice_text"] or "EMPTY_SLICE",
        res["slice_tags"] or "NO_SINKS",
        c_syntax_skeleton(norm),
        split_c_subtokens(norm),
        res["diag"],
    )


def extract_parallel(codes: list[str], label: str, workers: int = 4) -> dict:
    t0 = time.perf_counter()
    feats, stxts, stags, skels, subs, diags = [], [], [], [], [], []
    with ProcessPoolExecutor(max_workers=workers) as ex:
        for f, st, tg, sk, sb, dg in ex.map(_process_one, codes, chunksize=250):
            feats.append(f)
            stxts.append(st)
            stags.append(tg)
            skels.append(sk)
            subs.append(sb)
            diags.append(dg)
    dt = time.perf_counter() - t0
    err_rate = sum(1 for d in diags if d["parse_has_error"]) / max(len(diags), 1)
    avg_cov = float(np.mean([d["slice_stmts"] / max(d["total_stmts"], 1) for d in diags])) if diags else 0.0
    print(f"Sliced {label} ({len(codes)} rows) in {dt:.2f}s | parse_err={err_rate:.4f} | mean_slice_cov={avg_cov:.3f}", flush=True)
    return {
        "feats": np.asarray(feats, dtype=np.float32),
        "slice_text": stxts,
        "slice_tags": stags,
        "skel": skels,
        "sub": subs,
        "parse_err_rate": round(err_rate, 4),
        "mean_slice_coverage": round(avg_cov, 4),
    }


def main() -> int:
    if CACHE_PATH.is_file():
        print("Cache already exists:", CACHE_PATH)
        return 0

    workers = min(4, max(1, (os.cpu_count() or 2) // 2))
    dev_tr = pd.read_parquet(V22_DATA / "devign_clean_train.parquet")
    dev_va = pd.read_parquet(V22_DATA / "devign_val_canonical.parquet")
    pv_tr = pd.read_parquet(V22_DATA / "primevul_clean_train.parquet")
    pv_va = pd.read_parquet(V22_DATA / "primevul_clean_val.parquet")

    d_tr = extract_parallel(dev_tr["func"].tolist(), "devign_clean_train", workers=workers)
    d_va = extract_parallel(dev_va["func"].tolist(), "devign_val_canonical", workers=workers)
    p_tr = extract_parallel(pv_tr["func"].tolist(), "primevul_clean_train", workers=workers)
    p_va = extract_parallel(pv_va["func"].tolist(), "primevul_clean_val", workers=workers)

    # Index primevul clean cache by exact function text so pairs_train / pairs_val reuse slices identically
    pv_tr_idx = {str(f).replace("\r\n", "\n"): i for i, f in enumerate(pv_tr["func"].tolist())}
    pv_va_idx = {str(f).replace("\r\n", "\n"): i for i, f in enumerate(pv_va["func"].tolist())}

    cache = {
        "dev_tr_meta": dev_tr[["id", "project", "commit_id", "target", "commit_size", "tok_count"]],
        "dev_va_meta": dev_va[["id", "project", "commit_id", "target", "commit_size"]],
        "pv_tr_meta": pv_tr[["id", "project", "commit_id", "target", "cwe", "cve", "is_cpp_ext"]],
        "pv_va_meta": pv_va[["id", "project", "commit_id", "target", "cwe", "cve", "is_cpp_ext"]],
        "dev_tr_raw": dev_tr["func"].tolist(),
        "dev_va_raw": dev_va["func"].tolist(),
        "pv_tr_raw": pv_tr["func"].tolist(),
        "pv_va_raw": pv_va["func"].tolist(),
        "dev_tr": d_tr,
        "dev_va": d_va,
        "pv_tr": p_tr,
        "pv_va": p_va,
        "pv_tr_idx": pv_tr_idx,
        "pv_va_idx": pv_va_idx,
    }
    joblib.dump(cache, CACHE_PATH, compress=3)
    print(f"Saved cache to {CACHE_PATH} ({CACHE_PATH.stat().st_size / (1024*1024):.2f} MB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

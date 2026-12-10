"""Phase 3.1 Feasibility Benchmark: Local CPU Evaluation of GraphCodeBERT & UniXcoder.

Evaluates microsoft/graphcodebert-base and microsoft/unixcoder-base on CPU:
  - Weight download / disk footprint & parameter count
  - Load latency & peak RAM (RSS + system available memory monitoring)
  - Inference latency (batch=1 & batch=8) across 36 representative C/C++ functions
  - Embedding validity (NaN/Inf checks, determinism, cosine spread, 1:1 pair sensitivity)
  - Sequence length & 512-token truncation analysis on long C/C++ functions
  - 2-step micro-timing (no model trained) to measure exact CPU cost of frozen vs partial (top-2 layers) vs full fine-tuning.
"""
from __future__ import annotations

import gc
import json
import os
import sys
import time
from pathlib import Path

os.environ.setdefault("HF_HUB_DISABLE_XET", "1")
os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")

import numpy as np
import pandas as pd
import psutil
import torch
import transformers
from transformers import AutoModel, AutoTokenizer

REPO_ROOT = Path(r"c:\Users\laksh\OneDrive\ドキュメント\Desktop\forgeflow")
V22_DATA = REPO_ROOT / "ml" / "v2_2" / "data"
V23_CACHE = REPO_ROOT / "ml" / "v2_3" / "cache"
V23_REPORTS = REPO_ROOT / "ml" / "v2_3" / "reports"

MODELS = [
    "microsoft/graphcodebert-base",
    "microsoft/unixcoder-base",
]
MIN_SAFE_AVAIL_RAM_GB = 0.60


def rss_mb() -> float:
    return round(psutil.Process(os.getpid()).memory_info().rss / (1024 ** 2), 2)


def avail_ram_gb() -> float:
    return round(psutil.virtual_memory().available / (1024 ** 3), 2)


def build_representative_samples() -> list[dict]:
    """Assemble 36 representative C/C++ samples from validation splits & probes (never test sets)."""
    dev_va = pd.read_parquet(V22_DATA / "devign_val_canonical.parquet")
    pv_va = pd.read_parquet(V22_DATA / "primevul_clean_val.parquet")
    pairs_va = pd.read_parquet(V22_DATA / "primevul_pairs_val.parquet")

    samples: list[dict] = []

    # 16 Devign samples covering short (<250), medium (500-2000), and long (>3500 chars) functions
    dev_va = dev_va.assign(clen=dev_va["func"].astype(str).str.len())
    for tgt in (0, 1):
        sub = dev_va[dev_va["target"] == tgt]
        picks = pd.concat([
            sub[sub["clen"] < 400].head(2),
            sub[(sub["clen"] >= 500) & (sub["clen"] <= 2000)].head(4),
            sub[sub["clen"] > 3500].head(2),
        ])
        for row in picks.itertuples():
            samples.append({
                "source": "devign_val",
                "target": int(row.target),
                "is_cpp": False,
                "pair_id": None,
                "code": str(row.func),
            })

    # 8 verified 1:1 CVE pairs (16 samples) from PrimeVul validation (C + C++)
    cpp_pairs = pairs_va[pairs_va["is_cpp_ext"] == True].head(3)
    c_pairs = pairs_va[pairs_va["is_cpp_ext"] == False].head(5)
    for idx, row in enumerate(pd.concat([c_pairs, cpp_pairs]).itertuples()):
        samples.append({"source": "primevul_pair_val", "target": 1, "is_cpp": bool(row.is_cpp_ext), "pair_id": idx, "code": str(row.func_vuln)})
        samples.append({"source": "primevul_pair_val", "target": 0, "is_cpp": bool(row.is_cpp_ext), "pair_id": idx, "code": str(row.func_fixed)})

    # 4 targeted synthetic probes including >3500 char stress sample
    long_body = "\n".join([f"    buf[{i}] = (char)({i} & 0xff);" for i in range(180)])
    samples.extend([
        {"source": "probe", "target": 1, "is_cpp": False, "pair_id": 900, "code": "void copy_user(char *dst, const char *src) {\n    strcpy(dst, src);\n}"},
        {"source": "probe", "target": 0, "is_cpp": False, "pair_id": 900, "code": "int copy_user(char *dst, size_t cap, const char *src) {\n    if (!dst || !src || cap == 0) return -1;\n    snprintf(dst, cap, \"%s\", src);\n    return 0;\n}"},
        {"source": "probe", "target": 0, "is_cpp": True, "pair_id": None, "code": "#include <vector>\nint sum_vec(const std::vector<int>& v) {\n    int s = 0;\n    for (int x : v) s += x;\n    return s;\n}"},
        {"source": "probe_long", "target": 0, "is_cpp": False, "pair_id": None, "code": f"int fill_long(char *buf, size_t cap) {{\n    if (!buf || cap < 256) return -1;\n{long_body}\n    return 0;\n}}"},
    ])
    return samples


def dir_size_mb(path: Path) -> float:
    if not path.exists():
        return 0.0
    total = sum(f.stat().st_size for f in path.rglob("*") if f.is_file())
    return round(total / (1024 ** 2), 2)


def benchmark_model(model_id: str, samples: list[dict]) -> dict:
    safe_name = model_id.replace("/", "__")
    model_cache = V23_CACHE / safe_name
    model_cache.mkdir(parents=True, exist_ok=True)

    avail_before = avail_ram_gb()
    if avail_before < MIN_SAFE_AVAIL_RAM_GB:
        return {"model_id": model_id, "status": "ABORTED_LOW_RAM", "avail_ram_gb": avail_before}

    rss_before = rss_mb()
    peak_rss = rss_before

    # 1. Cold download + load
    t0 = time.perf_counter()
    tokenizer = AutoTokenizer.from_pretrained(model_id, cache_dir=str(model_cache))
    model = AutoModel.from_pretrained(model_id, cache_dir=str(model_cache))
    model.eval()
    cold_load_s = time.perf_counter() - t0
    rss_after_load = rss_mb()
    peak_rss = max(peak_rss, rss_after_load)

    param_count = int(sum(p.numel() for p in model.parameters()))
    param_mem_mb = round(sum(p.numel() * p.element_size() for p in model.parameters()) / (1024 ** 2), 2)
    disk_mb = dir_size_mb(model_cache)

    # Warm reload timing (from local cache_dir)
    del model
    gc.collect()
    t_w = time.perf_counter()
    model = AutoModel.from_pretrained(model_id, cache_dir=str(model_cache), local_files_only=True)
    model.eval()
    warm_load_s = time.perf_counter() - t_w
    peak_rss = max(peak_rss, rss_mb())

    codes = [s["code"] for s in samples]

    # 2. Tokenization & truncation analysis (untruncated length vs 512)
    raw_enc = tokenizer(codes, truncation=False, padding=False)
    tok_lens = [len(ids) for ids in raw_enc["input_ids"]]
    n_truncated_512 = sum(1 for ln in tok_lens if ln > 512)

    # 3. Single-sample latency (batch=1 over all 36 samples)
    single_times_ms = []
    embs_single = []
    with torch.no_grad():
        # 2 warmup forwards
        for w_code in codes[:2]:
            inp = tokenizer(w_code, return_tensors="pt", truncation=True, max_length=512)
            _ = model(**inp)

        for code in codes:
            ts = time.perf_counter()
            inp = tokenizer(code, return_tensors="pt", truncation=True, max_length=512)
            out = model(**inp)
            # Mean pool with attention mask
            mask = inp["attention_mask"].unsqueeze(-1).float()
            emb = (out.last_hidden_state * mask).sum(dim=1) / mask.sum(dim=1).clamp(min=1e-9)
            emb = torch.nn.functional.normalize(emb, p=2, dim=1)
            single_times_ms.append((time.perf_counter() - ts) * 1000.0)
            embs_single.append(emb.squeeze(0).cpu().numpy())
            peak_rss = max(peak_rss, rss_mb())

    emb_mat = np.vstack(embs_single)

    # 4. Batch=8 throughput test
    batch_times_ms = []
    with torch.no_grad():
        for start in range(0, len(codes), 8):
            chunk = codes[start:start + 8]
            tb = time.perf_counter()
            inp = tokenizer(chunk, return_tensors="pt", padding=True, truncation=True, max_length=512)
            out = model(**inp)
            mask = inp["attention_mask"].unsqueeze(-1).float()
            _ = (out.last_hidden_state * mask).sum(dim=1) / mask.sum(dim=1).clamp(min=1e-9)
            batch_times_ms.append((time.perf_counter() - tb) * 1000.0)
            peak_rss = max(peak_rss, rss_mb())

    # 5. Consistency & validity checks
    with torch.no_grad():
        inp0 = tokenizer(codes[0], return_tensors="pt", truncation=True, max_length=512)
        e1 = model(**inp0).last_hidden_state.mean(dim=1).numpy()
        e2 = model(**inp0).last_hidden_state.mean(dim=1).numpy()
        repeat_max_diff = float(np.max(np.abs(e1 - e2)))

    has_nan_inf = bool(np.isnan(emb_mat).any() or np.isinf(emb_mat).any())
    # Pairwise similarity across distinct functions vs matched vuln/fixed pairs
    sim_mat = emb_mat @ emb_mat.T
    off_diag = sim_mat[~np.eye(len(samples), dtype=bool)]

    pair_cosines = []
    by_pair: dict[int, dict[int, np.ndarray]] = {}
    for s, vec in zip(samples, emb_mat):
        if s["pair_id"] is not None:
            by_pair.setdefault(s["pair_id"], {})[s["target"]] = vec
    for pid, d in by_pair.items():
        if 0 in d and 1 in d:
            pair_cosines.append(float(np.dot(d[0], d[1])))

    # Long function check: head-512 vs tail-512 cosine divergence
    long_indices = [i for i, ln in enumerate(tok_lens) if ln > 512]
    long_head_vs_tail_cos = []
    with torch.no_grad():
        for idx in long_indices[:4]:
            full_ids = raw_enc["input_ids"][idx]
            tail_ids = [full_ids[0]] + full_ids[-510:] + [full_ids[-1]]
            head_ids = full_ids[:512]
            t_h = torch.tensor([head_ids], dtype=torch.long)
            t_t = torch.tensor([tail_ids], dtype=torch.long)
            eh = torch.nn.functional.normalize(model(input_ids=t_h, attention_mask=torch.ones_like(t_h)).last_hidden_state.mean(dim=1), p=2, dim=1).numpy()[0]
            et = torch.nn.functional.normalize(model(input_ids=t_t, attention_mask=torch.ones_like(t_t)).last_hidden_state.mean(dim=1), p=2, dim=1).numpy()[0]
            long_head_vs_tail_cos.append(float(np.dot(eh, et)))

    # 6. CPU Fine-Tuning Cost Micro-Benchmark (ONLY 2 tiny batch=4, seq=256 steps — NO training!)
    micro_ft = {"avail_ram_before_gb": avail_ram_gb()}
    if avail_ram_gb() >= 1.2:
        try:
            inp_ft = tokenizer(codes[:4], return_tensors="pt", padding="max_length", truncation=True, max_length=256)
            head = torch.nn.Linear(emb_mat.shape[1], 2)

            # Partial: unfreeze top 2 transformer layers + pooler + head
            for p in model.parameters():
                p.requires_grad = False
            enc_layers = getattr(getattr(model, "encoder", model), "layer", None)
            if enc_layers is not None and len(enc_layers) >= 2:
                for p in enc_layers[-2:].parameters():
                    p.requires_grad = True
            model.train()
            t_p = time.perf_counter()
            out_p = model(**inp_ft).last_hidden_state[:, 0, :]
            loss_p = torch.nn.functional.cross_entropy(head(out_p), torch.tensor([0, 1, 0, 1]))
            loss_p.backward()
            partial_step_ms = (time.perf_counter() - t_p) * 1000.0
            peak_rss = max(peak_rss, rss_mb())
            model.zero_grad(set_to_none=True)
            head.zero_grad(set_to_none=True)

            # Full: unfreeze all 12 layers
            for p in model.parameters():
                p.requires_grad = True
            t_f = time.perf_counter()
            out_f = model(**inp_ft).last_hidden_state[:, 0, :]
            loss_f = torch.nn.functional.cross_entropy(head(out_f), torch.tensor([0, 1, 0, 1]))
            loss_f.backward()
            full_step_ms = (time.perf_counter() - t_f) * 1000.0
            peak_rss = max(peak_rss, rss_mb())
            model.zero_grad(set_to_none=True)

            # Extrapolate 1 epoch over 21,359 clean Devign rows (5,340 steps of batch=4)
            steps_21k = 21359 / 4.0
            micro_ft.update({
                "batch_size": 4,
                "seq_len": 256,
                "partial_top2_step_ms": round(partial_step_ms, 1),
                "full_12layer_step_ms": round(full_step_ms, 1),
                "est_1epoch_21k_partial_hours": round((partial_step_ms / 1000.0) * steps_21k / 3600.0, 2),
                "est_1epoch_21k_full_hours": round((full_step_ms / 1000.0) * steps_21k / 3600.0, 2),
            })
        except Exception as exc:
            micro_ft["error"] = f"{type(exc).__name__}: {exc}"
    else:
        micro_ft["skipped"] = f"Available RAM ({avail_ram_gb()} GB) below 1.2 GB safety floor"

    del model, tokenizer
    gc.collect()

    return {
        "model_id": model_id,
        "status": "LOADED_AND_VERIFIED",
        "parameters": param_count,
        "param_fp32_mb": param_mem_mb,
        "cache_disk_mb": disk_mb,
        "cold_download_plus_load_s": round(cold_load_s, 2),
        "warm_cached_load_s": round(warm_load_s, 2),
        "ram": {
            "rss_before_mb": rss_before,
            "rss_after_load_mb": rss_after_load,
            "peak_rss_mb": peak_rss,
            "rss_delta_mb": round(peak_rss - rss_before, 2),
            "avail_ram_after_gc_gb": avail_ram_gb(),
        },
        "tokenization_512": {
            "sample_count": len(samples),
            "min_tokens": int(min(tok_lens)),
            "median_tokens": float(np.median(tok_lens)),
            "max_tokens": int(max(tok_lens)),
            "truncated_count": int(n_truncated_512),
            "truncated_pct": round(n_truncated_512 / len(samples), 4),
            "long_head_vs_tail_mean_cos": round(float(np.mean(long_head_vs_tail_cos)), 4) if long_head_vs_tail_cos else None,
        },
        "inference_latency": {
            "batch1_mean_ms": round(float(np.mean(single_times_ms)), 2),
            "batch1_median_ms": round(float(np.median(single_times_ms)), 2),
            "batch1_p95_ms": round(float(np.percentile(single_times_ms, 95)), 2),
            "batch8_mean_ms_per_func": round(float(sum(batch_times_ms) / len(codes)), 2),
            "est_encode_30k_frozen_minutes": round((sum(batch_times_ms) / len(codes) / 1000.0) * 30000 / 60.0, 1),
        },
        "embedding_checks": {
            "dim": int(emb_mat.shape[1]),
            "has_nan_or_inf": has_nan_inf,
            "repeat_forward_max_abs_diff": repeat_max_diff,
            "unrelated_mean_cosine": round(float(np.mean(off_diag)), 4),
            "matched_pair_vuln_vs_fix_mean_cosine": round(float(np.mean(pair_cosines)), 4) if pair_cosines else None,
            "matched_pair_min_cosine": round(float(np.min(pair_cosines)), 4) if pair_cosines else None,
        },
        "micro_finetune_timing": micro_ft,
    }


def main() -> int:
    V23_REPORTS.mkdir(parents=True, exist_ok=True)
    V23_CACHE.mkdir(parents=True, exist_ok=True)

    torch.set_num_threads(min(8, os.cpu_count() or 4))
    env_info = {
        "torch": torch.__version__,
        "cuda_available": torch.cuda.is_available(),
        "torch_num_threads": torch.get_num_threads(),
        "transformers": transformers.__version__,
        "psutil": psutil.__version__,
        "initial_avail_ram_gb": avail_ram_gb(),
        "total_ram_gb": round(psutil.virtual_memory().total / (1024 ** 3), 2),
    }
    print("Environment:", json.dumps(env_info), flush=True)

    samples = build_representative_samples()
    results = []
    for mid in MODELS:
        print(f"\n>>> Benchmarking {mid} (avail RAM={avail_ram_gb()} GB)...", flush=True)
        try:
            res = benchmark_model(mid, samples)
        except Exception as exc:
            res = {"model_id": mid, "status": "FAILED", "error": f"{type(exc).__name__}: {exc}", "avail_ram_gb": avail_ram_gb()}
            gc.collect()
        results.append(res)
        print(json.dumps(res, indent=2), flush=True)

    report = {
        "environment": env_info,
        "sample_count": len(samples),
        "models": results,
    }
    out_path = V23_REPORTS / "phase3_1_transformer_feasibility.json"
    out_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(f"\nSaved feasibility report to {out_path}", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

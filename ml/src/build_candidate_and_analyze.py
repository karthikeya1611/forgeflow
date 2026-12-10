"""Steps 5-8: Finalize calibrated v2.0.0 candidate, Error Analysis, Explainability, Speed/RAM, and Test Evaluation."""

from __future__ import annotations

import json
import os
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from scipy.sparse import csr_matrix, hstack
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    accuracy_score,
    average_precision_score,
    brier_score_loss,
    confusion_matrix,
    f1_score,
    log_loss,
    precision_score,
    recall_score,
    roc_auc_score,
)
from sklearn.model_selection import StratifiedGroupKFold

SRC_DIR = Path(__file__).resolve().parent
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

from features_v2 import STRUCTURAL_FEATURE_NAMES, c_syntax_skeleton, split_c_subtokens
from model_v2 import ForgeFlowRiskEnsembleV2

ML_ROOT = SRC_DIR.parent
PROCESSED_DIR = ML_ROOT / "data" / "processed"
GROUP_DIR = PROCESSED_DIR / "group_isolated"
ARTIFACTS_DIR = ML_ROOT / "artifacts"
CANDIDATE_DIR = ARTIFACTS_DIR / "candidates" / "v2.0.0"
REPORTS_DIR = ML_ROOT / "reports"


def calc_ece(y_true: np.ndarray, y_prob: np.ndarray, n_bins: int = 10) -> float:
    bins = np.linspace(0.0, 1.0, n_bins + 1)
    ece = 0.0
    n = len(y_true)
    for i in range(n_bins):
        lo, hi = bins[i], bins[i + 1]
        mask = (y_prob >= lo) & (y_prob <= hi if i == n_bins - 1 else y_prob < hi)
        if mask.any():
            ece += (mask.sum() / n) * abs(float(y_true[mask].mean()) - float(y_prob[mask].mean()))
    return round(float(ece), 4)


def full_eval(y_true: np.ndarray, y_prob: np.ndarray, thr: float) -> dict:
    p = np.clip(y_prob, 1e-6, 1.0 - 1e-6)
    y_pred = (p >= thr).astype(int)
    cm = confusion_matrix(y_true, y_pred, labels=[0, 1])
    return {
        "n": int(len(y_true)),
        "threshold": round(float(thr), 3),
        "accuracy": round(float(accuracy_score(y_true, y_pred)), 4),
        "insecure_precision": round(float(precision_score(y_true, y_pred, pos_label=1, zero_division=0)), 4),
        "insecure_recall": round(float(recall_score(y_true, y_pred, pos_label=1, zero_division=0)), 4),
        "insecure_f1": round(float(f1_score(y_true, y_pred, pos_label=1, zero_division=0)), 4),
        "macro_f1": round(float(f1_score(y_true, y_pred, average="macro", zero_division=0)), 4),
        "weighted_f1": round(float(f1_score(y_true, y_pred, average="weighted", zero_division=0)), 4),
        "roc_auc": round(float(roc_auc_score(y_true, p)), 4),
        "pr_auc": round(float(average_precision_score(y_true, p)), 4),
        "brier": round(float(brier_score_loss(y_true, p)), 4),
        "log_loss": round(float(log_loss(y_true, p)), 4),
        "ece": calc_ece(y_true, p),
        "confusion_matrix": {
            "tn": int(cm[0, 0]),
            "fp": int(cm[0, 1]),
            "fn": int(cm[1, 0]),
            "tp": int(cm[1, 1]),
            "matrix": cm.tolist(),
        },
    }


def eval_with_projects(df: pd.DataFrame, y_prob: np.ndarray, thr: float) -> dict:
    res = full_eval(df["target"].to_numpy(dtype=int), y_prob, thr)
    by_proj = {}
    for proj in sorted(df["project"].unique()):
        m = (df["project"] == proj).to_numpy()
        by_proj[str(proj)] = full_eval(df.loc[m, "target"].to_numpy(dtype=int), y_prob[m], thr)
    res["by_project"] = by_proj
    return res


def make_balanced_cluster_weights(y: np.ndarray, commit_ids: np.ndarray, alpha: float) -> np.ndarray:
    counts = pd.Series(commit_ids).map(pd.Series(commit_ids).value_counts()).to_numpy()
    raw_w = 1.0 / np.power(counts, alpha) if alpha > 0 else np.ones(len(y), dtype=np.float64)
    w = np.empty_like(raw_w, dtype=np.float64)
    for cls in (0, 1):
        mask = y == cls
        w[mask] = raw_w[mask] * (len(y) / 2.0) / raw_w[mask].sum()
    return w


def main() -> int:
    REPORTS_DIR.mkdir(parents=True, exist_ok=True)
    CANDIDATE_DIR.mkdir(parents=True, exist_ok=True)

    tr = pd.read_parquet(GROUP_DIR / "train.parquet")
    va = pd.read_parquet(GROUP_DIR / "validation.parquet")
    te = pd.read_parquet(GROUP_DIR / "test.parquet")

    x_tr = tr["func"].astype(str).tolist()
    y_tr = tr["target"].to_numpy(dtype=int)
    g_tr = tr["commit_id"].astype(str).to_numpy()
    x_va = va["func"].astype(str).tolist()
    y_va = va["target"].to_numpy(dtype=int)

    sw05 = make_balanced_cluster_weights(y_tr, g_tr, alpha=0.5)
    sw075 = make_balanced_cluster_weights(y_tr, g_tr, alpha=0.75)

    print("Building ForgeFlowRiskEnsembleV2 and computing 5-fold SGKF OOF meta-calibration...", flush=True)
    cand = ForgeFlowRiskEnsembleV2(threshold=0.49, meta_calibrated=True)

    # Fit vectorizers & scalers on group_isolated/train ONLY
    t_fit0 = time.perf_counter()
    tr_skel = [c_syntax_skeleton(c) for c in x_tr]
    tr_sub = [split_c_subtokens(c) for c in x_tr]
    Xtr_skel = cand.v_skel.fit_transform(tr_skel)
    Xtr_sub = cand.v_sub.fit_transform(tr_sub)
    Xtr_s62_raw = cand.s62.fit_transform(x_tr)

    Xtr_s62_max = cand.sc_max.fit_transform(Xtr_s62_raw)
    Xtr_s62_mm = csr_matrix(np.clip(cand.sc_mm.fit_transform(Xtr_s62_raw), 0.0, 1.0) * 0.5)
    Xtr_s62_std = cand.sc_std.fit_transform(Xtr_s62_raw)

    Xtr_combo = hstack([Xtr_skel, Xtr_sub, csr_matrix(Xtr_s62_max * 0.35)]).tocsr()
    Xtr_combo_nb = hstack([Xtr_skel, Xtr_sub, Xtr_s62_mm]).tocsr()

    # 5-fold SGKF OOF predictions for leak-free meta-learner & threshold selection
    sgkf = StratifiedGroupKFold(n_splits=5)
    oof_stack = np.zeros((len(y_tr), 4), dtype=np.float32)

    from sklearn.base import clone
    for ti, vi in sgkf.split(Xtr_s62_raw, y_tr, g_tr):
        m1 = clone(cand.clf_lr_combo).fit(Xtr_combo[ti], y_tr[ti], sample_weight=sw075[ti])
        m2 = clone(cand.clf_cnb).fit(Xtr_combo_nb[ti], y_tr[ti], sample_weight=sw075[ti])
        m3 = clone(cand.clf_lr_s62).fit(Xtr_s62_std[ti], y_tr[ti], sample_weight=sw05[ti])
        m4 = clone(cand.clf_hgb).fit(Xtr_s62_raw[ti], y_tr[ti], sample_weight=sw05[ti])
        oof_stack[vi, 0] = m1.predict_proba(Xtr_combo[vi])[:, 1]
        oof_stack[vi, 1] = m2.predict_proba(Xtr_combo_nb[vi])[:, 1]
        oof_stack[vi, 2] = m3.predict_proba(Xtr_s62_std[vi])[:, 1]
        oof_stack[vi, 3] = m4.predict_proba(Xtr_s62_raw[vi])[:, 1]

    # Fit 4 full base learners on group_isolated/train
    cand.clf_lr_combo.fit(Xtr_combo, y_tr, sample_weight=sw075)
    cand.clf_cnb.fit(Xtr_combo_nb, y_tr, sample_weight=sw075)
    cand.clf_lr_s62.fit(Xtr_s62_std, y_tr, sample_weight=sw05)
    cand.clf_hgb.fit(Xtr_s62_raw, y_tr, sample_weight=sw05)

    # Fit meta-learner on OOF probabilities + measure nested OOF calibration
    meta_oof = np.zeros(len(y_tr), dtype=np.float32)
    for ti, vi in sgkf.split(oof_stack, y_tr, g_tr):
        mlr = LogisticRegression(C=0.2, random_state=42).fit(oof_stack[ti], y_tr[ti])
        meta_oof[vi] = mlr.predict_proba(oof_stack[vi])[:, 1]
    cand.meta_lr = LogisticRegression(C=0.2, random_state=42).fit(oof_stack, y_tr)
    fit_total_sec = time.perf_counter() - t_fit0

    # Select classification threshold on CV5 OOF maximizing balanced (0.6*MacroF1 + 0.4*InsecureF1)
    best_thr = 0.50
    best_obj = -1.0
    for thr in np.linspace(0.42, 0.54, 25):
        pred = (meta_oof >= thr).astype(int)
        obj = 0.6 * f1_score(y_tr, pred, average="macro") + 0.4 * f1_score(y_tr, pred, pos_label=1)
        if obj > best_obj:
            best_obj = obj
            best_thr = float(round(thr, 3))
    cand.threshold = best_thr

    # Evaluate on Validation BEFORE saving candidate and BEFORE touching test
    va_probs = cand.predict_proba(x_va)[:, 1]
    cv5_metrics = full_eval(y_tr, meta_oof, best_thr)
    val_metrics = eval_with_projects(va, va_probs, best_thr)
    print(f"[Candidate v2.0.0-rc1] thr={best_thr} | fit={fit_total_sec:.2f}s", flush=True)
    print(f"  CV5 OOF: {cv5_metrics}", flush=True)
    print(f"  Validation: {val_metrics}", flush=True)

    # Save candidate artifact separately
    cand_joblib = CANDIDATE_DIR / "code_risk_pipeline.joblib"
    joblib.dump(cand, cand_joblib, compress=3)
    cand_size_mb = round(cand_joblib.stat().st_size / (1024 * 1024), 3)

    # === STEP 5: ERROR ANALYSIS ON VALIDATION ===
    va_preds = (va_probs >= best_thr).astype(int)
    va_df = va.copy()
    va_df["prob"] = va_probs
    va_df["pred"] = va_preds
    va_df["char_len"] = va_df["func"].astype(str).str.len()
    va_df["outcome"] = np.where(
        (va_df["target"] == 1) & (va_df["pred"] == 1), "TP",
        np.where((va_df["target"] == 0) & (va_df["pred"] == 0), "TN",
        np.where((va_df["target"] == 0) & (va_df["pred"] == 1), "FP", "FN"))
    )

    _, va_comp = cand.predict_component_probs(x_va)
    s62_df = pd.DataFrame(va_comp["X_s62_raw"], columns=STRUCTURAL_FEATURE_NAMES)
    key_feats = [
        "avg_line_len", "log_ptr_deref_ops", "log_array_idx_ops", "log_alloc_calls",
        "log_free_calls", "log_unsafe_str_buf_calls", "log_null_guards", "max_brace_depth",
        "log_signed_types", "early_guard_per_call",
    ]
    outcome_means = {}
    for oc in ("TP", "TN", "FP", "FN"):
        m = (va_df["outcome"] == oc).to_numpy()
        outcome_means[oc] = {
            "count": int(m.sum()),
            "avg_char_len": round(float(va_df.loc[m, "char_len"].mean()), 1) if m.any() else 0.0,
            "avg_prob": round(float(va_df.loc[m, "prob"].mean()), 4) if m.any() else 0.0,
            "means": {k: round(float(s62_df.loc[m, k].mean()), 4) for k in key_feats} if m.any() else {},
        }

    # Length bucket analysis on Validation
    va_df["len_bucket"] = pd.cut(
        va_df["char_len"], bins=[0, 300, 1000, 3000, 10**7],
        labels=["<300_short", "300-1k_med", "1k-3k_long", ">3k_very_long"]
    )
    len_breakdown = {}
    for bkt, sub in va_df.groupby("len_bucket", observed=False):
        if len(sub) > 0:
            len_breakdown[str(bkt)] = full_eval(sub["target"].to_numpy(dtype=int), sub["prob"].to_numpy(), best_thr)

    # Large-commit vs small/normal-commit performance on Validation
    va_c_counts = va_df["commit_id"].map(va_df["commit_id"].value_counts())
    va_df["commit_size_tier"] = np.where(va_c_counts >= 50, "large_commit_>=50_funcs", "normal_commit_<50_funcs")
    commit_tier_breakdown = {}
    for tier, sub in va_df.groupby("commit_size_tier"):
        commit_tier_breakdown[str(tier)] = {
            "rows": int(len(sub)),
            "unique_commits": int(sub["commit_id"].nunique()),
            "accuracy": round(float((sub["pred"] == sub["target"]).mean()), 4),
            "roc_auc": round(float(roc_auc_score(sub["target"], sub["prob"])), 4) if sub["target"].nunique() > 1 else None,
            "insecure_rate": round(float(sub["target"].mean()), 4),
            "avg_pred_prob": round(float(sub["prob"].mean()), 4),
        }

    # Uncertain band [0.43, 0.57]
    unc_mask = (va_df["prob"] >= 0.43) & (va_df["prob"] <= 0.57)
    unc_acc = round(float((va_df.loc[unc_mask, "pred"] == va_df.loc[unc_mask, "target"]).mean()), 4)
    conf_mask = ~unc_mask
    conf_acc = round(float((va_df.loc[conf_mask, "pred"] == va_df.loc[conf_mask, "target"]).mean()), 4)

    err_report = {
        "step": "Step 5 - Validation Error Analysis (Candidate v2.0.0-rc1)",
        "overall_validation": val_metrics,
        "outcome_structural_profiles": outcome_means,
        "by_code_length_bucket": len_breakdown,
        "by_commit_size_tier": commit_tier_breakdown,
        "confidence_zone_accuracy": {
            "uncertain_band_0.43_0.57_count": int(unc_mask.sum()),
            "uncertain_band_accuracy": unc_acc,
            "decisive_band_count": int(conf_mask.sum()),
            "decisive_band_accuracy": conf_acc,
        },
        "high_confidence_fp_examples": va_df[va_df["outcome"] == "FP"].sort_values("prob", ascending=False)[["id", "project", "commit_id", "char_len", "prob"]].head(5).to_dict("records"),
        "high_confidence_fn_examples": va_df[va_df["outcome"] == "FN"].sort_values("prob", ascending=True)[["id", "project", "commit_id", "char_len", "prob"]].head(5).to_dict("records"),
    }
    (REPORTS_DIR / "stage3_step5_error_analysis.json").write_text(json.dumps(err_report, indent=2), encoding="utf-8")

    # === STEP 6: EXPLAINABILITY SAMPLES ===
    examples_path = ML_ROOT / "examples" / "sample_c_functions.json"
    explain_samples = []
    if examples_path.is_file():
        raw_ex = json.loads(examples_path.read_text(encoding="utf-8"))
        items = raw_ex if isinstance(raw_ex, list) else raw_ex.get("samples", raw_ex.get("functions", []))
        for item in items[:3]:
            code = item.get("code") or item.get("func") or ""
            if code.strip():
                explain_samples.append({
                    "sample_name": item.get("name", item.get("title", "sample")),
                    "explanation": cand.explain_single(code, model_version="2.0.0-rc1"),
                })
    # Plus 2 real validation functions (1 high-prob TP, 1 high-prob TN)
    tp_row = va_df[va_df["outcome"] == "TP"].sort_values("prob", ascending=False).iloc[0]
    tn_row = va_df[va_df["outcome"] == "TN"].sort_values("prob", ascending=True).iloc[0]
    explain_samples.append({"sample_name": f"val_tp_id_{tp_row['id']}_{tp_row['project']}", "explanation": cand.explain_single(tp_row["func"], model_version="2.0.0-rc1")})
    explain_samples.append({"sample_name": f"val_tn_id_{tn_row['id']}_{tn_row['project']}", "explanation": cand.explain_single(tn_row["func"], model_version="2.0.0-rc1")})
    (REPORTS_DIR / "stage3_step6_explainability_samples.json").write_text(json.dumps(explain_samples, indent=2), encoding="utf-8")

    # === STEP 7: SPEED & ARTIFACT SIZE BENCHMARK (v1.2.0 vs v2.0.0-rc1) ===
    v120_path = ARTIFACTS_DIR / "code_risk_pipeline.joblib"
    v120_size_mb = round(v120_path.stat().st_size / (1024 * 1024), 3)

    t0 = time.perf_counter()
    v120_pipe = joblib.load(v120_path)
    v120_load_ms = round((time.perf_counter() - t0) * 1000.0, 2)

    t0 = time.perf_counter()
    cand_loaded = joblib.load(cand_joblib)
    cand_load_ms = round((time.perf_counter() - t0) * 1000.0, 2)

    bench_snippets = x_va[:50]
    v120_lat = []
    cand_lat = []
    for code in bench_snippets:
        ts = time.perf_counter(); _ = v120_pipe.predict_proba([code]); v120_lat.append((time.perf_counter() - ts) * 1000.0)
        ts = time.perf_counter(); _ = cand_loaded.predict_proba([code]); cand_lat.append((time.perf_counter() - ts) * 1000.0)

    t0 = time.perf_counter(); _ = v120_pipe.predict_proba(x_va); v120_batch_ms = round((time.perf_counter() - t0) * 1000.0, 2)
    t0 = time.perf_counter(); _ = cand_loaded.predict_proba(x_va); cand_batch_ms = round((time.perf_counter() - t0) * 1000.0, 2)

    perf_report = {
        "step": "Step 7 - Speed & Artifact Optimization Comparison",
        "v1.2.0_active": {
            "artifact_size_mb": v120_size_mb,
            "load_time_ms": v120_load_ms,
            "single_item_median_ms": round(float(np.median(v120_lat)), 2),
            "single_item_p95_ms": round(float(np.percentile(v120_lat, 95)), 2),
            "batch_2717_ms": v120_batch_ms,
        },
        "v2.0.0_candidate": {
            "artifact_size_mb": cand_size_mb,
            "load_time_ms": cand_load_ms,
            "single_item_median_ms": round(float(np.median(cand_lat)), 2),
            "single_item_p95_ms": round(float(np.percentile(cand_lat, 95)), 2),
            "batch_2717_ms": cand_batch_ms,
        },
    }
    (REPORTS_DIR / "stage3_step7_performance.json").write_text(json.dumps(perf_report, indent=2), encoding="utf-8")

    # === STEP 8: FINAL ONE-SHOT EVALUATION ON UNTOUCHED group_isolated/test.parquet ===
    x_te = te["func"].astype(str).tolist()
    te_probs = cand_loaded.predict_proba(x_te)[:, 1]
    cand_test_metrics = eval_with_projects(te, te_probs, best_thr)

    # Load Step 1 baseline metrics for direct same-test-set comparison
    step1_data = json.loads((REPORTS_DIR / "stage3_step1_baseline.json").read_text(encoding="utf-8"))

    cand_metadata = {
        "model_name": "Calibrated Multi-View C Security Ensemble (AST-Skeleton + Semantic-Subtokens + 62 Structural + HistGB)",
        "model_version": "2.0.0-rc1",
        "status": "candidate_pending_approval",
        "dataset_name": "CodeXGLUE Defect Detection (Devign) - Commit-Group-Isolated",
        "dataset_id": "google/code_x_glue_cc_defect_detection",
        "supported_language": "C",
        "splits": {
            "train_samples": int(len(tr)),
            "validation_samples": int(len(va)),
            "test_samples": int(len(te)),
        },
        "decision_threshold": best_thr,
        "meta_coefficients": [round(float(c), 4) for c in cand.meta_lr.coef_[0]],
        "cv5_sgkf_metrics": cv5_metrics,
        "validation_metrics": val_metrics,
        "test_metrics": cand_test_metrics,
        "trained_at": datetime.now(timezone.utc).isoformat(),
    }
    (CANDIDATE_DIR / "model_metadata.json").write_text(json.dumps(cand_metadata, indent=2), encoding="utf-8")

    step8_report = {
        "step": "Step 8 - Final Untouched Group-Isolated Test Evaluation",
        "same_test_set_comparison_group_isolated_test_2717": {
            "dummy_most_frequent": step1_data["dummy_most_frequent"]["test"],
            "clean_v120_arch_baseline": step1_data["clean_v120_arch_baseline_on_group_isolated"]["test"],
            "v120_strictly_unseen_subset_n188_reference": step1_data["v120_on_strictly_unseen_group_test_subset"],
            "candidate_v200_rc1": cand_test_metrics,
        },
        "candidate_artifact_path": str(cand_joblib),
        "active_v120_preserved": True,
    }
    (REPORTS_DIR / "stage3_step8_final_test_comparison.json").write_text(json.dumps(step8_report, indent=2), encoding="utf-8")
    print("\n=== STEP 7 PERFORMANCE ===", flush=True)
    print(json.dumps(perf_report, indent=2), flush=True)
    print("\n=== STEP 8 FINAL UNTOUCHED GROUP-ISOLATED TEST COMPARISON ===", flush=True)
    print(json.dumps(cand_test_metrics, indent=2), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

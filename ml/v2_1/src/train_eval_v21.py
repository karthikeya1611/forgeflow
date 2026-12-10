"""Phases 6-10: Train & Calibrate v2.1.0-rc1, Independent Holdout Benchmark, Error Analysis & Speed Check."""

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
from sklearn.base import clone
from sklearn.feature_extraction.text import TfidfVectorizer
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
from sklearn.neighbors import NearestNeighbors

REPO_ROOT = Path(r"c:\Users\laksh\OneDrive\ドキュメント\Desktop\forgeflow")
sys.path.insert(0, str(REPO_ROOT / "ml" / "src"))
sys.path.insert(0, str(REPO_ROOT / "ml" / "v2_1" / "src"))

from ast_cfg_dfg import AST_CFG_DFG_FEATURE_NAMES, analyze_function_ast_cfg_dfg  # noqa: E402
from model_v2_1 import ForgeFlowRiskEnsembleV21  # noqa: E402

GROUP_DIR = REPO_ROOT / "ml" / "data" / "processed" / "group_isolated"
V21_DATA = REPO_ROOT / "ml" / "v2_1" / "data"
V21_REPORTS = REPO_ROOT / "ml" / "v2_1" / "reports"
CAND21_DIR = REPO_ROOT / "ml" / "artifacts" / "candidates" / "v2.1.0"
CAND20_PATH = REPO_ROOT / "ml" / "artifacts" / "candidates" / "v2.0.0" / "code_risk_pipeline.joblib"
V120_PATH = REPO_ROOT / "ml" / "artifacts" / "code_risk_pipeline.joblib"
CACHE_PATH = V21_DATA / "parsed_train_val_cache.joblib"


def calc_ece(y_true: np.ndarray, y_prob: np.ndarray, n_bins: int = 10) -> tuple[float, list[dict]]:
    bins = np.linspace(0.0, 1.0, n_bins + 1)
    ece = 0.0
    n = len(y_true)
    rel = []
    for i in range(n_bins):
        lo, hi = bins[i], bins[i + 1]
        m = (y_prob >= lo) & (y_prob <= hi if i == n_bins - 1 else y_prob < hi)
        if m.any():
            acc_b = float(y_true[m].mean())
            conf_b = float(y_prob[m].mean())
            ece += (m.sum() / n) * abs(acc_b - conf_b)
            rel.append({"bin": f"{lo:.1f}-{hi:.1f}", "count": int(m.sum()), "empirical_pos_rate": round(acc_b, 4), "mean_pred_prob": round(conf_b, 4)})
    return round(float(ece), 4), rel


def full_eval(y_true: np.ndarray, y_prob: np.ndarray, thr: float) -> dict:
    if len(y_true) == 0:
        return {"n": 0}
    p = np.clip(y_prob, 1e-6, 1.0 - 1e-6)
    yp = (p >= thr).astype(int)
    cm = confusion_matrix(y_true, yp, labels=[0, 1])
    ece, _ = calc_ece(y_true, p)
    return {
        "n": int(len(y_true)),
        "thr": round(float(thr), 3),
        "accuracy": round(float(accuracy_score(y_true, yp)), 4),
        "precision": round(float(precision_score(y_true, yp, pos_label=1, zero_division=0)), 4),
        "recall": round(float(recall_score(y_true, yp, pos_label=1, zero_division=0)), 4),
        "insecure_f1": round(float(f1_score(y_true, yp, pos_label=1, zero_division=0)), 4),
        "macro_f1": round(float(f1_score(y_true, yp, average="macro", zero_division=0)), 4),
        "roc_auc": round(float(roc_auc_score(y_true, p)), 4) if len(np.unique(y_true)) > 1 else None,
        "pr_auc": round(float(average_precision_score(y_true, p)), 4) if len(np.unique(y_true)) > 1 else None,
        "brier": round(float(brier_score_loss(y_true, p)), 4),
        "log_loss": round(float(log_loss(y_true, p)), 4),
        "ece": ece,
        "cm": {"tn": int(cm[0, 0]), "fp": int(cm[0, 1]), "fn": int(cm[1, 0]), "tp": int(cm[1, 1])},
    }


def make_weights(y: np.ndarray, cids: np.ndarray, q_mult: np.ndarray, source_mult: np.ndarray | None = None) -> np.ndarray:
    counts = pd.Series(cids).map(pd.Series(cids).value_counts()).to_numpy()
    raw_w = (1.0 / counts) * q_mult
    if source_mult is not None:
        raw_w = raw_w * source_mult
    w = np.empty_like(raw_w, dtype=np.float64)
    for cls in (0, 1):
        m = y == cls
        w[m] = raw_w[m] * (len(y) / 2.0) / raw_w[m].sum()
    return w


def fit_v21_from_arrays(at_tr, sk_tr, sb_tr, s62_tr, ast_tr, y_tr, g_tr, sw, at_dv, sk_dv, sb_dv, s62_dv, ast_dv, at_pv, sk_pv, sb_pv, s62_pv, ast_pv):
    model = ForgeFlowRiskEnsembleV21()

    X_at_tr = model.v_atok.fit_transform(at_tr)
    X_sk_tr = model.v_skel.fit_transform(sk_tr)
    X_sb_tr = model.v_sub.fit_transform(sb_tr)
    comb_tr = np.hstack([s62_tr, ast_tr])

    X_s62_std_tr = model.sc_s62_std.fit_transform(s62_tr)
    model.sc_ast_std.fit(ast_tr)
    X_comb_max_tr = model.sc_comb_max.fit_transform(comb_tr)
    X_comb_mm_tr = np.clip(model.sc_comb_mm.fit_transform(comb_tr), 0, 1) * 0.5

    X_hyb_lr_tr = hstack([X_at_tr, X_sk_tr, X_sb_tr, csr_matrix(X_comb_max_tr * 0.35)]).tocsr()
    X_hyb_nb_tr = hstack([X_at_tr, X_sk_tr, X_sb_tr, csr_matrix(X_comb_mm_tr)]).tocsr()

    sgkf = StratifiedGroupKFold(n_splits=5)
    oof = np.zeros((len(y_tr), 5), dtype=np.float32)
    for ti, vi in sgkf.split(s62_tr, y_tr, g_tr):
        oof[vi, 0] = clone(model.clf_hyb_lr).fit(X_hyb_lr_tr[ti], y_tr[ti], sample_weight=sw[ti]).predict_proba(X_hyb_lr_tr[vi])[:, 1]
        oof[vi, 1] = clone(model.clf_hyb_cnb).fit(X_hyb_nb_tr[ti], y_tr[ti], sample_weight=sw[ti]).predict_proba(X_hyb_nb_tr[vi])[:, 1]
        oof[vi, 2] = clone(model.clf_s62_lr).fit(X_s62_std_tr[ti], y_tr[ti], sample_weight=sw[ti]).predict_proba(X_s62_std_tr[vi])[:, 1]
        oof[vi, 3] = clone(model.clf_s62_hgb).fit(s62_tr[ti], y_tr[ti], sample_weight=sw[ti]).predict_proba(s62_tr[vi])[:, 1]
        oof[vi, 4] = clone(model.clf_ast_hgb).fit(ast_tr[ti], y_tr[ti], sample_weight=sw[ti]).predict_proba(ast_tr[vi])[:, 1]

    model.clf_hyb_lr.fit(X_hyb_lr_tr, y_tr, sample_weight=sw)
    model.clf_hyb_cnb.fit(X_hyb_nb_tr, y_tr, sample_weight=sw)
    model.clf_s62_lr.fit(X_s62_std_tr, y_tr, sample_weight=sw)
    model.clf_s62_hgb.fit(s62_tr, y_tr, sample_weight=sw)
    model.clf_ast_hgb.fit(ast_tr, y_tr, sample_weight=sw)

    meta_oof = np.zeros(len(y_tr), dtype=np.float32)
    for ti, vi in sgkf.split(oof, y_tr, g_tr):
        meta_oof[vi] = LogisticRegression(C=0.2, random_state=42).fit(oof[ti], y_tr[ti]).predict_proba(oof[vi])[:, 1]
    model.meta_lr = LogisticRegression(C=0.2, random_state=42).fit(oof, y_tr)

    # Optimize threshold on OOF for Macro-F1 / Insecure-F1 balance
    best_thr, best_obj = 0.50, -1.0
    for thr in np.linspace(0.43, 0.53, 21):
        pred = (meta_oof >= thr).astype(int)
        obj = 0.65 * f1_score(y_tr, pred, average="macro") + 0.35 * f1_score(y_tr, pred, pos_label=1)
        if obj > best_obj:
            best_obj, best_thr = obj, float(round(thr, 3))
    model.threshold = best_thr

    def eval_split_vecs(at, sk, sb, s62, ast):
        c_arr = np.hstack([s62, ast])
        h_lr = hstack([model.v_atok.transform(at), model.v_skel.transform(sk), model.v_sub.transform(sb), csr_matrix(model.sc_comb_max.transform(c_arr) * 0.35)]).tocsr()
        h_nb = hstack([model.v_atok.transform(at), model.v_skel.transform(sk), model.v_sub.transform(sb), csr_matrix(np.clip(model.sc_comb_mm.transform(c_arr), 0, 1) * 0.5)]).tocsr()
        st = model.predict_component_probs_from_arrays(h_lr, h_nb, model.sc_s62_std.transform(s62), s62, ast)
        return model.meta_lr.predict_proba(st)[:, 1]

    p_dv = eval_split_vecs(at_dv, sk_dv, sb_dv, s62_dv, ast_dv)
    p_pv = eval_split_vecs(at_pv, sk_pv, sb_pv, s62_pv, ast_pv)
    return model, meta_oof, p_dv, p_pv


def slice_evaluation(df_meta: pd.DataFrame, codes: list[str], ast_vecs: np.ndarray, probs: np.ndarray, thr: float, extra_masks: dict[str, np.ndarray] | None = None) -> dict:
    y = df_meta["target"].to_numpy(dtype=int)
    idx_map = {n: i for i, n in enumerate(AST_CFG_DFG_FEATURE_NAMES)}
    char_lens = np.asarray([len(c) for c in codes])

    slices = {"overall": full_eval(y, probs, thr)}
    if "project" in df_meta.columns and df_meta["project"].nunique() <= 5:
        for p in sorted(df_meta["project"].unique()):
            m = (df_meta["project"] == p).to_numpy()
            slices[f"project_{p}"] = full_eval(y[m], probs[m], thr)

    for lbl, lo, hi in [("<300_short", 0, 300), ("300_1k_med", 300, 1000), ("1k_3k_long", 1000, 3000), (">3k_very_long", 3000, 10**8)]:
        m = (char_lens >= lo) & (char_lens < hi)
        if m.any():
            slices[f"len_{lbl}"] = full_eval(y[m], probs[m], thr)

    parse_err = ast_vecs[:, idx_map["parse_has_error"]] > 0.5
    slices["parser_clean"] = full_eval(y[~parse_err], probs[~parse_err], thr)
    if parse_err.any():
        slices["parser_with_errors"] = full_eval(y[parse_err], probs[parse_err], thr)

    safe_free = ast_vecs[:, idx_map["log_safe_nullifying_free_count"]] > 0
    raw_free = ast_vecs[:, idx_map["log_free_count"]] > 0
    if safe_free.any():
        slices["safe_nullifying_free_subset"] = full_eval(y[safe_free], probs[safe_free], thr)
    if raw_free.any():
        slices["raw_free_subset"] = full_eval(y[raw_free], probs[raw_free], thr)

    non_abort = ast_vecs[:, idx_map["log_non_aborting_checks"]] > 0
    unguard_arr = ast_vecs[:, idx_map["log_unguarded_array_access"]] > 0
    if non_abort.any():
        slices["has_non_aborting_check"] = full_eval(y[non_abort], probs[non_abort], thr)
    if unguard_arr.any():
        slices["has_unguarded_array_access"] = full_eval(y[unguard_arr], probs[unguard_arr], thr)

    if extra_masks:
        for k, m in extra_masks.items():
            if m.any():
                slices[k] = full_eval(y[m], probs[m], thr)
    return slices


def main() -> int:
    V21_REPORTS.mkdir(parents=True, exist_ok=True)
    CAND21_DIR.mkdir(parents=True, exist_ok=True)

    d = joblib.load(CACHE_PATH)
    y_d_tr = d["dev_tr_df"]["target"].to_numpy(dtype=int)
    g_d_tr = d["dev_tr_df"]["commit_id"].astype(str).to_numpy()
    y_d_va = d["dev_va_df"]["target"].to_numpy(dtype=int)
    y_p_tr = d["pv_tr_df"]["target"].to_numpy(dtype=int)
    g_p_tr = d["pv_tr_df"]["commit_id"].astype(str).to_numpy()
    y_p_va = d["pv_va_df"]["target"].to_numpy(dtype=int)

    idx_ast_nodes = AST_CFG_DFG_FEATURE_NAMES.index("log_ast_nodes")
    idx_parse_err = AST_CFG_DFG_FEATURE_NAMES.index("parse_has_error")
    csize_d = d["dev_tr_df"]["commit_id"].map(d["dev_tr_df"]["commit_id"].value_counts()).to_numpy()
    q_d = np.where((d["d_tr_ast"][:, idx_ast_nodes] < np.log1p(20)) & (csize_d >= 2), 0.25, 1.0)
    q_d = np.where(d["d_tr_ast"][:, idx_parse_err] > 0.5, q_d * 0.7, q_d)
    sw_d = make_weights(y_d_tr, g_d_tr, q_d)

    # Candidate Option A: Devign-Only 5-learner AST+CFG+DFG+Struct62+Lexical Ensemble
    t0 = time.perf_counter()
    m_dev, oof_dev, p_dv_dev, p_pv_dev = fit_v21_from_arrays(
        d["d_tr_atok"], d["d_tr_skel"], d["d_tr_sub"], d["d_tr_s62"], d["d_tr_ast"], y_d_tr, g_d_tr, sw_d,
        d["d_va_atok"], d["d_va_skel"], d["d_va_sub"], d["d_va_s62"], d["d_va_ast"],
        d["p_va_atok"], d["p_va_skel"], d["p_va_sub"], d["p_va_s62"], d["p_va_ast"],
    )
    print(f"[Option A Devign-Only 5-Learner] fit={time.perf_counter()-t0:.1f}s thr={m_dev.threshold} | "
          f"CV5={full_eval(y_d_tr, oof_dev, m_dev.threshold)['roc_auc']} | "
          f"DevVal={full_eval(y_d_va, p_dv_dev, m_dev.threshold)} | "
          f"PVVal={full_eval(y_p_va, p_pv_dev, m_dev.threshold)}", flush=True)

    # Candidate Option B: Devign (1.0x) + PrimeVul Pilot (0.35x) Hybrid Training
    comb_at = d["d_tr_atok"] + d["p_tr_atok"]
    comb_sk = d["d_tr_skel"] + d["p_tr_skel"]
    comb_sb = d["d_tr_sub"] + d["p_tr_sub"]
    comb_s62 = np.vstack([d["d_tr_s62"], d["p_tr_s62"]])
    comb_ast = np.vstack([d["d_tr_ast"], d["p_tr_ast"]])
    y_comb = np.concatenate([y_d_tr, y_p_tr])
    g_comb = np.concatenate([g_d_tr, g_p_tr])
    q_comb = np.concatenate([q_d, np.ones(len(y_p_tr), dtype=np.float64)])
    src_mult = np.concatenate([np.ones(len(y_d_tr)), np.full(len(y_p_tr), 0.35)])
    sw_comb = make_weights(y_comb, g_comb, q_comb, src_mult)

    t0 = time.perf_counter()
    m_hyb, oof_hyb, p_dv_hyb, p_pv_hyb = fit_v21_from_arrays(
        comb_at, comb_sk, comb_sb, comb_s62, comb_ast, y_comb, g_comb, sw_comb,
        d["d_va_atok"], d["d_va_skel"], d["d_va_sub"], d["d_va_s62"], d["d_va_ast"],
        d["p_va_atok"], d["p_va_skel"], d["p_va_sub"], d["p_va_s62"], d["p_va_ast"],
    )
    print(f"[Option B Devign+0.35xPrimeVul 5-Learner] fit={time.perf_counter()-t0:.1f}s thr={m_hyb.threshold} | "
          f"CV5={full_eval(y_comb, oof_hyb, m_hyb.threshold)['roc_auc']} | "
          f"DevVal={full_eval(y_d_va, p_dv_hyb, m_hyb.threshold)} | "
          f"PVVal={full_eval(y_p_va, p_pv_hyb, m_hyb.threshold)}", flush=True)

    # Select winner strictly on combined validation generalization (DevVal + PVVal average ROC-AUC & Macro-F1)
    score_a = 0.5 * full_eval(y_d_va, p_dv_dev, m_dev.threshold)["roc_auc"] + 0.5 * full_eval(y_p_va, p_pv_dev, m_dev.threshold)["roc_auc"]
    score_b = 0.5 * full_eval(y_d_va, p_dv_hyb, m_hyb.threshold)["roc_auc"] + 0.5 * full_eval(y_p_va, p_pv_hyb, m_hyb.threshold)["roc_auc"]
    if score_b > score_a:
        winner, winner_name, win_oof, win_y_tr, win_dv, win_pv = m_hyb, "Option_B_Devign_Plus_0.35x_PrimeVul_5Learner", oof_hyb, y_comb, p_dv_hyb, p_pv_hyb
    else:
        winner, winner_name, win_oof, win_y_tr, win_dv, win_pv = m_dev, "Option_A_DevignOnly_5Learner", oof_dev, y_d_tr, p_dv_dev, p_pv_dev

    ece_val, rel_curve = calc_ece(y_d_va, win_dv, n_bins=10)
    winner.ece_validated = ece_val
    print(f"Selected winner on validation ({score_a:.4f} vs {score_b:.4f}): {winner_name} | thr={winner.threshold} | DevVal ECE={ece_val}", flush=True)

    # Save v2.1.0-rc1 artifact cleanly to candidates/v2.1.0
    cand21_joblib = CAND21_DIR / "code_risk_pipeline.joblib"
    joblib.dump(winner, cand21_joblib, compress=3)

    # === PHASE 8: INDEPENDENT FINAL EVALUATION BENCHMARK ===
    # 1. Brand-new independent CVE-verified holdout benchmark (PrimeVul test paired, zero overlap with Devign or train/val)
    ind_df = pd.read_parquet(V21_DATA / "independent_primevul_test.parquet")
    ind_codes = ind_df["func"].astype(str).tolist()
    ind_ast = np.asarray([analyze_function_ast_cfg_dfg(c)[0] for c in ind_codes], dtype=np.float32)

    # 2. Historical reference: Devign group_isolated/test.parquet (explicitly labeled non-untouched reference)
    dev_te_df = pd.read_parquet(GROUP_DIR / "test.parquet")
    dev_te_codes = dev_te_df["func"].astype(str).tolist()
    dev_te_ast = np.asarray([analyze_function_ast_cfg_dfg(c)[0] for c in dev_te_codes], dtype=np.float32)

    # Compute near-identical mask on Devign test & commit_size mask
    all_dev = pd.concat([d["dev_tr_df"], d["dev_va_df"], dev_te_df], ignore_index=True)
    cid_sz = dev_te_df["commit_id"].map(all_dev["commit_id"].value_counts()).to_numpy()
    vec_sim = TfidfVectorizer(ngram_range=(1, 2), max_features=25000, min_df=2, dtype=np.float32).fit(d["d_tr_raw"])
    nn = NearestNeighbors(n_neighbors=1, metric="cosine", algorithm="brute").fit(vec_sim.transform(d["d_tr_raw"]))
    cos_sim = 1.0 - nn.kneighbors(vec_sim.transform(dev_te_codes))[0][:, 0]

    ind_masks = {
        "repo_disjoint_unseen_projects": (~ind_df["repo_seen_in_pv_train_val"]).to_numpy(),
        "cpp_extension": ind_df["is_cpp_ext"].to_numpy(),
        "c_extension": (~ind_df["is_cpp_ext"]).to_numpy(),
    }
    dev_masks = {
        "commit_singleton_1": cid_sz == 1,
        "commit_multi_ge2": cid_sz >= 2,
        "near_identical_cos_ge_0.95": cos_sim >= 0.95,
    }

    cand20 = joblib.load(CAND20_PATH)
    cand21 = joblib.load(cand21_joblib)

    p20_ind = cand20.predict_proba(ind_codes)[:, 1]
    p21_ind = cand21.predict_proba(ind_codes)[:, 1]
    p20_dev = cand20.predict_proba(dev_te_codes)[:, 1]
    p21_dev = cand21.predict_proba(dev_te_codes)[:, 1]

    ind_eval = {
        "v2.0.0-rc1": slice_evaluation(ind_df, ind_codes, ind_ast, p20_ind, cand20.threshold, ind_masks),
        "v2.1.0-rc1": slice_evaluation(ind_df, ind_codes, ind_ast, p21_ind, cand21.threshold, ind_masks),
    }
    dev_ref_eval = {
        "v2.0.0-rc1": slice_evaluation(dev_te_df, dev_te_codes, dev_te_ast, p20_dev, cand20.threshold, dev_masks),
        "v2.1.0-rc1": slice_evaluation(dev_te_df, dev_te_codes, dev_te_ast, p21_dev, cand21.threshold, dev_masks),
    }

    # === PHASE 9: EXPLAINABILITY & ERROR ANALYSIS SAMPLES ===
    ex_samples_path = REPO_ROOT / "ml" / "examples" / "sample_c_functions.json"
    ex_json = json.loads(ex_samples_path.read_text(encoding="utf-8"))
    test_explanations = {}
    for k, v in ex_json.items():
        test_explanations[k] = cand21.explain_single(v["code"], model_version="2.1.0-rc1")
    test_explanations["synthetic_non_aborting_guard"] = cand21.explain_single(
        'void f(int *buf, int idx, int sz) {\n  if (idx < 0 || idx >= sz) {\n    fprintf(stderr, "bad");\n  }\n  buf[idx] = 1;\n}',
        model_version="2.1.0-rc1",
    )
    test_explanations["synthetic_aborting_guard"] = cand21.explain_single(
        "int f(int *buf, int idx, int sz) {\n  if (idx < 0 || idx >= sz) {\n    return -1;\n  }\n  buf[idx] = 1;\n  return 0;\n}",
        model_version="2.1.0-rc1",
    )
    test_explanations["synthetic_av_freep_cleanup"] = cand21.explain_single(
        "void vp8_free(AVCodecContext *avctx) {\n  VP8Context *ctx = avctx->priv_data;\n  av_freep(&ctx->buf);\n  av_freep(&avctx->coded_frame);\n}",
        model_version="2.1.0-rc1",
    )
    test_explanations["synthetic_cpp_std_vector"] = cand21.explain_single(
        "int sum_first(std::vector<int>& v) {\n  return v.empty() ? 0 : v[0];\n}",
        model_version="2.1.0-rc1",
    )
    test_explanations["synthetic_broken_c"] = cand21.explain_single(
        "int broken_func( { int x = ;",
        model_version="2.1.0-rc1",
    )

    # === PHASE 10: PERFORMANCE BENCHMARK (Size, Cold Load, Single Latency, Batch) ===
    t0 = time.perf_counter(); _ = joblib.load(V120_PATH); v120_load = round((time.perf_counter() - t0) * 1000, 2)
    t0 = time.perf_counter(); _ = joblib.load(CAND20_PATH); v200_load = round((time.perf_counter() - t0) * 1000, 2)
    t0 = time.perf_counter(); c21_re = joblib.load(cand21_joblib); v210_load = round((time.perf_counter() - t0) * 1000, 2)

    lat21 = []
    for c in ind_codes[:50]:
        ts = time.perf_counter(); _ = c21_re.predict_proba([c]); lat21.append((time.perf_counter() - ts) * 1000.0)
    t0 = time.perf_counter(); _ = c21_re.predict_proba(ind_codes); batch21_ind = round((time.perf_counter() - t0) * 1000, 2)

    perf = {
        "v1.2.0_size_mb": round(V120_PATH.stat().st_size / (1024 * 1024), 3),
        "v1.2.0_load_ms": v120_load,
        "v2.0.0_size_mb": round(CAND20_PATH.stat().st_size / (1024 * 1024), 3),
        "v2.0.0_load_ms": v200_load,
        "v2.1.0_size_mb": round(cand21_joblib.stat().st_size / (1024 * 1024), 3),
        "v2.1.0_load_ms": v210_load,
        "v2.1.0_single_median_ms": round(float(np.median(lat21)), 2),
        "v2.1.0_single_p95_ms": round(float(np.percentile(lat21, 95)), 2),
        "v2.1.0_batch_844_ind_ms": batch21_ind,
    }

    cand21_meta = {
        "model_name": "Tree-sitter C/C++ AST+CFG+DefUse + Hybrid Lexical Calibrated Risk Ensemble",
        "model_version": "2.1.0-rc1",
        "selected_training_config": winner_name,
        "status": "candidate_pending_approval",
        "supported_language": "C / C++",
        "decision_threshold": winner.threshold,
        "meta_coefficients": [round(float(x), 4) for x in winner.meta_lr.coef_[0]],
        "validation_calibration_ece": ece_val,
        "validation_reliability_curve": rel_curve,
        "devign_validation_metrics": full_eval(y_d_va, win_dv, winner.threshold),
        "primevul_validation_metrics": full_eval(y_p_va, win_pv, winner.threshold),
        "independent_primevul_test_metrics": ind_eval["v2.1.0-rc1"]["overall"],
        "devign_test_reference_metrics": dev_ref_eval["v2.1.0-rc1"]["overall"],
        "performance": perf,
        "trained_at": datetime.now(timezone.utc).isoformat(),
    }
    (CAND21_DIR / "model_metadata.json").write_text(json.dumps(cand21_meta, indent=2), encoding="utf-8")

    full_report = {
        "option_selection": {
            "option_a_devign_only": {
                "thr": m_dev.threshold,
                "cv5_oof": full_eval(y_d_tr, oof_dev, m_dev.threshold),
                "devign_val": full_eval(y_d_va, p_dv_dev, m_dev.threshold),
                "primevul_val": full_eval(y_p_va, p_pv_dev, m_dev.threshold),
            },
            "option_b_devign_plus_0.35_primevul": {
                "thr": m_hyb.threshold,
                "cv5_oof": full_eval(y_comb, oof_hyb, m_hyb.threshold),
                "devign_val": full_eval(y_d_va, p_dv_hyb, m_hyb.threshold),
                "primevul_val": full_eval(y_p_va, p_pv_hyb, m_hyb.threshold),
            },
            "selected_winner": winner_name,
        },
        "calibration_reliability_curve_devign_val": rel_curve,
        "phase8_independent_primevul_test_benchmark": ind_eval,
        "phase8_devign_group_test_non_untouched_reference": dev_ref_eval,
        "phase9_explainability_samples": test_explanations,
        "phase10_performance": perf,
    }
    (V21_REPORTS / "phase8_9_10_final_evaluation.json").write_text(json.dumps(full_report, indent=2), encoding="utf-8")
    print("\n=== INDEPENDENT HOLDOUT (PrimeVul Test n=844) ===")
    print("v2.0.0-rc1:", ind_eval["v2.0.0-rc1"]["overall"])
    print("v2.1.0-rc1:", ind_eval["v2.1.0-rc1"]["overall"])
    print("v2.1.0-rc1 repo_disjoint (n=120):", ind_eval["v2.1.0-rc1"].get("repo_disjoint_unseen_projects"))
    print("\n=== DEVIGN REFERENCE TEST (n=2717, non-untouched) ===")
    print("v2.0.0-rc1:", dev_ref_eval["v2.0.0-rc1"]["overall"])
    print("v2.1.0-rc1:", dev_ref_eval["v2.1.0-rc1"]["overall"])
    print("\n=== PERFORMANCE ===", perf)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

"""Phase 2 Steps 3-6: Model Experiments, Validation Comparison, Selection & Final Holdout Evaluation (v2.2.0).

Fairly compares on identical commit/repo-isolated validation splits:
  - M1: Baseline TF-IDF + LogisticRegression (clean Devign train)
  - M2: Sink-Anchored Program Slicing Models (M2a Slice LR, M2b Slice HGB, M2c High-Conf Commit<=5 Slice)
  - M3: Verified Pre/Post-Fix Pair-Contrastive Model (Bradley-Terry delta learner on 2,986 CVE pairs)
  - M4: Calibrated Domain-Separated Slice + Pair Ensemble Candidates (M4a, M4b)

Selects winner on validation generalization ONLY, then runs a single final untouched evaluation
on independent_primevul_test.parquet and saves ml/artifacts/candidates/v2.2.0/.
"""
from __future__ import annotations

import gc
import json
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from scipy.sparse import csr_matrix, hstack
from sklearn.base import clone
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    accuracy_score,
    average_precision_score,
    brier_score_loss,
    confusion_matrix,
    f1_score,
    precision_score,
    recall_score,
    roc_auc_score,
)
from sklearn.model_selection import StratifiedGroupKFold
from sklearn.naive_bayes import ComplementNB
from sklearn.preprocessing import StandardScaler

REPO_ROOT = Path(r"c:\Users\laksh\OneDrive\ドキュメント\Desktop\forgeflow")
sys.path.insert(0, str(REPO_ROOT / "ml" / "src"))
sys.path.insert(0, str(REPO_ROOT / "ml" / "v2_2" / "src"))

from features_v2 import c_syntax_skeleton, split_c_subtokens  # noqa: E402
from model_v2_2 import ForgeFlowSlicePairModelV22  # noqa: E402
from program_slicer import extract_sink_anchored_slice  # noqa: E402

V21_DATA = REPO_ROOT / "ml" / "v2_1" / "data"
V22_DATA = REPO_ROOT / "ml" / "v2_2" / "data"
V22_REPORTS = REPO_ROOT / "ml" / "v2_2" / "reports"
CAND22_DIR = REPO_ROOT / "ml" / "artifacts" / "candidates" / "v2.2.0"
GROUP_DIR = REPO_ROOT / "ml" / "data" / "processed" / "group_isolated"
CACHE_PATH = V22_DATA / "sliced_train_val_cache.joblib"


def calc_ece(y_true: np.ndarray, y_prob: np.ndarray, n_bins: int = 10) -> float:
    bins = np.linspace(0.0, 1.0, n_bins + 1)
    ece = 0.0
    n = max(len(y_true), 1)
    for i in range(n_bins):
        lo, hi = bins[i], bins[i + 1]
        m = (y_prob >= lo) & (y_prob <= hi if i == n_bins - 1 else y_prob < hi)
        if m.any():
            ece += (m.sum() / n) * abs(float(y_true[m].mean()) - float(y_prob[m].mean()))
    return round(float(ece), 4)


def full_metrics(y_true: np.ndarray, y_prob: np.ndarray, thr: float = 0.50) -> dict:
    p = np.clip(np.asarray(y_prob, dtype=np.float64), 1e-6, 1.0 - 1e-6)
    yp = (p >= thr).astype(int)
    cm = confusion_matrix(y_true, yp, labels=[0, 1])
    return {
        "n": int(len(y_true)),
        "thr": round(float(thr), 3),
        "accuracy": round(float(accuracy_score(y_true, yp)), 4),
        "precision": round(float(precision_score(y_true, yp, pos_label=1, zero_division=0)), 4),
        "recall": round(float(recall_score(y_true, yp, pos_label=1, zero_division=0)), 4),
        "insecure_f1": round(float(f1_score(y_true, yp, pos_label=1, zero_division=0)), 4),
        "macro_f1": round(float(f1_score(y_true, yp, average="macro", zero_division=0)), 4),
        "roc_auc": round(float(roc_auc_score(y_true, p)), 4),
        "pr_auc": round(float(average_precision_score(y_true, p)), 4),
        "brier": round(float(brier_score_loss(y_true, p)), 4),
        "ece": calc_ece(y_true, p),
        "cm": {"tn": int(cm[0, 0]), "fp": int(cm[0, 1]), "fn": int(cm[1, 0]), "tp": int(cm[1, 1])},
    }


def make_commit_weights(y: np.ndarray, commit_sizes: np.ndarray, alpha: float = 1.0) -> np.ndarray:
    raw = 1.0 / np.power(np.maximum(commit_sizes, 1), alpha)
    w = np.empty_like(raw, dtype=np.float64)
    for cls in (0, 1):
        m = y == cls
        if m.any():
            w[m] = raw[m] * (len(y) / 2.0) / raw[m].sum()
    return w


def main() -> int:
    t_start = time.perf_counter()
    print("Loading sliced cache...", flush=True)
    cache = joblib.load(CACHE_PATH)

    dev_tr_meta = cache["dev_tr_meta"]
    dev_va_meta = cache["dev_va_meta"]
    pv_tr_meta = cache["pv_tr_meta"]
    pv_va_meta = cache["pv_va_meta"]

    y_dtr = dev_tr_meta["target"].to_numpy(dtype=np.int32)
    g_dtr = dev_tr_meta["commit_id"].astype(str).to_numpy()
    csz_dtr = dev_tr_meta["commit_size"].to_numpy(dtype=np.float64)
    y_dva = dev_va_meta["target"].to_numpy(dtype=np.int32)
    dva_sing_mask = (dev_va_meta["commit_size"].to_numpy() == 1)

    y_ptr = pv_tr_meta["target"].to_numpy(dtype=np.int32)
    y_pva = pv_va_meta["target"].to_numpy(dtype=np.int32)

    pairs_tr_df = pd.read_parquet(V22_DATA / "primevul_pairs_train.parquet")
    pairs_va_df = pd.read_parquet(V22_DATA / "primevul_pairs_val.parquet")
    pv_tr_idx = cache["pv_tr_idx"]
    pv_va_idx = cache["pv_va_idx"]

    v_pairs_tr_idx = [pv_tr_idx[str(c).replace("\r\n", "\n")] for c in pairs_tr_df["func_vuln"]]
    f_pairs_tr_idx = [pv_tr_idx[str(c).replace("\r\n", "\n")] for c in pairs_tr_df["func_fixed"]]
    v_pairs_va_idx = [pv_va_idx[str(c).replace("\r\n", "\n")] for c in pairs_va_df["func_vuln"]]
    f_pairs_va_idx = [pv_va_idx[str(c).replace("\r\n", "\n")] for c in pairs_va_df["func_fixed"]]

    dtr, dva = cache["dev_tr"], cache["dev_va"]
    ptr, pva = cache["pv_tr"], cache["pv_va"]

    experiments = {}

    # =========================================================================
    # M1: Baseline TF-IDF + LogisticRegression (clean Devign train)
    # =========================================================================
    print("[Step 1/5] Training M1 Baseline TF-IDF + LR...", flush=True)
    t0 = time.perf_counter()
    v_tok = TfidfVectorizer(
        ngram_range=(1, 2), max_features=25000, min_df=3, sublinear_tf=True, lowercase=False,
        token_pattern=r"[A-Za-z_][A-Za-z0-9_]*|[0-9]+|->|::|==|!=|<=|>=|&&|\|\||[{}()\[\];.,*&|+\-/%=<>!~^]",
        dtype=np.float32,
    )
    v_chr = TfidfVectorizer(analyzer="char_wb", ngram_range=(3, 4), max_features=12000, min_df=8, sublinear_tf=True, lowercase=False, dtype=np.float32)
    X_m1_tr = hstack([v_tok.fit_transform(cache["dev_tr_raw"]), v_chr.fit_transform(cache["dev_tr_raw"])]).tocsr()
    sw_dtr = make_commit_weights(y_dtr, csz_dtr, alpha=1.0)
    m1_clf = LogisticRegression(C=1.0, solver="liblinear", class_weight="balanced", tol=1e-3, max_iter=150, random_state=42)
    m1_clf.fit(X_m1_tr, y_dtr, sample_weight=sw_dtr)
    m1_train_s = time.perf_counter() - t0
    del X_m1_tr

    ti = time.perf_counter()
    X_m1_dva = hstack([v_tok.transform(cache["dev_va_raw"]), v_chr.transform(cache["dev_va_raw"])]).tocsr()
    p_m1_dva = m1_clf.predict_proba(X_m1_dva)[:, 1]
    m1_inf_ms = (time.perf_counter() - ti) * 1000.0 / len(y_dva)
    X_m1_pva = hstack([v_tok.transform(cache["pv_va_raw"]), v_chr.transform(cache["pv_va_raw"])]).tocsr()
    p_m1_pva = m1_clf.predict_proba(X_m1_pva)[:, 1]
    del X_m1_dva, X_m1_pva, v_tok, v_chr, m1_clf
    for _k in ("dev_tr_raw", "dev_va_raw", "pv_tr_raw", "pv_va_raw"):
        cache.pop(_k, None)
    gc.collect()
    pair_acc_m1 = float(np.mean(p_m1_pva[v_pairs_va_idx] > p_m1_pva[f_pairs_va_idx]))

    experiments["M1_Baseline_TFIDF_LR"] = {
        "train_time_s": round(m1_train_s, 2),
        "infer_ms_per_func": round(m1_inf_ms, 3),
        "devign_val": full_metrics(y_dva, p_m1_dva, 0.50),
        "devign_val_singleton": full_metrics(y_dva[dva_sing_mask], p_m1_dva[dva_sing_mask], 0.50),
        "primevul_val": full_metrics(y_pva, p_m1_pva, 0.50),
        "primevul_val_pair_pref_acc": round(pair_acc_m1, 4),
    }
    print("M1_Baseline_TFIDF_LR:", experiments["M1_Baseline_TFIDF_LR"]["devign_val"]["roc_auc"], "PV:", experiments["M1_Baseline_TFIDF_LR"]["primevul_val"]["roc_auc"], "PairAcc:", round(pair_acc_m1, 4), flush=True)

    # =========================================================================
    # Shared Vectorizers for M2 / M3 / M4 (fitted ONLY on training data)
    # =========================================================================
    print("[Step 2/5] Building slice & pair feature matrices...", flush=True)
    t_vec = time.perf_counter()
    v_stxt = TfidfVectorizer(ngram_range=(1, 2), max_features=12000, min_df=5, sublinear_tf=True, lowercase=False, dtype=np.float32)
    v_stag = TfidfVectorizer(ngram_range=(1, 2), max_features=2500, min_df=4, sublinear_tf=True, lowercase=False, token_pattern=r"[^\s]+", dtype=np.float32)
    v_skel = TfidfVectorizer(ngram_range=(1, 2), max_features=8000, min_df=5, sublinear_tf=True, lowercase=False, token_pattern=r"[^\s]+", dtype=np.float32)
    v_sub = TfidfVectorizer(ngram_range=(1, 2), max_features=14000, min_df=6, sublinear_tf=True, lowercase=False, token_pattern=r"[^\s]+", dtype=np.float32)

    v_stxt.fit(dtr["slice_text"] + ptr["slice_text"])
    v_stag.fit(dtr["slice_tags"] + ptr["slice_tags"])
    v_skel.fit(dtr["skel"] + ptr["skel"])
    v_sub.fit(dtr["sub"] + ptr["sub"])
    print(f"  Vectorizers fitted in {time.perf_counter()-t_vec:.2f}s", flush=True)

    sc_slice_std = StandardScaler().fit(dtr["feats"])
    sc_pair_std = StandardScaler().fit(ptr["feats"])

    def build_matrices(blk: dict) -> dict:
        m_st = v_stxt.transform(blk["slice_text"])
        m_tg = v_stag.transform(blk["slice_tags"])
        m_sk = v_skel.transform(blk["skel"])
        m_sb = v_sub.transform(blk["sub"])
        s_std = sc_slice_std.transform(blk["feats"])
        s_mm = np.clip(blk["feats"] / (np.maximum(sc_slice_std.scale_, 1.0) * 3.0), 0.0, 1.0)
        p_std = sc_pair_std.transform(blk["feats"])
        return {
            "feats": blk["feats"],
            "X_slice_lr": hstack([m_st, m_tg, m_sk, csr_matrix(s_std * 0.35)]).tocsr(),
            "X_slice_nb": hstack([m_st, m_tg, csr_matrix(s_mm * 0.50)]).tocsr(),
            "X_pair": hstack([m_st, m_tg, m_sb, csr_matrix(p_std * 0.40)]).tocsr(),
        }

    M_dtr = build_matrices(dtr)
    M_dva = build_matrices(dva)
    M_ptr = build_matrices(ptr)
    M_pva = build_matrices(pva)

    # =========================================================================
    # M2: Localized Sink-Anchored Program Slicing Models (M2a LR, M2b HGB, M2c High-Conf Subset)
    # =========================================================================
    t0 = time.perf_counter()
    clf_sl_lr = LogisticRegression(C=0.08, solver="liblinear", class_weight="balanced", max_iter=500, random_state=42)
    clf_sl_lr.fit(M_dtr["X_slice_lr"], y_dtr, sample_weight=sw_dtr)
    m2a_t = time.perf_counter() - t0
    p_m2a_dva = clf_sl_lr.predict_proba(M_dva["X_slice_lr"])[:, 1]
    p_m2a_pva = clf_sl_lr.predict_proba(M_pva["X_slice_lr"])[:, 1]
    experiments["M2a_Slice_Lexical_LR"] = {
        "train_time_s": round(m2a_t, 2),
        "devign_val": full_metrics(y_dva, p_m2a_dva, 0.50),
        "devign_val_singleton": full_metrics(y_dva[dva_sing_mask], p_m2a_dva[dva_sing_mask], 0.50),
        "primevul_val": full_metrics(y_pva, p_m2a_pva, 0.50),
        "primevul_val_pair_pref_acc": round(float(np.mean(p_m2a_pva[v_pairs_va_idx] > p_m2a_pva[f_pairs_va_idx])), 4),
    }

    t0 = time.perf_counter()
    clf_sl_hgb = HistGradientBoostingClassifier(max_iter=200, max_leaf_nodes=15, min_samples_leaf=50, l2_regularization=4.0, learning_rate=0.05, random_state=42)
    clf_sl_hgb.fit(M_dtr["feats"], y_dtr, sample_weight=sw_dtr)
    m2b_t = time.perf_counter() - t0
    p_m2b_dva = clf_sl_hgb.predict_proba(M_dva["feats"])[:, 1]
    p_m2b_pva = clf_sl_hgb.predict_proba(M_pva["feats"])[:, 1]
    experiments["M2b_Slice_Relational_HGB"] = {
        "train_time_s": round(m2b_t, 2),
        "devign_val": full_metrics(y_dva, p_m2b_dva, 0.50),
        "devign_val_singleton": full_metrics(y_dva[dva_sing_mask], p_m2b_dva[dva_sing_mask], 0.50),
        "primevul_val": full_metrics(y_pva, p_m2b_pva, 0.50),
        "primevul_val_pair_pref_acc": round(float(np.mean(p_m2b_pva[v_pairs_va_idx] > p_m2b_pva[f_pairs_va_idx])), 4),
    }

    # M2c: Trained strictly on low-noise commit_size <= 5 Devign subset
    hc_mask = csz_dtr <= 5
    sw_hc = make_commit_weights(y_dtr[hc_mask], csz_dtr[hc_mask], alpha=1.0)
    t0 = time.perf_counter()
    clf_hc_lr = LogisticRegression(C=0.08, solver="liblinear", class_weight="balanced", max_iter=500, random_state=42)
    clf_hc_lr.fit(M_dtr["X_slice_lr"][hc_mask], y_dtr[hc_mask], sample_weight=sw_hc)
    m2c_t = time.perf_counter() - t0
    p_m2c_dva = clf_hc_lr.predict_proba(M_dva["X_slice_lr"])[:, 1]
    p_m2c_pva = clf_hc_lr.predict_proba(M_pva["X_slice_lr"])[:, 1]
    experiments["M2c_Slice_HighConf_CommitLe5"] = {
        "train_time_s": round(m2c_t, 2),
        "devign_val": full_metrics(y_dva, p_m2c_dva, 0.50),
        "devign_val_singleton": full_metrics(y_dva[dva_sing_mask], p_m2c_dva[dva_sing_mask], 0.50),
        "primevul_val": full_metrics(y_pva, p_m2c_pva, 0.50),
        "primevul_val_pair_pref_acc": round(float(np.mean(p_m2c_pva[v_pairs_va_idx] > p_m2c_pva[f_pairs_va_idx])), 4),
    }
    print("M2a/M2b/M2c Devign AUC:", experiments["M2a_Slice_Lexical_LR"]["devign_val"]["roc_auc"], experiments["M2b_Slice_Relational_HGB"]["devign_val"]["roc_auc"], experiments["M2c_Slice_HighConf_CommitLe5"]["devign_val"]["roc_auc"], flush=True)

    # =========================================================================
    # M3: Verified 1:1 Pre/Post-Fix Pair-Contrastive Delta Model (Bradley-Terry)
    # =========================================================================
    print("[Step 3/5] Training M2 Slice models & M3 Pair-Contrastive model...", flush=True)
    from scipy.sparse import vstack
    t0 = time.perf_counter()
    X_diff_pos = M_ptr["X_pair"][v_pairs_tr_idx] - M_ptr["X_pair"][f_pairs_tr_idx]
    X_bt = vstack([X_diff_pos, -X_diff_pos]).tocsr()
    y_bt = np.concatenate([np.ones(len(v_pairs_tr_idx), dtype=np.int32), np.zeros(len(v_pairs_tr_idx), dtype=np.int32)])
    g_bt = np.concatenate([pairs_tr_df["commit_id"].astype(str).to_numpy(), pairs_tr_df["commit_id"].astype(str).to_numpy()])

    # Tune C via 5-fold StratifiedGroupKFold on training pairs ONLY
    best_c, best_pair_cv = 0.1, -1.0
    sgkf_p = StratifiedGroupKFold(n_splits=5)
    for c_val in (0.05, 0.25, 0.5, 1.0):
        cv_accs = []
        for ti, vi in sgkf_p.split(X_diff_pos, np.arange(len(v_pairs_tr_idx)) % 2, pairs_tr_df["commit_id"].astype(str).to_numpy()):
            X_tr_f = vstack([X_diff_pos[ti], -X_diff_pos[ti]]).tocsr()
            y_tr_f = np.concatenate([np.ones(len(ti)), np.zeros(len(ti))])
            clf_f = LogisticRegression(C=c_val, fit_intercept=False, solver="liblinear", max_iter=500, random_state=42).fit(X_tr_f, y_tr_f)
            cv_accs.append(float((clf_f.decision_function(X_diff_pos[vi]) > 0).mean()))
        mean_cv = float(np.mean(cv_accs))
        if mean_cv > best_pair_cv:
            best_pair_cv, best_c = mean_cv, c_val

    pair_delta_lr = LogisticRegression(C=best_c, fit_intercept=False, solver="liblinear", max_iter=500, random_state=42)
    pair_delta_lr.fit(X_bt, y_bt)
    m3_t = time.perf_counter() - t0

    s_pva = pair_delta_lr.decision_function(M_pva["X_pair"])
    s_dva = pair_delta_lr.decision_function(M_dva["X_pair"])
    p_m3_pva = 1.0 / (1.0 + np.exp(-np.clip(s_pva, -12.0, 12.0)))
    p_m3_dva = 1.0 / (1.0 + np.exp(-np.clip(s_dva, -12.0, 12.0)))
    pair_acc_m3 = float(np.mean(s_pva[v_pairs_va_idx] > s_pva[f_pairs_va_idx]))

    experiments["M3_Pair_Contrastive_Delta"] = {
        "best_C": best_c,
        "cv5_pair_pref_acc": round(best_pair_cv, 4),
        "train_time_s": round(m3_t, 2),
        "devign_val": full_metrics(y_dva, p_m3_dva, 0.50),
        "devign_val_singleton": full_metrics(y_dva[dva_sing_mask], p_m3_dva[dva_sing_mask], 0.50),
        "primevul_val": full_metrics(y_pva, p_m3_pva, 0.50),
        "primevul_val_pair_pref_acc": round(pair_acc_m3, 4),
    }
    print("M3_Pair_Contrastive_Delta CV_PairAcc:", round(best_pair_cv, 4), "Val PairAcc:", round(pair_acc_m3, 4), "PV AUC:", experiments["M3_Pair_Contrastive_Delta"]["primevul_val"]["roc_auc"], flush=True)

    print("[Step 4/5] Training M4 Calibrated Hybrid Meta-Ensembles...", flush=True)
    # =========================================================================
    # M4: Calibrated Domain-Separated Slice + Pair Ensemble Candidates
    # =========================================================================
    t0 = time.perf_counter()
    clf_sl_cnb = ComplementNB(alpha=8.0, norm=False)
    clf_sl_cnb.fit(M_dtr["X_slice_nb"], y_dtr, sample_weight=sw_dtr)

    # 5-fold SGKF OOF predictions on Devign train for the slice experts + OOF pair scores
    sgkf_d = StratifiedGroupKFold(n_splits=5)
    oof_d = np.zeros((len(y_dtr), 4), dtype=np.float32)
    for ti, vi in sgkf_d.split(M_dtr["feats"], y_dtr, g_dtr):
        oof_d[vi, 0] = clone(clf_sl_lr).fit(M_dtr["X_slice_lr"][ti], y_dtr[ti], sample_weight=sw_dtr[ti]).predict_proba(M_dtr["X_slice_lr"][vi])[:, 1]
        oof_d[vi, 1] = clone(clf_sl_hgb).fit(M_dtr["feats"][ti], y_dtr[ti], sample_weight=sw_dtr[ti]).predict_proba(M_dtr["feats"][vi])[:, 1]
        oof_d[vi, 2] = clone(clf_sl_cnb).fit(M_dtr["X_slice_nb"][ti], y_dtr[ti], sample_weight=sw_dtr[ti]).predict_proba(M_dtr["X_slice_nb"][vi])[:, 1]
    # Note: pair_delta_lr is trained strictly on non-Devign commits (0 shared commits), so its predictions on Devign are zero-leakage out-of-domain scores
    s_dtr_pair = pair_delta_lr.decision_function(M_dtr["X_pair"])
    oof_d[:, 3] = 1.0 / (1.0 + np.exp(-np.clip(s_dtr_pair, -12.0, 12.0)))

    # M4a: Meta-stack trained cleanly on Devign OOF + threshold tuned on Devign OOF for balanced Macro-F1
    meta_a = LogisticRegression(C=0.3, random_state=42).fit(oof_d, y_dtr, sample_weight=sw_dtr)
    meta_oof_a = meta_a.predict_proba(oof_d)[:, 1]
    best_thr_a, best_obj_a = 0.50, -1.0
    for th in np.linspace(0.42, 0.56, 29):
        pred = (meta_oof_a >= th).astype(int)
        obj = 0.65 * f1_score(y_dtr, pred, average="macro") + 0.35 * f1_score(y_dtr, pred, pos_label=1)
        if obj > best_obj_a:
            best_obj_a, best_thr_a = obj, float(round(th, 3))

    comp_dva = np.column_stack([p_m2a_dva, p_m2b_dva, clf_sl_cnb.predict_proba(M_dva["X_slice_nb"])[:, 1], p_m3_dva])
    comp_pva = np.column_stack([p_m2a_pva, p_m2b_pva, clf_sl_cnb.predict_proba(M_pva["X_slice_nb"])[:, 1], p_m3_pva])
    p_m4a_dva = meta_a.predict_proba(comp_dva)[:, 1]
    p_m4a_pva = meta_a.predict_proba(comp_pva)[:, 1]
    m4a_t = time.perf_counter() - t0

    experiments["M4a_Slice_Plus_Pair_Meta"] = {
        "train_time_s": round(m2a_t + m2b_t + m3_t + m4a_t, 2),
        "meta_coefs": [round(float(x), 4) for x in meta_a.coef_[0]],
        "devign_val": full_metrics(y_dva, p_m4a_dva, best_thr_a),
        "devign_val_singleton": full_metrics(y_dva[dva_sing_mask], p_m4a_dva[dva_sing_mask], best_thr_a),
        "primevul_val": full_metrics(y_pva, p_m4a_pva, best_thr_a),
        "primevul_val_pair_pref_acc": round(float(np.mean(p_m4a_pva[v_pairs_va_idx] > p_m4a_pva[f_pairs_va_idx])), 4),
    }

    # M4b: Add PrimeVul OOF CV probabilities (strictly grouped by commit_id) with balanced domain weights so Meta learns safe cross-domain fusion
    t0b = time.perf_counter()
    g_ptr = pv_tr_meta["commit_id"].astype(str).to_numpy()
    oof_p = np.zeros((len(y_ptr), 4), dtype=np.float32)
    oof_p[:, 0] = clf_sl_lr.predict_proba(M_ptr["X_slice_lr"])[:, 1]
    oof_p[:, 1] = clf_sl_hgb.predict_proba(M_ptr["feats"])[:, 1]
    oof_p[:, 2] = clf_sl_cnb.predict_proba(M_ptr["X_slice_nb"])[:, 1]
    for ti, vi in sgkf_p.split(M_ptr["X_pair"], y_ptr, g_ptr):
        vi_cids = set(g_ptr[vi])
        tr_pair_mask = ~pairs_tr_df["commit_id"].astype(str).isin(vi_cids).to_numpy()
        X_f = vstack([X_diff_pos[tr_pair_mask], -X_diff_pos[tr_pair_mask]]).tocsr()
        y_f = np.concatenate([np.ones(tr_pair_mask.sum()), np.zeros(tr_pair_mask.sum())])
        clf_f = LogisticRegression(C=best_c, fit_intercept=False, solver="liblinear", max_iter=500, random_state=42).fit(X_f, y_f)
        s_vi = clf_f.decision_function(M_ptr["X_pair"][vi])
        oof_p[vi, 3] = 1.0 / (1.0 + np.exp(-np.clip(s_vi, -12.0, 12.0)))

    X_meta_both = np.vstack([oof_d, oof_p])
    y_meta_both = np.concatenate([y_dtr, y_ptr])
    sw_meta_both = np.concatenate([sw_dtr * (1.0 / len(y_dtr)) * len(y_meta_both) * 0.5, np.ones(len(y_ptr)) * (len(y_meta_both) * 0.5 / len(y_ptr))])
    meta_b = LogisticRegression(C=0.3, random_state=42).fit(X_meta_both, y_meta_both, sample_weight=sw_meta_both)
    meta_oof_b = meta_b.predict_proba(X_meta_both)[:, 1]
    best_thr_b, best_obj_b = 0.50, -1.0
    for th in np.linspace(0.42, 0.56, 29):
        pred = (meta_oof_b >= th).astype(int)
        obj = 0.65 * f1_score(y_meta_both, pred, average="macro") + 0.35 * f1_score(y_meta_both, pred, pos_label=1)
        if obj > best_obj_b:
            best_obj_b, best_thr_b = obj, float(round(th, 3))

    p_m4b_dva = meta_b.predict_proba(comp_dva)[:, 1]
    p_m4b_pva = meta_b.predict_proba(comp_pva)[:, 1]
    experiments["M4b_CrossDomain_Calibrated_Meta"] = {
        "train_time_s": round(m2a_t + m2b_t + m3_t + m4a_t + (time.perf_counter() - t0b), 2),
        "meta_coefs": [round(float(x), 4) for x in meta_b.coef_[0]],
        "devign_val": full_metrics(y_dva, p_m4b_dva, best_thr_b),
        "devign_val_singleton": full_metrics(y_dva[dva_sing_mask], p_m4b_dva[dva_sing_mask], best_thr_b),
        "primevul_val": full_metrics(y_pva, p_m4b_pva, best_thr_b),
        "primevul_val_pair_pref_acc": round(float(np.mean(p_m4b_pva[v_pairs_va_idx] > p_m4b_pva[f_pairs_va_idx])), 4),
    }

    print("\n=== VALIDATION COMPARISON SUMMARY ===")
    for k, v in experiments.items():
        dv, pv = v["devign_val"], v["primevul_val"]
        print(f"  {k:32s} | DevVal: Acc={dv['accuracy']} AUC={dv['roc_auc']} F1={dv['insecure_f1']} | PVVal: Acc={pv['accuracy']} AUC={pv['roc_auc']} | PairAcc={v['primevul_val_pair_pref_acc']}", flush=True)

    # =========================================================================
    # Select Best Candidate on Validation Generalization ONLY (balanced cross-domain score)
    # =========================================================================
    def val_sel_score(entry: dict) -> float:
        return (
            0.35 * entry["devign_val"]["roc_auc"]
            + 0.30 * entry["primevul_val"]["roc_auc"]
            + 0.20 * entry["primevul_val_pair_pref_acc"]
            + 0.15 * entry["devign_val"]["macro_f1"]
        )

    best_name = max(experiments.keys(), key=lambda k: val_sel_score(experiments[k]))
    print(f"\nSelected best model by validation generalization: {best_name} (score={val_sel_score(experiments[best_name]):.4f})", flush=True)

    # Assemble & save v2.2.0-rc1 artifact cleanly
    cand_model = ForgeFlowSlicePairModelV22(threshold=best_thr_b if best_name == "M4b_CrossDomain_Calibrated_Meta" else best_thr_a)
    cand_model.v_slice_txt = v_stxt
    cand_model.v_slice_tags = v_stag
    cand_model.v_skel = v_skel
    cand_model.v_sub = v_sub
    cand_model.sc_slice_std = sc_slice_std
    cand_model.sc_pair_std = sc_pair_std
    cand_model.clf_slice_lr = clf_sl_lr
    cand_model.clf_slice_hgb = clf_sl_hgb
    cand_model.clf_slice_cnb = clf_sl_cnb
    cand_model.pair_delta_lr = pair_delta_lr
    cand_model.meta_lr = meta_b if best_name == "M4b_CrossDomain_Calibrated_Meta" else meta_a
    if best_name == "M3_Pair_Contrastive_Delta":
        cand_model.direct_expert = "pair_delta"
        cand_model.threshold = 0.50
    elif best_name == "M2a_Slice_Lexical_LR":
        cand_model.direct_expert = "slice_lr"
        cand_model.threshold = 0.50
    elif best_name == "M2b_Slice_Relational_HGB":
        cand_model.direct_expert = "slice_hgb"
        cand_model.threshold = 0.50
    elif best_name == "M2c_Slice_HighConf_CommitLe5":
        cand_model.clf_slice_lr = clf_hc_lr
        cand_model.direct_expert = "slice_lr"
        cand_model.threshold = 0.50

    CAND22_DIR.mkdir(parents=True, exist_ok=True)
    joblib.dump(cand_model, CAND22_DIR / "code_risk_pipeline.joblib", compress=3)

    # =========================================================================
    # FINAL UNTOUCHED EVALUATION (ONCE ONLY on selected winner + existing baselines)
    # =========================================================================
    print("[Step 5/5] Running single final evaluation on independent holdout test sets...", flush=True)
    pv_hold = pd.read_parquet(V21_DATA / "independent_primevul_test.parquet")
    dev_test = pd.read_parquet(GROUP_DIR / "test.parquet")

    t_inf0 = time.perf_counter()
    hold_feat = cand_model._featurize_batch(pv_hold["func"].tolist())
    hold_probs, _ = cand_model._predict_from_features(hold_feat)
    p_hold_v22 = hold_probs[:, 1]
    hold_infer_ms = (time.perf_counter() - t_inf0) * 1000.0 / len(pv_hold)
    s_hold_pair = cand_model.pair_delta_lr.decision_function(hold_feat["X_pair"])

    dtest_feat = cand_model._featurize_batch(dev_test["func"].tolist())
    dtest_probs, _ = cand_model._predict_from_features(dtest_feat)
    p_dtest_v22 = dtest_probs[:, 1]

    # Pairwise preference accuracy on untouched holdout pairs (commits with both 0 and 1)
    pv_hold_work = pv_hold.copy()
    pv_hold_work["p22"] = p_hold_v22
    pv_hold_work["pair_s"] = s_hold_pair
    hold_pair_hits = []
    for _, grp in pv_hold_work.groupby("commit_id"):
        if len(grp) == 2 and set(grp["target"].tolist()) == {0, 1}:
            sv = float(grp[grp["target"] == 1].iloc[0]["pair_s"])
            sf = float(grp[grp["target"] == 0].iloc[0]["pair_s"])
            hold_pair_hits.append(sv > sf)

    y_hold = pv_hold["target"].to_numpy(dtype=np.int32)
    y_dtest = dev_test["target"].to_numpy(dtype=np.int32)

    holdout_metrics = full_metrics(y_hold, p_hold_v22, cand_model.threshold)
    holdout_metrics["pair_pref_acc"] = round(float(np.mean(hold_pair_hits)), 4) if hold_pair_hits else None
    holdout_metrics["n_holdout_pairs"] = len(hold_pair_hits)
    holdout_metrics["infer_ms_per_func"] = round(hold_infer_ms, 2)
    repo_disj_mask = (~pv_hold["repo_seen_in_pv_train_val"].to_numpy(dtype=bool))
    holdout_metrics["repo_disjoint_slice"] = full_metrics(y_hold[repo_disj_mask], p_hold_v22[repo_disj_mask], cand_model.threshold)
    cpp_mask = pv_hold["is_cpp_ext"].to_numpy(dtype=bool)
    holdout_metrics["cpp_slice"] = full_metrics(y_hold[cpp_mask], p_hold_v22[cpp_mask], cand_model.threshold)

    devtest_metrics = full_metrics(y_dtest, p_dtest_v22, cand_model.threshold)

    # Single-sample latency + explain check
    expl_sample = cand_model.explain_single("void f(char *d, const char *s) { strcpy(d, s); }", model_version="2.2.0-rc1")

    metadata = {
        "model_name": "Tree-sitter Sink-Anchored Program Slicing + Pair-Contrastive Risk Estimator",
        "model_version": "2.2.0-rc1",
        "selected_candidate": best_name,
        "status": "candidate_pending_approval",
        "supported_language": "C / C++",
        "decision_threshold": round(float(cand_model.threshold), 3),
        "validation_summary": experiments[best_name],
        "independent_primevul_test_metrics": holdout_metrics,
        "devign_group_isolated_test_metrics": devtest_metrics,
        "trained_at": datetime.now(timezone.utc).isoformat(),
    }
    (CAND22_DIR / "model_metadata.json").write_text(json.dumps(metadata, indent=2), encoding="utf-8")

    full_report = {
        "total_pipeline_seconds": round(time.perf_counter() - t_start, 2),
        "validation_experiments": experiments,
        "selected_candidate": best_name,
        "independent_primevul_holdout": holdout_metrics,
        "devign_group_isolated_test": devtest_metrics,
        "explain_single_smoke": expl_sample,
        "artifact_size_bytes": (CAND22_DIR / "code_risk_pipeline.joblib").stat().st_size,
    }
    (V22_REPORTS / "v22_experiment_report.json").write_text(json.dumps(full_report, indent=2), encoding="utf-8")
    print("\n=== FINAL UNTOUCHED HOLDOUT RESULTS (v2.2.0-rc1) ===")
    print("PrimeVul Holdout:", json.dumps(holdout_metrics))
    print("Devign Group-Isolated Test:", json.dumps(devtest_metrics))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

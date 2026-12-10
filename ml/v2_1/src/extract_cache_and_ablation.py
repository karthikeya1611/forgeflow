"""Phase 1/5/6 Runner: Cache Tree-sitter AST/CFG/DFG features, run Pair Delta audit & Model Ablation.

Strict isolation:
  - Uses ONLY Devign group_isolated/{train,validation} and PrimeVul {train,valid}_pilot.
  - NEVER loads or evaluates on independent_primevul_test.parquet or group_isolated/test.parquet.
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from scipy.sparse import csr_matrix, hstack
from sklearn.base import clone
from sklearn.ensemble import ExtraTreesClassifier, HistGradientBoostingClassifier
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    accuracy_score,
    average_precision_score,
    brier_score_loss,
    f1_score,
    log_loss,
    precision_score,
    recall_score,
    roc_auc_score,
)
from sklearn.model_selection import StratifiedGroupKFold
from sklearn.naive_bayes import ComplementNB
from sklearn.preprocessing import MaxAbsScaler, MinMaxScaler, StandardScaler
from sklearn.svm import LinearSVC
from sklearn.calibration import CalibratedClassifierCV

REPO_ROOT = Path(r"c:\Users\laksh\OneDrive\ドキュメント\Desktop\forgeflow")
sys.path.insert(0, str(REPO_ROOT / "ml" / "src"))
sys.path.insert(0, str(REPO_ROOT / "ml" / "v2_1" / "src"))

from ast_cfg_dfg import AST_CFG_DFG_FEATURE_NAMES, analyze_function_ast_cfg_dfg  # noqa: E402
from features_v2 import CSecurityStructuralExtractor, c_syntax_skeleton, split_c_subtokens  # noqa: E402

GROUP_DIR = REPO_ROOT / "ml" / "data" / "processed" / "group_isolated"
V21_DATA = REPO_ROOT / "ml" / "v2_1" / "data"
V21_REPORTS = REPO_ROOT / "ml" / "v2_1" / "reports"
CACHE_PATH = V21_DATA / "parsed_train_val_cache.joblib"


def calc_metrics(y_true: np.ndarray, y_prob: np.ndarray, thr: float = 0.50) -> dict:
    p = np.clip(y_prob, 1e-6, 1.0 - 1e-6)
    yp = (p >= thr).astype(int)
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
    }


def make_commit_weights(y: np.ndarray, cids: np.ndarray, alpha: float = 1.0, quality_mult: np.ndarray | None = None) -> np.ndarray:
    counts = pd.Series(cids).map(pd.Series(cids).value_counts()).to_numpy()
    raw_w = 1.0 / np.power(counts, alpha) if alpha > 0 else np.ones(len(y), dtype=np.float64)
    if quality_mult is not None:
        raw_w = raw_w * quality_mult
    w = np.empty_like(raw_w, dtype=np.float64)
    for cls in (0, 1):
        m = y == cls
        if m.any():
            w[m] = raw_w[m] * (len(y) / 2.0) / raw_w[m].sum()
    return w


def extract_ast_batch(codes: list[str], label: str):
    t0 = time.perf_counter()
    vecs = []
    diags = []
    toks = []
    for c in codes:
        v, d, tk = analyze_function_ast_cfg_dfg(c)
        vecs.append(v)
        diags.append(d)
        toks.append(" ".join(tk))
    dt = time.perf_counter() - t0
    err_rate = sum(1 for d in diags if d["parse_has_error"]) / max(len(diags), 1)
    print(f"AST+CFG+DFG extracted {label} ({len(codes)} rows) in {dt:.2f}s | parse_err_rate={err_rate:.4f}", flush=True)
    return np.asarray(vecs, dtype=np.float32), diags, toks


def build_or_load_cache():
    if CACHE_PATH.is_file():
        print("Loading cached parsed AST/CFG/DFG + lexical features...", flush=True)
        return joblib.load(CACHE_PATH)

    dev_tr = pd.read_parquet(GROUP_DIR / "train.parquet")
    dev_va = pd.read_parquet(GROUP_DIR / "validation.parquet")
    pv_tr = pd.read_parquet(V21_DATA / "primevul_train_pilot.parquet")
    pv_va = pd.read_parquet(V21_DATA / "primevul_valid_pilot.parquet")

    d_tr_ast, d_tr_diag, d_tr_atok = extract_ast_batch(dev_tr["func"].astype(str).tolist(), "devign_train")
    d_va_ast, d_va_diag, d_va_atok = extract_ast_batch(dev_va["func"].astype(str).tolist(), "devign_val")
    p_tr_ast, p_tr_diag, p_tr_atok = extract_ast_batch(pv_tr["func"].astype(str).tolist(), "primevul_train_pilot")
    p_va_ast, p_va_diag, p_va_atok = extract_ast_batch(pv_va["func"].astype(str).tolist(), "primevul_valid_pilot")

    # Also compute skeleton & semantic subtokens + legacy v2 Struct62 for clean head-to-head ablation
    t0 = time.perf_counter()
    d_tr_skel = [c_syntax_skeleton(c) for c in dev_tr["func"].astype(str)]
    d_va_skel = [c_syntax_skeleton(c) for c in dev_va["func"].astype(str)]
    p_tr_skel = [c_syntax_skeleton(c) for c in pv_tr["func"].astype(str)]
    p_va_skel = [c_syntax_skeleton(c) for c in pv_va["func"].astype(str)]

    d_tr_sub = [split_c_subtokens(c) for c in dev_tr["func"].astype(str)]
    d_va_sub = [split_c_subtokens(c) for c in dev_va["func"].astype(str)]
    p_tr_sub = [split_c_subtokens(c) for c in pv_tr["func"].astype(str)]
    p_va_sub = [split_c_subtokens(c) for c in pv_va["func"].astype(str)]

    s62 = CSecurityStructuralExtractor()
    d_tr_s62 = s62.transform(dev_tr["func"].astype(str).tolist())
    d_va_s62 = s62.transform(dev_va["func"].astype(str).tolist())
    p_tr_s62 = s62.transform(pv_tr["func"].astype(str).tolist())
    p_va_s62 = s62.transform(pv_va["func"].astype(str).tolist())
    print(f"Extracted legacy lexical/struct62 comparisons in {time.perf_counter()-t0:.2f}s", flush=True)

    cache = {
        "dev_tr_df": dev_tr[["id", "project", "commit_id", "target"]],
        "dev_va_df": dev_va[["id", "project", "commit_id", "target"]],
        "pv_tr_df": pv_tr[["id", "project", "commit_id", "target", "cwe", "cve"]],
        "pv_va_df": pv_va[["id", "project", "commit_id", "target", "cwe", "cve"]],
        "d_tr_raw": dev_tr["func"].astype(str).tolist(),
        "d_va_raw": dev_va["func"].astype(str).tolist(),
        "d_tr_ast": d_tr_ast, "d_va_ast": d_va_ast,
        "p_tr_ast": p_tr_ast, "p_va_ast": p_va_ast,
        "d_tr_atok": d_tr_atok, "d_va_atok": d_va_atok,
        "p_tr_atok": p_tr_atok, "p_va_atok": p_va_atok,
        "d_tr_skel": d_tr_skel, "d_va_skel": d_va_skel,
        "p_tr_skel": p_tr_skel, "p_va_skel": p_va_skel,
        "d_tr_sub": d_tr_sub, "d_va_sub": d_va_sub,
        "p_tr_sub": p_tr_sub, "p_va_sub": p_va_sub,
        "d_tr_s62": d_tr_s62, "d_va_s62": d_va_s62,
        "p_tr_s62": p_tr_s62, "p_va_s62": p_va_s62,
        "parse_rates": {
            "devign_train_err_rate": round(sum(1 for x in d_tr_diag if x["parse_has_error"]) / len(d_tr_diag), 4),
            "devign_val_err_rate": round(sum(1 for x in d_va_diag if x["parse_has_error"]) / len(d_va_diag), 4),
            "primevul_train_err_rate": round(sum(1 for x in p_tr_diag if x["parse_has_error"]) / len(p_tr_diag), 4),
            "primevul_val_err_rate": round(sum(1 for x in p_va_diag if x["parse_has_error"]) / len(p_va_diag), 4),
        },
    }
    joblib.dump(cache, CACHE_PATH, compress=2)
    return cache


def analyze_primevul_pairs(pv_df: pd.DataFrame, pv_ast: np.ndarray) -> dict:
    """Phase 5: Measure how AST/CFG/DFG features shift between paired pre-fix (1) and post-fix (0) commits."""
    idx_map = {n: i for i, n in enumerate(AST_CFG_DFG_FEATURE_NAMES)}
    track_cols = [
        "log_aborting_guards", "log_non_aborting_checks", "log_guarded_ptr_derefs",
        "log_unguarded_ptr_derefs", "log_guarded_array_access", "log_unguarded_array_access",
        "log_guarded_copy_sink", "log_unguarded_copy_sink", "log_strict_lt_gt_cmps",
        "log_inclusive_le_ge_cmps", "log_ast_nodes", "log_if_count", "log_null_return_diff",
    ]
    deltas = {c: [] for c in track_cols if c in idx_map}
    pair_count = 0
    for cid, grp in pv_df.groupby("commit_id"):
        pos_idx = grp.index[grp["target"] == 1].tolist()
        neg_idx = grp.index[grp["target"] == 0].tolist()
        if len(pos_idx) == 1 and len(neg_idx) == 1:
            pair_count += 1
            vp = pv_ast[pos_idx[0]]
            vn = pv_ast[neg_idx[0]]
            for c in deltas:
                # post_fix(0) - pre_fix(1)
                deltas[c].append(float(vn[idx_map[c]] - vp[idx_map[c]]))
    summary = {"verified_1v1_pairs_analyzed": pair_count, "post_minus_pre_means": {}}
    for c, vals in deltas.items():
        arr = np.asarray(vals)
        summary["post_minus_pre_means"][c] = {
            "mean_delta": round(float(arr.mean()), 4),
            "pct_increased_in_fix": round(float((arr > 1e-6).mean()), 4),
            "pct_decreased_in_fix": round(float((arr < -1e-6).mean()), 4),
        }
    return summary


def eval_dense_or_sparse(clf_fn, X_tr, y_tr, g_tr, sw, X_va_dev, y_va_dev, X_va_pv=None, y_va_pv=None, use_sw=True):
    sgkf = StratifiedGroupKFold(n_splits=5)
    oof = np.zeros(len(y_tr), dtype=np.float32)
    for ti, vi in sgkf.split(X_tr, y_tr, g_tr):
        clf = clf_fn()
        if use_sw and sw is not None:
            clf.fit(X_tr[ti], y_tr[ti], sample_weight=sw[ti])
        else:
            clf.fit(X_tr[ti], y_tr[ti])
        oof[vi] = clf.predict_proba(X_tr[vi])[:, 1]
    full = clf_fn()
    t0 = time.perf_counter()
    if use_sw and sw is not None:
        full.fit(X_tr, y_tr, sample_weight=sw)
    else:
        full.fit(X_tr, y_tr)
    fit_s = round(time.perf_counter() - t0, 2)
    p_dev = full.predict_proba(X_va_dev)[:, 1]
    out = {"fit_sec": fit_s, "cv5": calc_metrics(y_tr, oof, 0.5), "devign_val": calc_metrics(y_va_dev, p_dev, 0.5)}
    if X_va_pv is not None:
        p_pv = full.predict_proba(X_va_pv)[:, 1]
        out["primevul_val"] = calc_metrics(y_va_pv, p_pv, 0.5)
    return out, oof, p_dev, (full.predict_proba(X_va_pv)[:, 1] if X_va_pv is not None else None)


def main() -> int:
    V21_REPORTS.mkdir(parents=True, exist_ok=True)
    d = build_or_load_cache()

    y_d_tr = d["dev_tr_df"]["target"].to_numpy(dtype=int)
    g_d_tr = d["dev_tr_df"]["commit_id"].astype(str).to_numpy()
    y_d_va = d["dev_va_df"]["target"].to_numpy(dtype=int)
    y_p_tr = d["pv_tr_df"]["target"].to_numpy(dtype=int)
    g_p_tr = d["pv_tr_df"]["commit_id"].astype(str).to_numpy()
    y_p_va = d["pv_va_df"]["target"].to_numpy(dtype=int)

    # Phase 5: Pre/Post-fix delta audit on PrimeVul
    pair_audit = analyze_primevul_pairs(d["pv_tr_df"].reset_index(drop=True), d["p_tr_ast"])
    print("Phase 5 PrimeVul Pair Delta Audit:\n", json.dumps(pair_audit, indent=2), flush=True)

    # Phase 1.2 Quality weights: downweight trivial <12-token stubs inside multi-function commits & parse-error fragments softly (0.25x) instead of deleting!
    idx_ast_nodes = AST_CFG_DFG_FEATURE_NAMES.index("log_ast_nodes")
    idx_parse_err = AST_CFG_DFG_FEATURE_NAMES.index("parse_has_error")
    csize_tr = d["dev_tr_df"]["commit_id"].map(d["dev_tr_df"]["commit_id"].value_counts()).to_numpy()
    q_mult = np.where((d["d_tr_ast"][:, idx_ast_nodes] < np.log1p(20)) & (csize_tr >= 2), 0.25, 1.0)
    q_mult = np.where(d["d_tr_ast"][:, idx_parse_err] > 0.5, q_mult * 0.7, q_mult)

    sw_eq = make_commit_weights(y_d_tr, g_d_tr, alpha=1.0)
    sw_eq_qual = make_commit_weights(y_d_tr, g_d_tr, alpha=1.0, quality_mult=q_mult)

    print("Vectorizing text & AST-path features...", flush=True)
    t_v = time.perf_counter()
    v_raw = TfidfVectorizer(ngram_range=(1, 2), max_features=25000, min_df=5, sublinear_tf=True, lowercase=False, dtype=np.float32)
    X_raw_tr = v_raw.fit_transform(d["d_tr_raw"])
    X_raw_va = v_raw.transform(d["d_va_raw"])
    X_raw_pv = v_raw.transform(pd.read_parquet(V21_DATA / "primevul_valid_pilot.parquet")["func"].astype(str).tolist())

    v_skel = TfidfVectorizer(ngram_range=(1, 3), max_features=12000, min_df=5, sublinear_tf=True, lowercase=False, token_pattern=r"[^\s]+", dtype=np.float32)
    X_sk_tr = v_skel.fit_transform(d["d_tr_skel"])
    X_sk_va = v_skel.transform(d["d_va_skel"])
    X_sk_pv = v_skel.transform(d["p_va_skel"])

    v_sub = TfidfVectorizer(ngram_range=(1, 2), max_features=25000, min_df=8, sublinear_tf=True, lowercase=False, token_pattern=r"[^\s]+", dtype=np.float32)
    X_sb_tr = v_sub.fit_transform(d["d_tr_sub"])
    X_sb_va = v_sub.transform(d["d_va_sub"])
    X_sb_pv = v_sub.transform(d["p_va_sub"])

    v_atok = TfidfVectorizer(ngram_range=(1, 3), max_features=6000, min_df=5, sublinear_tf=True, lowercase=False, token_pattern=r"[^\s]+", dtype=np.float32)
    X_at_tr = v_atok.fit_transform(d["d_tr_atok"])
    X_at_va = v_atok.transform(d["d_va_atok"])
    X_at_pv = v_atok.transform(d["p_va_atok"])
    print(f"Vectorized in {time.perf_counter()-t_v:.2f}s", flush=True)

    sc_ast_std = StandardScaler().fit(d["d_tr_ast"])
    X_ast_std_tr = sc_ast_std.transform(d["d_tr_ast"])
    X_ast_std_va = sc_ast_std.transform(d["d_va_ast"])
    X_ast_std_pv = sc_ast_std.transform(d["p_va_ast"])

    sc_ast_max = MaxAbsScaler().fit(d["d_tr_ast"])
    X_ast_max_tr = sc_ast_max.transform(d["d_tr_ast"])
    X_ast_max_va = sc_ast_max.transform(d["d_va_ast"])
    X_ast_max_pv = sc_ast_max.transform(d["p_va_ast"])

    sc_ast_mm = MinMaxScaler().fit(d["d_tr_ast"])
    X_ast_mm_tr = csr_matrix(np.clip(sc_ast_mm.transform(d["d_tr_ast"]), 0, 1) * 0.5)
    X_ast_mm_va = csr_matrix(np.clip(sc_ast_mm.transform(d["d_va_ast"]), 0, 1) * 0.5)
    X_ast_mm_pv = csr_matrix(np.clip(sc_ast_mm.transform(d["p_va_ast"]), 0, 1) * 0.5)

    # Feature subsets for explicit Phase 6 ablation:
    # AST-only (cols 0..39) vs AST+CFG+DFG (all 67 cols) vs Legacy Struct62
    X_ast_only_tr = d["d_tr_ast"][:, :40]
    X_ast_only_va = d["d_va_ast"][:, :40]
    X_ast_only_pv = d["p_va_ast"][:, :40]

    sc_s62 = StandardScaler().fit(d["d_tr_s62"])

    experiments = {}

    def save_ckpt():
        (V21_REPORTS / "phase5_6_ablation_and_models.json").write_text(
            json.dumps({"parse_rates": d["parse_rates"], "phase5_primevul_pair_deltas": pair_audit, "phase6_experiments": experiments}, indent=2),
            encoding="utf-8",
        )

    def log_exp(name, res):
        experiments[name] = res
        cv = res.get("cv5", res.get("cv5_combined"))
        dv = res["devign_val"]
        pv = res.get("primevul_val", {})
        print(
            f"[{name}] CV5 AUC={cv['roc_auc']} Acc={cv['accuracy']} | "
            f"DevVal AUC={dv['roc_auc']} Acc={dv['accuracy']} F1={dv['insecure_f1']} | "
            f"PVVal AUC={pv.get('roc_auc','-')} Acc={pv.get('accuracy','-')}",
            flush=True,
        )
        save_ckpt()

    # 1. Existing TF-IDF + LogisticRegression baseline (commit-equal weighted)
    res, _, _, _ = eval_dense_or_sparse(
        lambda: LogisticRegression(C=0.05, solver="liblinear", max_iter=500, random_state=42),
        X_raw_tr, y_d_tr, g_d_tr, sw_eq, X_raw_va, y_d_va, X_raw_pv, y_p_va,
    )
    log_exp("1_RawTFIDF_LR_commit_eq", res)

    # 2. Legacy Struct62 (HistGB) vs AST-only vs Full AST+CFG+DFG (HistGB + ET + LR)
    res, _, _, _ = eval_dense_or_sparse(
        lambda: HistGradientBoostingClassifier(max_iter=220, max_leaf_nodes=15, min_samples_leaf=60, l2_regularization=5.0, learning_rate=0.04, random_state=42),
        d["d_tr_s62"], y_d_tr, g_d_tr, sw_eq, d["d_va_s62"], y_d_va, d["p_va_s62"], y_p_va,
    )
    log_exp("2a_Legacy_RegexStruct62_HistGB_commit_eq", res)

    res, _, _, _ = eval_dense_or_sparse(
        lambda: HistGradientBoostingClassifier(max_iter=220, max_leaf_nodes=15, min_samples_leaf=60, l2_regularization=5.0, learning_rate=0.04, random_state=42),
        X_ast_only_tr, y_d_tr, g_d_tr, sw_eq, X_ast_only_va, y_d_va, X_ast_only_pv, y_p_va,
    )
    log_exp("2b_TreeSitter_AST_Only_HistGB_commit_eq", res)

    res, oof_hgb, p_dev_hgb, p_pv_hgb = eval_dense_or_sparse(
        lambda: HistGradientBoostingClassifier(max_iter=220, max_leaf_nodes=15, min_samples_leaf=60, l2_regularization=5.0, learning_rate=0.04, random_state=42),
        d["d_tr_ast"], y_d_tr, g_d_tr, sw_eq, d["d_va_ast"], y_d_va, d["p_va_ast"], y_p_va,
    )
    log_exp("3a_Full_AST_CFG_DFG_HistGB_commit_eq", res)

    res, oof_et, p_dev_et, p_pv_et = eval_dense_or_sparse(
        lambda: ExtraTreesClassifier(n_estimators=280, max_depth=14, min_samples_leaf=15, max_features="sqrt", n_jobs=-1, random_state=42),
        d["d_tr_ast"], y_d_tr, g_d_tr, sw_eq, d["d_va_ast"], y_d_va, d["p_va_ast"], y_p_va,
    )
    log_exp("3b_Full_AST_CFG_DFG_ExtraTrees_commit_eq", res)

    res, oof_lr_ast, p_dev_lr_ast, p_pv_lr_ast = eval_dense_or_sparse(
        lambda: LogisticRegression(C=0.2, solver="lbfgs", max_iter=500, random_state=42),
        X_ast_std_tr, y_d_tr, g_d_tr, sw_eq, X_ast_std_va, y_d_va, X_ast_std_pv, y_p_va,
    )
    log_exp("3c_Full_AST_CFG_DFG_LR_commit_eq", res)

    # Quality-weighted test (Phase 1.2) on Full AST+CFG+DFG HistGB
    res, _, _, _ = eval_dense_or_sparse(
        lambda: HistGradientBoostingClassifier(max_iter=220, max_leaf_nodes=15, min_samples_leaf=60, l2_regularization=5.0, learning_rate=0.04, random_state=42),
        d["d_tr_ast"], y_d_tr, g_d_tr, sw_eq_qual, d["d_va_ast"], y_d_va, d["p_va_ast"], y_p_va,
    )
    log_exp("3d_Full_AST_CFG_DFG_HistGB_commit_eq_plus_quality", res)

    # 4. Hybrid Sparse (AST-Path + Syntax-Skeleton + Subtokens + AST_CFG_DFG)
    X_hyb_tr = hstack([X_at_tr, X_sk_tr, X_sb_tr, csr_matrix(X_ast_max_tr * 0.40)]).tocsr()
    X_hyb_va = hstack([X_at_va, X_sk_va, X_sb_va, csr_matrix(X_ast_max_va * 0.40)]).tocsr()
    X_hyb_pv = hstack([X_at_pv, X_sk_pv, X_sb_pv, csr_matrix(X_ast_max_pv * 0.40)]).tocsr()

    res, oof_hyb_lr, p_dev_hyb_lr, p_pv_hyb_lr = eval_dense_or_sparse(
        lambda: LogisticRegression(C=0.03, solver="liblinear", max_iter=500, random_state=42),
        X_hyb_tr, y_d_tr, g_d_tr, sw_eq, X_hyb_va, y_d_va, X_hyb_pv, y_p_va,
    )
    log_exp("4a_Hybrid_ASTPath_Skel_Sub_DFG_LR_commit_eq", res)

    res, _, _, _ = eval_dense_or_sparse(
        lambda: CalibratedClassifierCV(LinearSVC(C=0.03, tol=1e-3, max_iter=800, random_state=42), cv=2, method="sigmoid"),
        X_hyb_tr, y_d_tr, g_d_tr, sw_eq, X_hyb_va, y_d_va, X_hyb_pv, y_p_va,
    )
    log_exp("4b_Hybrid_CalibratedLinearSVC_commit_eq", res)

    X_nb_tr = hstack([X_at_tr, X_sk_tr, X_sb_tr, X_ast_mm_tr]).tocsr()
    X_nb_va = hstack([X_at_va, X_sk_va, X_sb_va, X_ast_mm_va]).tocsr()
    X_nb_pv = hstack([X_at_pv, X_sk_pv, X_sb_pv, X_ast_mm_pv]).tocsr()

    res, oof_hyb_nb, p_dev_hyb_nb, p_pv_hyb_nb = eval_dense_or_sparse(
        lambda: ComplementNB(alpha=10.0, norm=False),
        X_nb_tr, y_d_tr, g_d_tr, sw_eq, X_nb_va, y_d_va, X_nb_pv, y_p_va,
    )
    log_exp("4c_Hybrid_ComplementNB_commit_eq", res)

    # 5. Calibrated 4-Learner Meta Ensemble (Devign Only)
    oof_stack = np.column_stack([oof_hyb_lr, oof_hyb_nb, oof_lr_ast, oof_hgb])
    dev_stack = np.column_stack([p_dev_hyb_lr, p_dev_hyb_nb, p_dev_lr_ast, p_dev_hgb])
    pv_stack = np.column_stack([p_pv_hyb_lr, p_pv_hyb_nb, p_pv_lr_ast, p_pv_hgb])
    sgkf = StratifiedGroupKFold(n_splits=5)
    meta_oof = np.zeros(len(y_d_tr), dtype=np.float32)
    for ti, vi in sgkf.split(oof_stack, y_d_tr, g_d_tr):
        m = LogisticRegression(C=0.2, random_state=42).fit(oof_stack[ti], y_d_tr[ti])
        meta_oof[vi] = m.predict_proba(oof_stack[vi])[:, 1]
    meta_full = LogisticRegression(C=0.2, random_state=42).fit(oof_stack, y_d_tr)
    log_exp("5a_DevignOnly_AST_CFG_DFG_Ensemble_MetaLR", {
        "cv5": calc_metrics(y_d_tr, meta_oof, 0.45),
        "devign_val": calc_metrics(y_d_va, meta_full.predict_proba(dev_stack)[:, 1], 0.45),
        "primevul_val": calc_metrics(y_p_va, meta_full.predict_proba(pv_stack)[:, 1], 0.45),
    })

    # 6. Phase 1.3 Pilot: Devign + PrimeVul Train Pilot Augmented Training!
    pv_tr_raw = pd.read_parquet(V21_DATA / "primevul_train_pilot.parquet")["func"].astype(str).tolist()
    pv_va_raw = pd.read_parquet(V21_DATA / "primevul_valid_pilot.parquet")["func"].astype(str).tolist()
    comb_tr_raw = d["d_tr_raw"] + pv_tr_raw
    comb_skel = d["d_tr_skel"] + d["p_tr_skel"]
    comb_sub = d["d_tr_sub"] + d["p_tr_sub"]
    comb_atok = d["d_tr_atok"] + d["p_tr_atok"]
    comb_ast = np.vstack([d["d_tr_ast"], d["p_tr_ast"]])
    y_comb = np.concatenate([y_d_tr, y_p_tr])
    g_comb = np.concatenate([g_d_tr, g_p_tr])
    sw_comb = make_commit_weights(y_comb, g_comb, alpha=1.0)

    v_sk_c = TfidfVectorizer(ngram_range=(1, 3), max_features=12000, min_df=5, sublinear_tf=True, lowercase=False, token_pattern=r"[^\s]+", dtype=np.float32).fit(comb_skel)
    v_sb_c = TfidfVectorizer(ngram_range=(1, 2), max_features=25000, min_df=8, sublinear_tf=True, lowercase=False, token_pattern=r"[^\s]+", dtype=np.float32).fit(comb_sub)
    v_at_c = TfidfVectorizer(ngram_range=(1, 3), max_features=6000, min_df=5, sublinear_tf=True, lowercase=False, token_pattern=r"[^\s]+", dtype=np.float32).fit(comb_atok)
    sc_std_c = StandardScaler().fit(comb_ast)
    sc_max_c = MaxAbsScaler().fit(comb_ast)
    sc_mm_c = MinMaxScaler().fit(comb_ast)

    def make_comb_mats(sk, sb, at, ast_arr):
        h_lr = hstack([v_at_c.transform(at), v_sk_c.transform(sk), v_sb_c.transform(sb), csr_matrix(sc_max_c.transform(ast_arr) * 0.40)]).tocsr()
        h_nb = hstack([v_at_c.transform(at), v_sk_c.transform(sk), v_sb_c.transform(sb), csr_matrix(np.clip(sc_mm_c.transform(ast_arr), 0, 1) * 0.5)]).tocsr()
        return h_lr, h_nb, sc_std_c.transform(ast_arr), ast_arr

    C_tr_lr, C_tr_nb, C_tr_std, C_tr_ast = make_comb_mats(comb_skel, comb_sub, comb_atok, comb_ast)
    D_va_lr, D_va_nb, D_va_std, D_va_ast = make_comb_mats(d["d_va_skel"], d["d_va_sub"], d["d_va_atok"], d["d_va_ast"])
    P_va_lr, P_va_nb, P_va_std, P_va_ast = make_comb_mats(d["p_va_skel"], d["p_va_sub"], d["p_va_atok"], d["p_va_ast"])

    oof_c_lr = np.zeros(len(y_comb), dtype=np.float32)
    oof_c_nb = np.zeros(len(y_comb), dtype=np.float32)
    oof_c_s = np.zeros(len(y_comb), dtype=np.float32)
    oof_c_h = np.zeros(len(y_comb), dtype=np.float32)
    for ti, vi in sgkf.split(C_tr_ast, y_comb, g_comb):
        oof_c_lr[vi] = LogisticRegression(C=0.03, solver="liblinear", max_iter=500, random_state=42).fit(C_tr_lr[ti], y_comb[ti], sample_weight=sw_comb[ti]).predict_proba(C_tr_lr[vi])[:, 1]
        oof_c_nb[vi] = ComplementNB(alpha=10.0, norm=False).fit(C_tr_nb[ti], y_comb[ti], sample_weight=sw_comb[ti]).predict_proba(C_tr_nb[vi])[:, 1]
        oof_c_s[vi] = LogisticRegression(C=0.2, solver="lbfgs", max_iter=500, random_state=42).fit(C_tr_std[ti], y_comb[ti], sample_weight=sw_comb[ti]).predict_proba(C_tr_std[vi])[:, 1]
        oof_c_h[vi] = HistGradientBoostingClassifier(max_iter=220, max_leaf_nodes=15, min_samples_leaf=60, l2_regularization=5.0, learning_rate=0.04, random_state=42).fit(C_tr_ast[ti], y_comb[ti], sample_weight=sw_comb[ti]).predict_proba(C_tr_ast[vi])[:, 1]

    m_c_lr = LogisticRegression(C=0.03, solver="liblinear", max_iter=500, random_state=42).fit(C_tr_lr, y_comb, sample_weight=sw_comb)
    m_c_nb = ComplementNB(alpha=10.0, norm=False).fit(C_tr_nb, y_comb, sample_weight=sw_comb)
    m_c_s = LogisticRegression(C=0.2, solver="lbfgs", max_iter=500, random_state=42).fit(C_tr_std, y_comb, sample_weight=sw_comb)
    m_c_h = HistGradientBoostingClassifier(max_iter=220, max_leaf_nodes=15, min_samples_leaf=60, l2_regularization=5.0, learning_rate=0.04, random_state=42).fit(C_tr_ast, y_comb, sample_weight=sw_comb)

    c_oof_stack = np.column_stack([oof_c_lr, oof_c_nb, oof_c_s, oof_c_h])
    c_meta_oof = np.zeros(len(y_comb), dtype=np.float32)
    for ti, vi in sgkf.split(c_oof_stack, y_comb, g_comb):
        c_meta_oof[vi] = LogisticRegression(C=0.2, random_state=42).fit(c_oof_stack[ti], y_comb[ti]).predict_proba(c_oof_stack[vi])[:, 1]
    c_meta_full = LogisticRegression(C=0.2, random_state=42).fit(c_oof_stack, y_comb)

    d_va_c_stack = np.column_stack([m_c_lr.predict_proba(D_va_lr)[:, 1], m_c_nb.predict_proba(D_va_nb)[:, 1], m_c_s.predict_proba(D_va_std)[:, 1], m_c_h.predict_proba(D_va_ast)[:, 1]])
    p_va_c_stack = np.column_stack([m_c_lr.predict_proba(P_va_lr)[:, 1], m_c_nb.predict_proba(P_va_nb)[:, 1], m_c_s.predict_proba(P_va_std)[:, 1], m_c_h.predict_proba(P_va_ast)[:, 1]])

    experiments["6_DevignPlusPrimeVulPilot_AST_CFG_DFG_MetaLR"] = {
        "cv5_combined": calc_metrics(y_comb, c_meta_oof, 0.45),
        "devign_val": calc_metrics(y_d_va, c_meta_full.predict_proba(d_va_c_stack)[:, 1], 0.45),
        "primevul_val": calc_metrics(y_p_va, c_meta_full.predict_proba(p_va_c_stack)[:, 1], 0.45),
    }

    # Print clean comparison table
    print("\n=== PHASE 6 ABLATION & MODEL COMPARISON ===", flush=True)
    for name, res in experiments.items():
        cv = res.get("cv5", res.get("cv5_combined"))
        dv = res["devign_val"]
        pv = res.get("primevul_val", {})
        print(
            f"[{name}] CV5 AUC={cv['roc_auc']} Acc={cv['accuracy']} | "
            f"DevVal AUC={dv['roc_auc']} Acc={dv['accuracy']} F1={dv['insecure_f1']} | "
            f"PVVal AUC={pv.get('roc_auc','-')} Acc={pv.get('accuracy','-')}",
            flush=True,
        )

    out = {
        "parse_rates": d["parse_rates"],
        "phase5_primevul_pair_deltas": pair_audit,
        "phase6_experiments": experiments,
    }
    (V21_REPORTS / "phase5_6_ablation_and_models.json").write_text(json.dumps(out, indent=2), encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

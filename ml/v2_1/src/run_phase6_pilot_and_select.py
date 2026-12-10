"""Complete Phase 6: Combined Struct62+AST+CFG+DFG Ensemble + Phase 1.3 PrimeVul Pilot Evaluation."""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from scipy.sparse import csr_matrix, hstack
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    accuracy_score,
    average_precision_score,
    brier_score_loss,
    f1_score,
    precision_score,
    recall_score,
    roc_auc_score,
)
from sklearn.model_selection import StratifiedGroupKFold
from sklearn.naive_bayes import ComplementNB
from sklearn.preprocessing import MaxAbsScaler, MinMaxScaler, StandardScaler

REPO_ROOT = Path(r"c:\Users\laksh\OneDrive\ドキュメント\Desktop\forgeflow")
sys.path.insert(0, str(REPO_ROOT / "ml" / "src"))
sys.path.insert(0, str(REPO_ROOT / "ml" / "v2_1" / "src"))

from ast_cfg_dfg import AST_CFG_DFG_FEATURE_NAMES  # noqa: E402

V21_DATA = REPO_ROOT / "ml" / "v2_1" / "data"
V21_REPORTS = REPO_ROOT / "ml" / "v2_1" / "reports"
CACHE_PATH = V21_DATA / "parsed_train_val_cache.joblib"
JSON_PATH = V21_REPORTS / "phase5_6_ablation_and_models.json"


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


def make_commit_weights(y: np.ndarray, cids: np.ndarray, alpha: float = 1.0, q_mult: np.ndarray | None = None) -> np.ndarray:
    counts = pd.Series(cids).map(pd.Series(cids).value_counts()).to_numpy()
    raw_w = 1.0 / np.power(counts, alpha) if alpha > 0 else np.ones(len(y), dtype=np.float64)
    if q_mult is not None:
        raw_w = raw_w * q_mult
    w = np.empty_like(raw_w, dtype=np.float64)
    for cls in (0, 1):
        m = y == cls
        if m.any():
            w[m] = raw_w[m] * (len(y) / 2.0) / raw_w[m].sum()
    return w


def run_4learner_meta(name: str, sk_tr, sb_tr, at_tr, dense_tr, y_tr, g_tr, sw, sk_dv, sb_dv, at_dv, dense_dv, y_dv, sk_pv, sb_pv, at_pv, dense_pv, y_pv):
    t0 = time.perf_counter()
    v_sk = TfidfVectorizer(ngram_range=(1, 3), max_features=12000, min_df=5, sublinear_tf=True, lowercase=False, token_pattern=r"[^\s]+", dtype=np.float32).fit(sk_tr)
    v_sb = TfidfVectorizer(ngram_range=(1, 2), max_features=25000, min_df=8, sublinear_tf=True, lowercase=False, token_pattern=r"[^\s]+", dtype=np.float32).fit(sb_tr)
    v_at = TfidfVectorizer(ngram_range=(1, 3), max_features=6000, min_df=5, sublinear_tf=True, lowercase=False, token_pattern=r"[^\s]+", dtype=np.float32).fit(at_tr)
    sc_std = StandardScaler().fit(dense_tr)
    sc_max = MaxAbsScaler().fit(dense_tr)
    sc_mm = MinMaxScaler().fit(dense_tr)

    def make_mats(sk, sb, at, dn):
        m_sk, m_sb, m_at = v_sk.transform(sk), v_sb.transform(sb), v_at.transform(at)
        h_lr = hstack([m_at, m_sk, m_sb, csr_matrix(sc_max.transform(dn) * 0.35)]).tocsr()
        h_nb = hstack([m_at, m_sk, m_sb, csr_matrix(np.clip(sc_mm.transform(dn), 0, 1) * 0.5)]).tocsr()
        return h_lr, h_nb, sc_std.transform(dn), dn

    X_tr_lr, X_tr_nb, X_tr_std, X_tr_d = make_mats(sk_tr, sb_tr, at_tr, dense_tr)
    X_dv_lr, X_dv_nb, X_dv_std, X_dv_d = make_mats(sk_dv, sb_dv, at_dv, dense_dv)
    X_pv_lr, X_pv_nb, X_pv_std, X_pv_d = make_mats(sk_pv, sb_pv, at_pv, dense_pv)

    sgkf = StratifiedGroupKFold(n_splits=5)
    oof = np.zeros((len(y_tr), 4), dtype=np.float32)
    for f, (ti, vi) in enumerate(sgkf.split(X_tr_d, y_tr, g_tr)):
        oof[vi, 0] = LogisticRegression(C=0.03, solver="liblinear", max_iter=400, random_state=42).fit(X_tr_lr[ti], y_tr[ti], sample_weight=sw[ti]).predict_proba(X_tr_lr[vi])[:, 1]
        oof[vi, 1] = ComplementNB(alpha=10.0, norm=False).fit(X_tr_nb[ti], y_tr[ti], sample_weight=sw[ti]).predict_proba(X_tr_nb[vi])[:, 1]
        oof[vi, 2] = LogisticRegression(C=0.2, solver="liblinear", max_iter=400, random_state=42).fit(X_tr_std[ti], y_tr[ti], sample_weight=sw[ti]).predict_proba(X_tr_std[vi])[:, 1]
        oof[vi, 3] = HistGradientBoostingClassifier(max_iter=180, max_leaf_nodes=15, min_samples_leaf=60, l2_regularization=5.0, learning_rate=0.05, random_state=42).fit(X_tr_d[ti], y_tr[ti], sample_weight=sw[ti]).predict_proba(X_tr_d[vi])[:, 1]
        print(f"  [{name}] fold {f+1}/5 done ({time.perf_counter()-t0:.1f}s)", flush=True)

    m1 = LogisticRegression(C=0.03, solver="liblinear", max_iter=400, random_state=42).fit(X_tr_lr, y_tr, sample_weight=sw)
    m2 = ComplementNB(alpha=10.0, norm=False).fit(X_tr_nb, y_tr, sample_weight=sw)
    m3 = LogisticRegression(C=0.2, solver="liblinear", max_iter=400, random_state=42).fit(X_tr_std, y_tr, sample_weight=sw)
    m4 = HistGradientBoostingClassifier(max_iter=180, max_leaf_nodes=15, min_samples_leaf=60, l2_regularization=5.0, learning_rate=0.05, random_state=42).fit(X_tr_d, y_tr, sample_weight=sw)

    meta_oof = np.zeros(len(y_tr), dtype=np.float32)
    for ti, vi in sgkf.split(oof, y_tr, g_tr):
        meta_oof[vi] = LogisticRegression(C=0.2, random_state=42).fit(oof[ti], y_tr[ti]).predict_proba(oof[vi])[:, 1]
    meta_full = LogisticRegression(C=0.2, random_state=42).fit(oof, y_tr)

    # Optimal threshold on OOF for Macro-F1 / Insecure-F1 balance
    best_thr, best_obj = 0.50, -1.0
    for thr in np.linspace(0.42, 0.54, 25):
        pred = (meta_oof >= thr).astype(int)
        obj = 0.6 * f1_score(y_tr, pred, average="macro") + 0.4 * f1_score(y_tr, pred, pos_label=1)
        if obj > best_obj:
            best_obj, best_thr = obj, float(round(thr, 3))

    dv_stack = np.column_stack([m1.predict_proba(X_dv_lr)[:, 1], m2.predict_proba(X_dv_nb)[:, 1], m3.predict_proba(X_dv_std)[:, 1], m4.predict_proba(X_dv_d)[:, 1]])
    pv_stack = np.column_stack([m1.predict_proba(X_pv_lr)[:, 1], m2.predict_proba(X_pv_nb)[:, 1], m3.predict_proba(X_pv_std)[:, 1], m4.predict_proba(X_pv_d)[:, 1]])

    p_dv = meta_full.predict_proba(dv_stack)[:, 1]
    p_pv = meta_full.predict_proba(pv_stack)[:, 1]

    res = {
        "elapsed_sec": round(time.perf_counter() - t0, 2),
        "best_thr_oof": best_thr,
        "meta_coefs": [round(float(c), 4) for c in meta_full.coef_[0]],
        "cv5": calc_metrics(y_tr, meta_oof, best_thr),
        "devign_val": calc_metrics(y_dv, p_dv, best_thr),
        "devign_val_at_0.45": calc_metrics(y_dv, p_dv, 0.45),
        "primevul_val": calc_metrics(y_pv, p_pv, best_thr),
        "primevul_val_at_0.50": calc_metrics(y_pv, p_pv, 0.50),
    }
    print(
        f"[{name}] thr={best_thr} | CV5 AUC={res['cv5']['roc_auc']} Acc={res['cv5']['accuracy']} | "
        f"DevVal AUC={res['devign_val']['roc_auc']} Acc={res['devign_val']['accuracy']} F1={res['devign_val']['insecure_f1']} | "
        f"PVVal AUC={res['primevul_val']['roc_auc']} Acc={res['primevul_val']['accuracy']}",
        flush=True,
    )
    return res


def main() -> int:
    d = joblib.load(CACHE_PATH)
    existing = json.loads(JSON_PATH.read_text(encoding="utf-8")) if JSON_PATH.is_file() else {}
    exps = existing.get("phase6_experiments", {})

    y_d_tr = d["dev_tr_df"]["target"].to_numpy(dtype=int)
    g_d_tr = d["dev_tr_df"]["commit_id"].astype(str).to_numpy()
    y_d_va = d["dev_va_df"]["target"].to_numpy(dtype=int)
    y_p_tr = d["pv_tr_df"]["target"].to_numpy(dtype=int)
    g_p_tr = d["pv_tr_df"]["commit_id"].astype(str).to_numpy()
    y_p_va = d["pv_va_df"]["target"].to_numpy(dtype=int)

    # Combined dense features: 62 RegexStruct + 67 Tree-sitter AST/CFG/DFG = 129 dims
    d_tr_129 = np.hstack([d["d_tr_s62"], d["d_tr_ast"]])
    d_va_129 = np.hstack([d["d_va_s62"], d["d_va_ast"]])
    p_tr_129 = np.hstack([d["p_tr_s62"], d["p_tr_ast"]])
    p_va_129 = np.hstack([d["p_va_s62"], d["p_va_ast"]])

    idx_ast_nodes = AST_CFG_DFG_FEATURE_NAMES.index("log_ast_nodes")
    idx_parse_err = AST_CFG_DFG_FEATURE_NAMES.index("parse_has_error")
    csize_d = d["dev_tr_df"]["commit_id"].map(d["dev_tr_df"]["commit_id"].value_counts()).to_numpy()
    q_d = np.where((d["d_tr_ast"][:, idx_ast_nodes] < np.log1p(20)) & (csize_d >= 2), 0.25, 1.0)
    q_d = np.where(d["d_tr_ast"][:, idx_parse_err] > 0.5, q_d * 0.7, q_d)
    sw_d = make_commit_weights(y_d_tr, g_d_tr, alpha=1.0, q_mult=q_d)

    # Exp 5b: Devign-Only Combined Struct62 + TreeSitter AST/CFG/DFG (129 dense + ASTPath/Skel/Sub)
    exps["5b_DevignOnly_Struct62_Plus_AST_CFG_DFG_MetaLR"] = run_4learner_meta(
        "5b_DevignOnly_Struct62_AST_CFG_DFG",
        d["d_tr_skel"], d["d_tr_sub"], d["d_tr_atok"], d_tr_129, y_d_tr, g_d_tr, sw_d,
        d["d_va_skel"], d["d_va_sub"], d["d_va_atok"], d_va_129, y_d_va,
        d["p_va_skel"], d["p_va_sub"], d["p_va_atok"], d_va_129 if False else p_va_129, y_p_va,
    )

    # Exp 6a: Phase 1.3 Pilot — Devign + PrimeVul Train Pilot Combined
    comb_sk = d["d_tr_skel"] + d["p_tr_skel"]
    comb_sb = d["d_tr_sub"] + d["p_tr_sub"]
    comb_at = d["d_tr_atok"] + d["p_tr_atok"]
    comb_129 = np.vstack([d_tr_129, p_tr_129])
    y_comb = np.concatenate([y_d_tr, y_p_tr])
    g_comb = np.concatenate([g_d_tr, g_p_tr])
    q_comb = np.concatenate([q_d, np.ones(len(y_p_tr), dtype=np.float64)])
    sw_comb = make_commit_weights(y_comb, g_comb, alpha=1.0, q_mult=q_comb)

    exps["6a_DevignPlusPrimeVulPilot_Struct62_Plus_AST_CFG_DFG_MetaLR"] = run_4learner_meta(
        "6a_DevignPlusPrimeVul_MetaLR",
        comb_sk, comb_sb, comb_at, comb_129, y_comb, g_comb, sw_comb,
        d["d_va_skel"], d["d_va_sub"], d["d_va_atok"], d_va_129, y_d_va,
        d["p_va_skel"], d["p_va_sub"], d["p_va_atok"], p_va_129, y_p_va,
    )

    # Exp 6b: Phase 1.3 Pilot — PrimeVul Pilot Only (7,152 clean CVE pairs)
    sw_pv = make_commit_weights(y_p_tr, g_p_tr, alpha=1.0)
    exps["6b_PrimeVulOnly_Struct62_Plus_AST_CFG_DFG_MetaLR"] = run_4learner_meta(
        "6b_PrimeVulOnly_MetaLR",
        d["p_tr_skel"], d["p_tr_sub"], d["p_tr_atok"], p_tr_129, y_p_tr, g_p_tr, sw_pv,
        d["d_va_skel"], d["d_va_sub"], d["d_va_atok"], d_va_129, y_d_va,
        d["p_va_skel"], d["p_va_sub"], d["p_va_atok"], p_va_129, y_p_va,
    )

    existing["phase6_experiments"] = exps
    JSON_PATH.write_text(json.dumps(existing, indent=2), encoding="utf-8")
    print("Updated phase5_6_ablation_and_models.json cleanly!", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

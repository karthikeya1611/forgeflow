"""Step 2 (Extended): Compare C feature representations under leakage-safe CV5 + Validation."""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.sparse import csr_matrix, hstack
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    accuracy_score,
    average_precision_score,
    f1_score,
    precision_score,
    recall_score,
    roc_auc_score,
)
from sklearn.model_selection import StratifiedGroupKFold
from sklearn.preprocessing import MaxAbsScaler

SRC_DIR = Path(__file__).resolve().parent
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

from features import CRiskStructuralFeatures
from features_v2 import (
    CSecurityStructuralExtractor,
    abstract_c_code,
    c_syntax_skeleton,
    split_c_subtokens,
)

ML_ROOT = SRC_DIR.parent
GROUP_DIR = ML_ROOT / "data" / "processed" / "group_isolated"
REPORTS_DIR = ML_ROOT / "reports"

CODE_TOKEN_PATTERN = (
    r"[A-Za-z_][A-Za-z0-9_]*|[0-9]+|->|::|==|!=|<=|>=|&&|\|\||"
    r"[{}()\[\];.,*&|+\-/%=<>!~^]"
)


def calc_metrics(y_true: np.ndarray, y_prob: np.ndarray, thr: float = 0.5) -> dict:
    y_pred = (y_prob >= thr).astype(int)
    return {
        "accuracy": round(float(accuracy_score(y_true, y_pred)), 4),
        "precision": round(float(precision_score(y_true, y_pred, pos_label=1, zero_division=0)), 4),
        "recall": round(float(recall_score(y_true, y_pred, pos_label=1, zero_division=0)), 4),
        "insecure_f1": round(float(f1_score(y_true, y_pred, pos_label=1, zero_division=0)), 4),
        "macro_f1": round(float(f1_score(y_true, y_pred, average="macro", zero_division=0)), 4),
        "roc_auc": round(float(roc_auc_score(y_true, y_prob)), 4),
        "pr_auc": round(float(average_precision_score(y_true, y_prob)), 4),
    }


def make_balanced_cluster_weights(y: np.ndarray, commit_ids: np.ndarray, alpha: float) -> np.ndarray:
    if alpha <= 0:
        pos_w = len(y) / (2.0 * (y == 1).sum())
        neg_w = len(y) / (2.0 * (y == 0).sum())
        return np.where(y == 1, pos_w, neg_w)
    counts = pd.Series(commit_ids).map(pd.Series(commit_ids).value_counts()).to_numpy()
    raw_w = 1.0 / np.power(counts, alpha)
    # Normalize separately per class so total positive weight == total negative weight
    w = np.empty_like(raw_w, dtype=np.float64)
    for cls in (0, 1):
        mask = y == cls
        w[mask] = raw_w[mask] * (len(y) / 2.0) / raw_w[mask].sum()
    return w


def eval_feature_set(X_tr, y_tr, g_tr, X_va, y_va, sw, C: float, solver: str = "liblinear") -> dict:
    sgkf = StratifiedGroupKFold(n_splits=5)
    oof = np.zeros(len(y_tr), dtype=np.float32)
    for ti, vi in sgkf.split(X_tr, y_tr, g_tr):
        clf = LogisticRegression(C=C, solver=solver, max_iter=600, random_state=42)
        clf.fit(X_tr[ti], y_tr[ti], sample_weight=sw[ti])
        oof[vi] = clf.predict_proba(X_tr[vi])[:, 1]
    clf = LogisticRegression(C=C, solver=solver, max_iter=600, random_state=42)
    clf.fit(X_tr, y_tr, sample_weight=sw)
    va_prob = clf.predict_proba(X_va)[:, 1]
    return {"cv5_sgkf": calc_metrics(y_tr, oof), "validation": calc_metrics(y_va, va_prob)}


def main() -> int:
    REPORTS_DIR.mkdir(parents=True, exist_ok=True)
    tr = pd.read_parquet(GROUP_DIR / "train.parquet")
    va = pd.read_parquet(GROUP_DIR / "validation.parquet")
    x_tr_raw = tr["func"].astype(str).tolist()
    y_tr = tr["target"].to_numpy(dtype=int)
    g_tr = tr["commit_id"].astype(str).to_numpy()
    x_va_raw = va["func"].astype(str).tolist()
    y_va = va["target"].to_numpy(dtype=int)

    timings = {}
    t = time.perf_counter()
    x_tr_abs = [abstract_c_code(s) for s in x_tr_raw]
    x_va_abs = [abstract_c_code(s) for s in x_va_raw]
    timings["abstract_c_sec"] = round(time.perf_counter() - t, 2)

    t = time.perf_counter()
    x_tr_skel = [c_syntax_skeleton(s) for s in x_tr_raw]
    x_va_skel = [c_syntax_skeleton(s) for s in x_va_raw]
    timings["ast_skeleton_sec"] = round(time.perf_counter() - t, 2)

    t = time.perf_counter()
    x_tr_sub = [split_c_subtokens(s) for s in x_tr_raw]
    x_va_sub = [split_c_subtokens(s) for s in x_va_raw]
    timings["subtoken_sec"] = round(time.perf_counter() - t, 2)

    t = time.perf_counter()
    v_raw = TfidfVectorizer(ngram_range=(1, 2), max_features=30000, min_df=5, sublinear_tf=True, lowercase=False, token_pattern=CODE_TOKEN_PATTERN, dtype=np.float32)
    Xtr_raw = v_raw.fit_transform(x_tr_raw)
    Xva_raw = v_raw.transform(x_va_raw)
    timings["vec_raw_sec"] = round(time.perf_counter() - t, 2)

    t = time.perf_counter()
    v_abs = TfidfVectorizer(ngram_range=(1, 3), max_features=30000, min_df=5, sublinear_tf=True, lowercase=False, token_pattern=r"[^\s]+", dtype=np.float32)
    Xtr_abs = v_abs.fit_transform(x_tr_abs)
    Xva_abs = v_abs.transform(x_va_abs)
    timings["vec_abs_sec"] = round(time.perf_counter() - t, 2)

    t = time.perf_counter()
    v_skel = TfidfVectorizer(ngram_range=(1, 3), max_features=30000, min_df=5, sublinear_tf=True, lowercase=False, token_pattern=r"[^\s]+", dtype=np.float32)
    Xtr_skel = v_skel.fit_transform(x_tr_skel)
    Xva_skel = v_skel.transform(x_va_skel)
    timings["vec_skel_sec"] = round(time.perf_counter() - t, 2)

    t = time.perf_counter()
    v_sub = TfidfVectorizer(ngram_range=(1, 2), max_features=30000, min_df=5, sublinear_tf=True, lowercase=False, token_pattern=r"[^\s]+", dtype=np.float32)
    Xtr_sub = v_sub.fit_transform(x_tr_sub)
    Xva_sub = v_sub.transform(x_va_sub)
    timings["vec_sub_sec"] = round(time.perf_counter() - t, 2)

    t = time.perf_counter()
    s62 = CSecurityStructuralExtractor()
    sc62 = MaxAbsScaler()
    Xtr_s62_d = sc62.fit_transform(s62.fit_transform(x_tr_raw))
    Xva_s62_d = sc62.transform(s62.transform(x_va_raw))
    Xtr_s62 = csr_matrix(Xtr_s62_d * 0.35)
    Xva_s62 = csr_matrix(Xva_s62_d * 0.35)
    timings["struct62_sec"] = round(time.perf_counter() - t, 2)
    print("Feature extraction timings (sec):", timings, flush=True)

    sw0 = make_balanced_cluster_weights(y_tr, g_tr, alpha=0.0)
    sw05 = make_balanced_cluster_weights(y_tr, g_tr, alpha=0.5)

    configs = [
        ("F1_raw_tok_1_2_alpha0", Xtr_raw, Xva_raw, sw0, 0.05, "liblinear"),
        ("F1_raw_tok_1_2_alpha0.5", Xtr_raw, Xva_raw, sw05, 0.05, "liblinear"),
        ("F2_abs_tok_1_3_alpha0", Xtr_abs, Xva_abs, sw0, 0.05, "liblinear"),
        ("F2_abs_tok_1_3_alpha0.5", Xtr_abs, Xva_abs, sw05, 0.05, "liblinear"),
        ("F2b_ast_skeleton_1_4_alpha0", Xtr_skel, Xva_skel, sw0, 0.05, "liblinear"),
        ("F2b_ast_skeleton_1_4_alpha0.5", Xtr_skel, Xva_skel, sw05, 0.05, "liblinear"),
        ("F2c_semantic_subtok_1_2_alpha0", Xtr_sub, Xva_sub, sw0, 0.05, "liblinear"),
        ("F2c_semantic_subtok_1_2_alpha0.5", Xtr_sub, Xva_sub, sw05, 0.05, "liblinear"),
        ("F5_c_security_struct62_alpha0", Xtr_s62_d, Xva_s62_d, sw0, 0.5, "lbfgs"),
        ("F5_c_security_struct62_alpha0.5", Xtr_s62_d, Xva_s62_d, sw05, 0.5, "lbfgs"),
        ("Combo_Skel_Sub_Struct62_alpha0", hstack([Xtr_skel, Xtr_sub, Xtr_s62]).tocsr(), hstack([Xva_skel, Xva_sub, Xva_s62]).tocsr(), sw0, 0.05, "liblinear"),
        ("Combo_Skel_Sub_Struct62_alpha0.5", hstack([Xtr_skel, Xtr_sub, Xtr_s62]).tocsr(), hstack([Xva_skel, Xva_sub, Xva_s62]).tocsr(), sw05, 0.05, "liblinear"),
        ("Combo_Raw_Abs_Skel_Sub_Struct62_alpha0.5", hstack([Xtr_raw, Xtr_abs, Xtr_skel, Xtr_sub, Xtr_s62]).tocsr(), hstack([Xva_raw, Xva_abs, Xva_skel, Xva_sub, Xva_s62]).tocsr(), sw05, 0.03, "liblinear"),
    ]

    experiments = []
    for name, Xtr, Xva, sw, C_val, solver_name in configs:
        res = eval_feature_set(Xtr, y_tr, g_tr, Xva, y_va, sw=sw, C=C_val, solver=solver_name)
        experiments.append({"name": name, "dim": int(Xtr.shape[1]), "C": C_val, **res})
        print(
            f"[{name}] dim={Xtr.shape[1]} | CV5 AUC={res['cv5_sgkf']['roc_auc']} Acc={res['cv5_sgkf']['accuracy']} "
            f"| Val AUC={res['validation']['roc_auc']} Acc={res['validation']['accuracy']} F1={res['validation']['insecure_f1']}",
            flush=True,
        )

    out = {"step": "Step 2 - Extended Feature Engineering", "timings_sec": timings, "experiments": experiments}
    (REPORTS_DIR / "stage3_step2_features_extended.json").write_text(json.dumps(out, indent=2), encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

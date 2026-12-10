"""Step 2: Systematic Feature Engineering Experiments on leakage-free group_isolated splits.

Compares individual feature groups and combinations using both:
  1. 5-fold StratifiedGroupKFold CV (grouped by commit_id) on group_isolated/train
  2. Holdout validation evaluation on group_isolated/validation
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.sparse import csr_matrix, hstack
from sklearn.decomposition import TruncatedSVD
from sklearn.ensemble import HistGradientBoostingClassifier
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
from sklearn.preprocessing import MaxAbsScaler, StandardScaler

SRC_DIR = Path(__file__).resolve().parent
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

from features import CRiskStructuralFeatures
from features_v2 import CSecurityStructuralExtractor, abstract_c_code

ML_ROOT = SRC_DIR.parent
GROUP_DIR = ML_ROOT / "data" / "processed" / "group_isolated"
REPORTS_DIR = ML_ROOT / "reports"

CODE_TOKEN_PATTERN = (
    r"[A-Za-z_][A-Za-z0-9_]*|[0-9]+|->|::|==|!=|<=|>=|&&|\|\||"
    r"[{}()\[\];.,*&|+\-/%=<>!~^]"
)


def calc_metrics(y_true: np.ndarray, y_prob: np.ndarray, threshold: float = 0.5) -> dict:
    y_pred = (y_prob >= threshold).astype(int)
    return {
        "accuracy": round(float(accuracy_score(y_true, y_pred)), 4),
        "precision": round(float(precision_score(y_true, y_pred, pos_label=1, zero_division=0)), 4),
        "recall": round(float(recall_score(y_true, y_pred, pos_label=1, zero_division=0)), 4),
        "insecure_f1": round(float(f1_score(y_true, y_pred, pos_label=1, zero_division=0)), 4),
        "macro_f1": round(float(f1_score(y_true, y_pred, average="macro", zero_division=0)), 4),
        "roc_auc": round(float(roc_auc_score(y_true, y_prob)), 4),
        "pr_auc": round(float(average_precision_score(y_true, y_prob)), 4),
    }


def eval_lr_feature_matrix(X_tr, y_tr, groups_tr, X_va, y_va, C: float = 0.05) -> dict:
    sgkf = StratifiedGroupKFold(n_splits=5)
    cv_oof = np.zeros(len(y_tr), dtype=np.float32)
    for ti, vi in sgkf.split(X_tr, y_tr, groups_tr):
        clf = LogisticRegression(C=C, class_weight="balanced", solver="liblinear", max_iter=500, random_state=42)
        clf.fit(X_tr[ti], y_tr[ti])
        cv_oof[vi] = clf.predict_proba(X_tr[vi])[:, 1]

    full_clf = LogisticRegression(C=C, class_weight="balanced", solver="liblinear", max_iter=500, random_state=42)
    full_clf.fit(X_tr, y_tr)
    va_prob = full_clf.predict_proba(X_va)[:, 1]
    return {
        "cv5_sgkf": calc_metrics(y_tr, cv_oof),
        "validation": calc_metrics(y_va, va_prob),
    }


def main() -> int:
    REPORTS_DIR.mkdir(parents=True, exist_ok=True)
    tr = pd.read_parquet(GROUP_DIR / "train.parquet")
    va = pd.read_parquet(GROUP_DIR / "validation.parquet")

    x_tr_raw = tr["func"].astype(str).tolist()
    y_tr = tr["target"].to_numpy(dtype=int)
    g_tr = tr["commit_id"].astype(str).to_numpy()
    x_va_raw = va["func"].astype(str).tolist()
    y_va = va["target"].to_numpy(dtype=int)

    t0 = time.perf_counter()
    x_tr_abs = [abstract_c_code(s) for s in x_tr_raw]
    x_va_abs = [abstract_c_code(s) for s in x_va_raw]
    abs_sec = time.perf_counter() - t0
    print(f"Abstracted {len(x_tr_raw) + len(x_va_raw)} C functions in {abs_sec:.2f}s", flush=True)

    # Extract each individual feature matrix once and measure timing
    timings = {"abstract_c_code_sec": round(abs_sec, 2)}

    t = time.perf_counter()
    vec_raw_tok = TfidfVectorizer(
        ngram_range=(1, 2), max_features=35000, min_df=5, sublinear_tf=True,
        lowercase=False, token_pattern=CODE_TOKEN_PATTERN, dtype=np.float32,
    )
    Xtr_raw_tok = vec_raw_tok.fit_transform(x_tr_raw)
    Xva_raw_tok = vec_raw_tok.transform(x_va_raw)
    timings["raw_token_tfidf_sec"] = round(time.perf_counter() - t, 2)

    t = time.perf_counter()
    vec_abs_tok = TfidfVectorizer(
        ngram_range=(1, 3), max_features=35000, min_df=5, sublinear_tf=True,
        lowercase=False, token_pattern=r"[^\s]+", dtype=np.float32,
    )
    Xtr_abs_tok = vec_abs_tok.fit_transform(x_tr_abs)
    Xva_abs_tok = vec_abs_tok.transform(x_va_abs)
    timings["abs_token_tfidf_sec"] = round(time.perf_counter() - t, 2)

    t = time.perf_counter()
    vec_abs_char = TfidfVectorizer(
        analyzer="char_wb", ngram_range=(3, 5), max_features=25000, min_df=10,
        sublinear_tf=True, lowercase=False, dtype=np.float32,
    )
    Xtr_abs_char = vec_abs_char.fit_transform(x_tr_abs)
    Xva_abs_char = vec_abs_char.transform(x_va_abs)
    timings["abs_char_tfidf_sec"] = round(time.perf_counter() - t, 2)

    t = time.perf_counter()
    s10 = CRiskStructuralFeatures()
    sc10 = MaxAbsScaler()
    Xtr_s10 = csr_matrix(sc10.fit_transform(s10.fit_transform(x_tr_raw)))
    Xva_s10 = csr_matrix(sc10.transform(s10.transform(x_va_raw)))
    timings["struct10_sec"] = round(time.perf_counter() - t, 2)

    t = time.perf_counter()
    s52 = CSecurityStructuralExtractor()
    sc52_std = StandardScaler()
    Xtr_s52_raw = s52.fit_transform(x_tr_raw)
    Xva_s52_raw = s52.transform(x_va_raw)
    Xtr_s52 = csr_matrix(sc52_std.fit_transform(Xtr_s52_raw) * 0.25)
    Xva_s52 = csr_matrix(sc52_std.transform(Xva_s52_raw) * 0.25)
    timings["struct52_sec"] = round(time.perf_counter() - t, 2)

    feature_sets = {
        "F1_raw_token_1_2": (Xtr_raw_tok, Xva_raw_tok, 0.05),
        "F2_abs_syntax_token_1_3": (Xtr_abs_tok, Xva_abs_tok, 0.05),
        "F3_abs_char_3_5": (Xtr_abs_char, Xva_abs_char, 0.05),
        "F4_v120_struct10": (Xtr_s10, Xva_s10, 0.5),
        "F5_c_security_struct52": (Xtr_s52, Xva_s52, 0.1),
        "F2_plus_F5": (hstack([Xtr_abs_tok, Xtr_s52]).tocsr(), hstack([Xva_abs_tok, Xva_s52]).tocsr(), 0.05),
        "F1_plus_F5": (hstack([Xtr_raw_tok, Xtr_s52]).tocsr(), hstack([Xva_raw_tok, Xva_s52]).tocsr(), 0.05),
        "F1_plus_F2_plus_F5": (
            hstack([Xtr_raw_tok, Xtr_abs_tok, Xtr_s52]).tocsr(),
            hstack([Xva_raw_tok, Xva_va := Xva_abs_tok, Xva_s52]).tocsr(),
            0.03,
        ),
        "F2_plus_F3_plus_F5": (
            hstack([Xtr_abs_tok, Xtr_abs_char, Xtr_s52]).tocsr(),
            hstack([Xva_abs_tok, Xva_abs_char, Xva_s52]).tocsr(),
            0.05,
        ),
        "ALL_F1_F2_F3_F5": (
            hstack([Xtr_raw_tok, Xtr_abs_tok, Xtr_abs_char, Xtr_s52]).tocsr(),
            hstack([Xva_raw_tok, Xva_abs_tok, Xva_abs_char, Xva_s52]).tocsr(),
            0.03,
        ),
    }

    experiments = []
    for name, (Xtr, Xva, C_val) in feature_sets.items():
        res = eval_lr_feature_matrix(Xtr, y_tr, g_tr, Xva, y_va, C=C_val)
        entry = {
            "feature_set": name,
            "model": f"LogisticRegression(C={C_val}, balanced)",
            "dim": int(Xtr.shape[1]),
            **res,
        }
        experiments.append(entry)
        print(
            f"[{name}] dim={Xtr.shape[1]} | CV5 AUC={res['cv5_sgkf']['roc_auc']} Acc={res['cv5_sgkf']['accuracy']} "
            f"| Val AUC={res['validation']['roc_auc']} Acc={res['validation']['accuracy']} F1={res['validation']['insecure_f1']}",
            flush=True,
        )

    # Also test non-linear density on F5 + SVD(F2_abs) to check if feature interactions exist
    t = time.perf_counter()
    svd_abs = TruncatedSVD(n_components=64, random_state=42)
    Xtr_svd = svd_abs.fit_transform(Xtr_abs_tok)
    Xva_svd = svd_abs.transform(Xva_abs_tok)
    timings["svd64_sec"] = round(time.perf_counter() - t, 2)

    Xtr_dense52 = Xtr_s52_raw
    Xva_dense52 = Xva_s52_raw
    Xtr_dense_combo = np.hstack([Xtr_s52_raw, Xtr_svd])
    Xva_dense_combo = np.hstack([Xva_s52_raw, Xva_svd])

    for name, Xtr_d, Xva_d in [
        ("F5_c_security_struct52_HGB", Xtr_dense52, Xva_dense52),
        ("F5_plus_SVD64_abs_HGB", Xtr_dense_combo, Xva_dense_combo),
    ]:
        sgkf = StratifiedGroupKFold(n_splits=5)
        cv_oof = np.zeros(len(y_tr), dtype=np.float32)
        for ti, vi in sgkf.split(Xtr_d, y_tr, g_tr):
            hgb = HistGradientBoostingClassifier(
                max_iter=200, max_leaf_nodes=31, min_samples_leaf=50, learning_rate=0.05, random_state=42
            )
            hgb.fit(Xtr_d[ti], y_tr[ti])
            cv_oof[vi] = hgb.predict_proba(Xtr_d[vi])[:, 1]
        hgb_full = HistGradientBoostingClassifier(
            max_iter=200, max_leaf_nodes=31, min_samples_leaf=50, learning_rate=0.05, random_state=42
        )
        hgb_full.fit(Xtr_d, y_tr)
        va_prob = hgb_full.predict_proba(Xva_d)[:, 1]
        res = {"cv5_sgkf": calc_metrics(y_tr, cv_oof), "validation": calc_metrics(y_va, va_prob)}
        experiments.append({"feature_set": name, "model": "HistGradientBoosting(200,lr=0.05)", "dim": int(Xtr_d.shape[1]), **res})
        print(
            f"[{name}] dim={Xtr_d.shape[1]} | CV5 AUC={res['cv5_sgkf']['roc_auc']} Acc={res['cv5_sgkf']['accuracy']} "
            f"| Val AUC={res['validation']['roc_auc']} Acc={res['validation']['accuracy']} F1={res['validation']['insecure_f1']}",
            flush=True,
        )

    out = {"step": "Step 2 - Feature Engineering Experiments", "timings_sec": timings, "experiments": experiments}
    (REPORTS_DIR / "stage3_step2_features.json").write_text(json.dumps(out, indent=2), encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

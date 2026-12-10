"""Reproducible validation-only ML optimization experiments for ForgeFlow C code risk prediction.

Strictly preserves the official Devign test split untouched during model selection.
"""

from __future__ import annotations

import json
import re
import time
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.sparse import hstack
from sklearn.base import BaseEstimator, TransformerMixin
from sklearn.calibration import CalibratedClassifierCV
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.feature_selection import SelectKBest, chi2
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    accuracy_score,
    average_precision_score,
    confusion_matrix,
    f1_score,
    precision_score,
    recall_score,
    roc_auc_score,
)
from sklearn.preprocessing import MaxAbsScaler
from sklearn.svm import LinearSVC

ML_ROOT = Path(__file__).resolve().parent.parent
PROCESSED_DIR = ML_ROOT / "data" / "processed"
REPORTS_DIR = ML_ROOT / "reports"

RANDOM_STATE = 42
TOKEN_PATTERN = (
    r"[A-Za-z_][A-Za-z0-9_]*|[0-9]+|->|::|==|!=|<=|>=|&&|\|\||"
    r"[{}()\[\];.,*&|+\-/%=<>!~^]"
)


class CRiskStructuralFeatures(BaseEstimator, TransformerMixin):
    """Extract lightweight, interpretable C risk structural indicators."""

    UNSAFE_CALLS_RE = re.compile(
        r"\b(strcpy|strcat|sprintf|vsprintf|gets|scanf|sscanf|memcpy|memmove|strncpy|snprintf|malloc|calloc|realloc|free|alloca|system|popen)\b"
    )
    BOUNDS_CHECK_RE = re.compile(r"\b(sizeof|NULL|nullptr|return\s+-1|EINVAL|ENOMEM)\b")
    POINTER_OPS_RE = re.compile(r"(->|\*[A-Za-z_]|\[[^\]]+\])")

    def fit(self, X, y=None):
        return self

    def transform(self, X):
        rows = []
        for code in X:
            s = str(code)
            lines = max(1, s.count("\n") + 1)
            length = max(1, len(s))
            unsafe_calls = len(self.UNSAFE_CALLS_RE.findall(s))
            bounds_checks = len(self.BOUNDS_CHECK_RE.findall(s))
            ptr_ops = len(self.POINTER_OPS_RE.findall(s))
            ifs = len(re.findall(r"\bif\s*\(", s))
            loops = len(re.findall(r"\b(for|while)\s*\(", s))
            gotos = len(re.findall(r"\bgoto\b", s))
            rows.append([
                np.log1p(length),
                np.log1p(lines),
                np.log1p(unsafe_calls),
                np.log1p(bounds_checks),
                np.log1p(ptr_ops),
                np.log1p(ifs),
                np.log1p(loops),
                np.log1p(gotos),
                unsafe_calls / (bounds_checks + 1.0),
                ptr_ops / lines,
            ])
        return np.asarray(rows, dtype=np.float32)


def eval_predictions(y_true: np.ndarray, y_pred: np.ndarray, y_prob: np.ndarray) -> dict:
    cm = confusion_matrix(y_true, y_pred, labels=[0, 1])
    return {
        "accuracy": round(float(accuracy_score(y_true, y_pred)), 4),
        "insecure_precision": round(float(precision_score(y_true, y_pred, pos_label=1, zero_division=0)), 4),
        "insecure_recall": round(float(recall_score(y_true, y_pred, pos_label=1, zero_division=0)), 4),
        "insecure_f1": round(float(f1_score(y_true, y_pred, pos_label=1, zero_division=0)), 4),
        "macro_f1": round(float(f1_score(y_true, y_pred, average="macro", zero_division=0)), 4),
        "roc_auc": round(float(roc_auc_score(y_true, y_prob)), 4),
        "pr_auc": round(float(average_precision_score(y_true, y_prob)), 4),
        "confusion_matrix": {
            "tn": int(cm[0, 0]),
            "fp": int(cm[0, 1]),
            "fn": int(cm[1, 0]),
            "tp": int(cm[1, 1]),
        },
    }


def main() -> int:
    REPORTS_DIR.mkdir(parents=True, exist_ok=True)
    raw_train = pd.read_parquet(PROCESSED_DIR / "train.parquet")
    val_df = pd.read_parquet(PROCESSED_DIR / "validation.parquet")
    test_df = pd.read_parquet(PROCESSED_DIR / "test.parquet")

    val_funcs = set(val_df["func"].astype(str))
    test_funcs = set(test_df["func"].astype(str))

    clean_tr = raw_train.drop_duplicates(subset=["func"], keep="first").copy()
    clean_tr = clean_tr[~clean_tr["func"].astype(str).isin(val_funcs | test_funcs)].reset_index(drop=True)

    def norm(s: str) -> str:
        return " ".join(s.split())

    val_norm = {norm(s) for s in val_funcs}
    test_norm = {norm(s) for s in test_funcs}
    clean_norm_tr = clean_tr.copy()
    clean_norm_tr["_norm"] = clean_norm_tr["func"].astype(str).map(norm)
    clean_norm_tr = clean_norm_tr.drop_duplicates(subset=["_norm"], keep="first")
    clean_norm_tr = clean_norm_tr[~clean_norm_tr["_norm"].isin(val_norm | test_norm)].reset_index(drop=True)

    x_tr = clean_tr["func"].astype(str).tolist()
    y_tr = clean_tr["target"].astype(int).to_numpy()
    x_tr_norm = clean_norm_tr["func"].astype(str).tolist()
    y_tr_norm = clean_norm_tr["target"].astype(int).to_numpy()
    x_val = val_df["func"].astype(str).tolist()
    y_val = val_df["target"].astype(int).to_numpy()

    print(f"Clean train: {len(x_tr):,} | Norm-dedup train: {len(x_tr_norm):,} | Val: {len(x_val):,}", flush=True)

    results = []

    def record(name: str, val_probs: np.ndarray, threshold: float = 0.5):
        preds = (val_probs >= threshold).astype(int)
        m = eval_predictions(y_val, preds, val_probs)
        row = {"experiment": name, "threshold": threshold, **m}
        results.append(row)
        print(
            f"{name:50s} | t={threshold:.2f} | acc={m['accuracy']:.4f} | p={m['insecure_precision']:.4f} | r={m['insecure_recall']:.4f} | f1={m['insecure_f1']:.4f} | roc={m['roc_auc']:.4f} | pr={m['pr_auc']:.4f}",
            flush=True,
        )
        return m

    # Step A: Vectorize Token (1,3), Char-WB (3,5), and C Structural features separately
    t0 = time.time()
    vec_tok13 = TfidfVectorizer(ngram_range=(1, 3), max_features=80000, min_df=2, sublinear_tf=True, lowercase=False, token_pattern=TOKEN_PATTERN, dtype=np.float32)
    X_tr_tok13 = vec_tok13.fit_transform(x_tr)
    X_val_tok13 = vec_tok13.transform(x_val)
    print(f"Vectorized tok(1,3) in {time.time()-t0:.1f}s", flush=True)

    t0 = time.time()
    vec_chr35 = TfidfVectorizer(analyzer="char_wb", ngram_range=(3, 5), max_features=45000, min_df=5, sublinear_tf=True, lowercase=False, dtype=np.float32)
    X_tr_chr35 = vec_chr35.fit_transform(x_tr)
    X_val_chr35 = vec_chr35.transform(x_val)
    print(f"Vectorized char_wb(3,5) in {time.time()-t0:.1f}s", flush=True)

    struct_ext = CRiskStructuralFeatures()
    scaler = MaxAbsScaler()
    X_tr_struct = scaler.fit_transform(struct_ext.transform(x_tr))
    X_val_struct = scaler.transform(struct_ext.transform(x_val))

    X_tr_11 = hstack([X_tr_tok13, X_tr_chr35]).tocsr()
    X_val_11 = hstack([X_val_tok13, X_val_chr35]).tocsr()

    X_tr_plus = hstack([X_tr_tok13, X_tr_chr35, X_tr_struct]).tocsr()
    X_val_plus = hstack([X_val_tok13, X_val_chr35, X_val_struct]).tocsr()

    # 1. N-gram configuration comparisons
    for label, Xtr, Xva in [
        ("1b. Token (1,3) only LR C=1.0", X_tr_tok13, X_val_tok13),
        ("1c. Char-WB (3,5) only LR C=1.0", X_tr_chr35, X_val_chr35),
        ("1d. v1.1.0 Tok(1,3)+Char(3,5) LR C=1.0", X_tr_11, X_val_11),
        ("1e. Tok(1,3)+Char(3,5)+Struct LR C=1.0", X_tr_plus, X_val_plus),
    ]:
        clf = LogisticRegression(class_weight="balanced", max_iter=500, random_state=RANDOM_STATE, solver="liblinear", C=1.0)
        clf.fit(Xtr, y_tr)
        record(label, clf.predict_proba(Xva)[:, 1])

    # 2. Class Imbalance comparison
    clf_unw = LogisticRegression(class_weight=None, max_iter=500, random_state=RANDOM_STATE, solver="liblinear", C=1.0)
    clf_unw.fit(X_tr_11, y_tr)
    val_prob_unw = clf_unw.predict_proba(X_val_11)[:, 1]
    record("2. v1.1.0 Features LR Unweighted C=1.0", val_prob_unw)

    # 3. LR Hyperparameter tuning (C & L1/L2)
    best_lr_prob = None
    best_lr_roc = -1.0
    best_lr_name = ""
    for l1_ratio, label_pen, c_list in [
        (0.0, "L2", (0.25, 0.5, 1.0, 1.25, 1.5, 2.0)),
        (1.0, "L1", (0.5,)),
    ]:
        for c in c_list:
            clf = LogisticRegression(l1_ratio=l1_ratio, class_weight="balanced", max_iter=500, random_state=RANDOM_STATE, solver="liblinear", C=c)
            clf.fit(X_tr_plus, y_tr)
            p = clf.predict_proba(X_val_plus)[:, 1]
            m = record(f"3. Tok+Char+Struct LR {label_pen} C={c}", p)
            if m["roc_auc"] > best_lr_roc:
                best_lr_roc = m["roc_auc"]
                best_lr_prob = p
                best_lr_name = f"LR {label_pen} C={c}"

    # 4. Feature Selection (SelectKBest chi2)
    for k in (30000, 60000):
        sel = SelectKBest(chi2, k=k)
        X_tr_k = sel.fit_transform(X_tr_11, y_tr)
        X_val_k = sel.transform(X_val_11)
        clf = LogisticRegression(class_weight="balanced", max_iter=500, random_state=RANDOM_STATE, solver="liblinear", C=1.0)
        clf.fit(X_tr_k, y_tr)
        record(f"4. SelectKBest chi2 k={k} + LR C=1.0", clf.predict_proba(X_val_k)[:, 1])

    # 5. Calibrated LinearSVC & Soft Blend
    for c in (0.1, 0.25, 0.5):
        cal_svc = CalibratedClassifierCV(
            LinearSVC(C=c, class_weight="balanced", random_state=RANDOM_STATE, max_iter=3000),
            cv=3,
            method="sigmoid",
        )
        cal_svc.fit(X_tr_plus, y_tr)
        p_svc = cal_svc.predict_proba(X_val_plus)[:, 1]
        record(f"5. Tok+Char+Struct CalibratedLinearSVC C={c}", p_svc)
        if c == 0.25 and best_lr_prob is not None:
            record(f"5b. Soft Blend ({best_lr_name} + LinearSVC 0.25)", 0.5 * best_lr_prob + 0.5 * p_svc)

    # 6. Whitespace-norm deduplicated train comparison
    X_tr_norm_plus = hstack([
        vec_tok13.transform(x_tr_norm),
        vec_chr35.transform(x_tr_norm),
        scaler.transform(struct_ext.transform(x_tr_norm)),
    ]).tocsr()
    clf_norm = LogisticRegression(class_weight="balanced", max_iter=500, random_state=RANDOM_STATE, solver="liblinear", C=1.0)
    clf_norm.fit(X_tr_norm_plus, y_tr_norm)
    record("6. Norm-Deduped Train + Tok+Char+Struct LR C=1.0", clf_norm.predict_proba(X_val_plus)[:, 1])

    # 7. Validation-only Threshold Tuning on top candidates
    for cname, probs in [("Best LR", best_lr_prob), ("Unweighted LR", val_prob_unw)]:
        if probs is None:
            continue
        best_f1_t, best_f1 = 0.5, -1.0
        best_acc_t, best_acc = 0.5, -1.0
        for t in np.arange(0.38, 0.63, 0.01):
            tv = round(float(t), 2)
            pred = (probs >= tv).astype(int)
            f1m = f1_score(y_val, pred, average="macro")
            acc = accuracy_score(y_val, pred)
            if f1m > best_f1:
                best_f1, best_f1_t = f1m, tv
            if acc > best_acc:
                best_acc, best_acc_t = acc, tv
        record(f"7a. Threshold(macro-F1) {cname}", probs, threshold=best_f1_t)
        if best_acc_t != best_f1_t:
            record(f"7b. Threshold(acc) {cname}", probs, threshold=best_acc_t)

    out_path = REPORTS_DIR / "validation_optimization_experiments.json"
    out_path.write_text(json.dumps({"results": results}, indent=2), encoding="utf-8")
    print(f"Saved validation experiments to {out_path}", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

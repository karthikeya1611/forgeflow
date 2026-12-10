"""Step 1: Establish reliable baseline on the leakage-free group_isolated dataset."""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from sklearn.dummy import DummyClassifier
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
from sklearn.pipeline import FeatureUnion, Pipeline
from sklearn.preprocessing import MaxAbsScaler

SRC_DIR = Path(__file__).resolve().parent
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

from features import CRiskStructuralFeatures

ML_ROOT = SRC_DIR.parent
PROCESSED_DIR = ML_ROOT / "data" / "processed"
GROUP_DIR = PROCESSED_DIR / "group_isolated"
ARTIFACTS_DIR = ML_ROOT / "artifacts"
REPORTS_DIR = ML_ROOT / "reports"

CODE_TOKEN_PATTERN = (
    r"[A-Za-z_][A-Za-z0-9_]*|[0-9]+|->|::|==|!=|<=|>=|&&|\|\||"
    r"[{}()\[\];.,*&|+\-/%=<>!~^]"
)


def full_metrics(y_true: np.ndarray, y_pred: np.ndarray, y_prob: np.ndarray) -> dict:
    cm = confusion_matrix(y_true, y_pred, labels=[0, 1])
    return {
        "n": int(len(y_true)),
        "accuracy": round(float(accuracy_score(y_true, y_pred)), 4),
        "insecure_precision": round(float(precision_score(y_true, y_pred, pos_label=1, zero_division=0)), 4),
        "insecure_recall": round(float(recall_score(y_true, y_pred, pos_label=1, zero_division=0)), 4),
        "insecure_f1": round(float(f1_score(y_true, y_pred, pos_label=1, zero_division=0)), 4),
        "macro_f1": round(float(f1_score(y_true, y_pred, average="macro", zero_division=0)), 4),
        "weighted_f1": round(float(f1_score(y_true, y_pred, average="weighted", zero_division=0)), 4),
        "roc_auc": round(float(roc_auc_score(y_true, y_prob)), 4) if len(np.unique(y_true)) > 1 else None,
        "pr_auc": round(float(average_precision_score(y_true, y_prob)), 4) if len(np.unique(y_true)) > 1 else None,
        "brier_score": round(float(brier_score_loss(y_true, y_prob)), 4),
        "log_loss": round(float(log_loss(y_true, np.clip(y_prob, 1e-7, 1 - 1e-7))), 4),
        "confusion_matrix": {
            "tn": int(cm[0, 0]),
            "fp": int(cm[0, 1]),
            "fn": int(cm[1, 0]),
            "tp": int(cm[1, 1]),
            "matrix": cm.tolist(),
        },
    }


def eval_with_projects(df: pd.DataFrame, y_pred: np.ndarray, y_prob: np.ndarray) -> dict:
    res = full_metrics(df["target"].to_numpy(dtype=int), y_pred, y_prob)
    by_proj = {}
    for proj in sorted(df["project"].unique()):
        mask = (df["project"] == proj).to_numpy()
        by_proj[str(proj)] = full_metrics(
            df.loc[mask, "target"].to_numpy(dtype=int),
            y_pred[mask],
            y_prob[mask],
        )
    res["by_project"] = by_proj
    return res


def main() -> int:
    REPORTS_DIR.mkdir(parents=True, exist_ok=True)

    g_train = pd.read_parquet(GROUP_DIR / "train.parquet")
    g_val = pd.read_parquet(GROUP_DIR / "validation.parquet")
    g_test = pd.read_parquet(GROUP_DIR / "test.parquet")

    orig_train = pd.read_parquet(PROCESSED_DIR / "train.parquet")
    orig_train_ids = set(orig_train["id"].tolist())
    orig_train_cids = set(orig_train["commit_id"].tolist())

    # Load active v1.2.0 model and check compatibility
    t0 = time.perf_counter()
    v120_pipeline = joblib.load(ARTIFACTS_DIR / "code_risk_pipeline.joblib")
    load_v120_ms = (time.perf_counter() - t0) * 1000.0

    x_gtest = g_test["func"].astype(str).tolist()
    t1 = time.perf_counter()
    v120_probs_gtest = v120_pipeline.predict_proba(x_gtest)[:, 1]
    v120_preds_gtest = (v120_probs_gtest >= 0.5).astype(int)
    infer_v120_batch_ms = (time.perf_counter() - t1) * 1000.0

    # Measure v1.2.0 overlap with original train.parquet
    in_orig_train_id = g_test["id"].isin(orig_train_ids).to_numpy()
    in_orig_train_cid = g_test["commit_id"].isin(orig_train_cids).to_numpy()
    strictly_unseen_mask = (~in_orig_train_id) & (~in_orig_train_cid)

    v120_all_gtest = eval_with_projects(g_test, v120_preds_gtest, v120_probs_gtest)
    v120_unseen_gtest = eval_with_projects(
        g_test.loc[strictly_unseen_mask].reset_index(drop=True),
        v120_preds_gtest[strictly_unseen_mask],
        v120_probs_gtest[strictly_unseen_mask],
    )

    # Fresh clean v1.2.0-architecture baseline trained strictly on group_isolated/train
    x_tr = g_train["func"].astype(str).tolist()
    y_tr = g_train["target"].to_numpy(dtype=int)
    x_va = g_val["func"].astype(str).tolist()

    dummy = DummyClassifier(strategy="most_frequent", random_state=42)
    dummy.fit(x_tr, y_tr)
    dummy_val = eval_with_projects(g_val, dummy.predict(x_va), dummy.predict_proba(x_va)[:, 1])
    dummy_test = eval_with_projects(g_test, dummy.predict(x_gtest), dummy.predict_proba(x_gtest)[:, 1])

    fresh_pipe = Pipeline(
        [
            (
                "features",
                FeatureUnion(
                    [
                        (
                            "token_tfidf",
                            TfidfVectorizer(
                                ngram_range=(1, 3),
                                max_features=80000,
                                min_df=2,
                                sublinear_tf=True,
                                lowercase=False,
                                token_pattern=CODE_TOKEN_PATTERN,
                                dtype=np.float32,
                            ),
                        ),
                        (
                            "char_tfidf",
                            TfidfVectorizer(
                                analyzer="char_wb",
                                ngram_range=(3, 5),
                                max_features=45000,
                                min_df=5,
                                sublinear_tf=True,
                                lowercase=False,
                                dtype=np.float32,
                            ),
                        ),
                        (
                            "c_struct",
                            Pipeline(
                                [
                                    ("extract", CRiskStructuralFeatures()),
                                    ("scale", MaxAbsScaler()),
                                ]
                            ),
                        ),
                    ]
                ),
            ),
            (
                "classifier",
                LogisticRegression(
                    class_weight="balanced",
                    max_iter=500,
                    random_state=42,
                    solver="liblinear",
                    C=1.0,
                ),
            ),
        ]
    )

    t_fit0 = time.perf_counter()
    fresh_pipe.fit(x_tr, y_tr)
    fit_sec = time.perf_counter() - t_fit0

    val_probs = fresh_pipe.predict_proba(x_va)[:, 1]
    val_preds = (val_probs >= 0.5).astype(int)
    t_inf0 = time.perf_counter()
    test_probs = fresh_pipe.predict_proba(x_gtest)[:, 1]
    test_preds = (test_probs >= 0.5).astype(int)
    infer_fresh_batch_ms = (time.perf_counter() - t_inf0) * 1000.0

    # Measure single-item warm inference latency (median of 50 calls on sample test snippets)
    sample_snippets = x_gtest[:50]
    latencies = []
    for code in sample_snippets:
        ts = time.perf_counter()
        _ = v120_pipeline.predict_proba([code])
        latencies.append((time.perf_counter() - ts) * 1000.0)

    report = {
        "step": "Step 1 - Group-Isolated Baseline Evaluation",
        "v120_compatibility": {
            "compatible": True,
            "load_time_ms": round(load_v120_ms, 2),
            "batch_2717_infer_ms": round(infer_v120_batch_ms, 2),
            "single_item_median_ms": round(float(np.median(latencies)), 2),
            "single_item_p95_ms": round(float(np.percentile(latencies, 95)), 2),
        },
        "v120_leakage_note": {
            "group_test_total": int(len(g_test)),
            "group_test_rows_seen_in_orig_train_id": int(in_orig_train_id.sum()),
            "group_test_rows_with_commit_seen_in_orig_train": int(in_orig_train_cid.sum()),
            "group_test_strictly_unseen_rows": int(strictly_unseen_mask.sum()),
            "note": "Existing v1.2.0 was trained on original train.parquet, so ~80% of group_isolated/test rows were in its training corpus. Unseen-subset and freshly retrained group-isolated baselines provide true out-of-sample measurements.",
        },
        "v120_on_full_group_test_inflated_in_sample": v120_all_gtest,
        "v120_on_strictly_unseen_group_test_subset": v120_unseen_gtest,
        "dummy_most_frequent": {
            "validation": dummy_val,
            "test": dummy_test,
        },
        "clean_v120_arch_baseline_on_group_isolated": {
            "fit_seconds": round(fit_sec, 2),
            "batch_2717_infer_ms": round(infer_fresh_batch_ms, 2),
            "validation": eval_with_projects(g_val, val_preds, val_probs),
            "test": eval_with_projects(g_test, test_preds, test_probs),
        },
    }

    (REPORTS_DIR / "stage3_step1_baseline.json").write_text(
        json.dumps(report, indent=2), encoding="utf-8"
    )
    print(json.dumps(report, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

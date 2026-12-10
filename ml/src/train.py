"""Train baseline DummyClassifier and TF-IDF + LogisticRegression models on Devign C functions."""

from __future__ import annotations

import json
import sys
from datetime import datetime, timezone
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
    confusion_matrix,
    f1_score,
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
ARTIFACTS_DIR = ML_ROOT / "artifacts"

MODEL_VERSION = "1.2.0"
RANDOM_STATE = 42
CODE_TOKEN_PATTERN = (
    r"[A-Za-z_][A-Za-z0-9_]*|[0-9]+|->|::|==|!=|<=|>=|&&|\|\||"
    r"[{}()\[\];.,*&|+\-/%=<>!~^]"
)


def compute_split_metrics(y_true: np.ndarray, y_pred: np.ndarray, y_prob: np.ndarray) -> dict:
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
            "labels": ["0_secure", "1_insecure"],
            "matrix": cm.tolist(),
        },
    }


def main() -> int:
    ARTIFACTS_DIR.mkdir(parents=True, exist_ok=True)

    train_path = PROCESSED_DIR / "train.parquet"
    val_path = PROCESSED_DIR / "validation.parquet"
    test_path = PROCESSED_DIR / "test.parquet"
    if not train_path.is_file() or not val_path.is_file():
        raise FileNotFoundError(
            "Processed train/validation splits not found. Run preprocess.py first."
        )

    raw_train_df = pd.read_parquet(train_path)
    val_df = pd.read_parquet(val_path)
    val_funcs = set(val_df["func"].astype(str))
    test_funcs = (
        set(pd.read_parquet(test_path)["func"].astype(str))
        if test_path.is_file()
        else set()
    )

    # Remove intra-train duplicates (exact + whitespace-normalized) and cross-split overlaps
    def normalize_code_text(value: str) -> str:
        return " ".join(str(value).split())

    val_norm = {normalize_code_text(s) for s in val_funcs}
    test_norm = {normalize_code_text(s) for s in test_funcs}

    train_df = raw_train_df.drop_duplicates(subset=["func"], keep="first").copy()
    exact_dups_removed = int(len(raw_train_df) - len(train_df))
    exact_overlap_mask = train_df["func"].astype(str).isin(val_funcs | test_funcs)
    exact_cross_removed = int(exact_overlap_mask.sum())
    train_df = train_df.loc[~exact_overlap_mask].copy()

    train_df["_norm"] = train_df["func"].astype(str).map(normalize_code_text)
    before_norm = len(train_df)
    train_df = train_df.drop_duplicates(subset=["_norm"], keep="first").copy()
    norm_dups_removed = int(before_norm - len(train_df))
    norm_overlap_mask = train_df["_norm"].isin(val_norm | test_norm)
    norm_cross_removed = int(norm_overlap_mask.sum())
    train_df = train_df.loc[~norm_overlap_mask].drop(columns=["_norm"]).reset_index(drop=True)

    intra_train_dups_removed = exact_dups_removed + norm_dups_removed
    cross_split_overlap_removed = exact_cross_removed + norm_cross_removed

    x_train = train_df["func"].astype(str).tolist()
    y_train = train_df["target"].astype(int).to_numpy()
    x_val = val_df["func"].astype(str).tolist()
    y_val = val_df["target"].astype(int).to_numpy()

    print(
        f"Training on {len(x_train):,} clean samples (removed {intra_train_dups_removed} train duplicates, "
        f"{cross_split_overlap_removed} cross-split overlaps); validating on {len(x_val):,} samples...",
        file=sys.stderr,
    )

    # Model 1: Majority-class DummyClassifier baseline
    dummy_pipeline = Pipeline(
        [
            (
                "classifier",
                DummyClassifier(strategy="most_frequent", random_state=RANDOM_STATE),
            )
        ]
    )
    dummy_pipeline.fit(x_train, y_train)
    dummy_val_pred = dummy_pipeline.predict(x_val)
    dummy_val_prob = dummy_pipeline.predict_proba(x_val)[:, 1]
    dummy_val_metrics = compute_split_metrics(y_val, dummy_val_pred, dummy_val_prob)

    # Model 2: Combined Token (1-3) + Char-WB (3-5) + C Structural Features + Logistic Regression
    token_tfidf_config = {
        "ngram_range": [1, 3],
        "max_features": 80000,
        "min_df": 2,
        "sublinear_tf": True,
        "lowercase": False,
        "token_pattern": CODE_TOKEN_PATTERN,
        "dtype": "float32",
    }

    char_tfidf_config = {
        "analyzer": "char_wb",
        "ngram_range": [3, 5],
        "max_features": 45000,
        "min_df": 5,
        "sublinear_tf": True,
        "lowercase": False,
        "dtype": "float32",
    }

    lr_config = {
        "class_weight": "balanced",
        "max_iter": 500,
        "random_state": RANDOM_STATE,
        "solver": "liblinear",
        "C": 1.0,
    }

    lr_pipeline = Pipeline(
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
                            "c_structural",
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
                    random_state=RANDOM_STATE,
                    solver="liblinear",
                    C=1.0,
                ),
            ),
        ]
    )

    print("Fitting v1.2.0 FeatureUnion + LogisticRegression...", file=sys.stderr, flush=True)
    lr_pipeline.fit(x_train, y_train)
    print("Evaluating v1.2.0 on validation split...", file=sys.stderr, flush=True)
    lr_val_pred = lr_pipeline.predict(x_val)
    lr_val_prob = lr_pipeline.predict_proba(x_val)[:, 1]
    lr_val_metrics = compute_split_metrics(y_val, lr_val_pred, lr_val_prob)

    feature_transformers = dict(lr_pipeline.named_steps["features"].transformer_list)
    vocab_size = len(feature_transformers["token_tfidf"].vocabulary_) + len(
        feature_transformers["char_tfidf"].vocabulary_
    )

    # Save trained pipelines via joblib
    lr_artifact_path = ARTIFACTS_DIR / "code_risk_pipeline.joblib"
    dummy_artifact_path = ARTIFACTS_DIR / "dummy_baseline_pipeline.joblib"
    joblib.dump(lr_pipeline, lr_artifact_path, compress=3)
    joblib.dump(dummy_pipeline, dummy_artifact_path, compress=3)

    metadata = {
        "model_name": "Token + Char-Subword + C-Structural TF-IDF + Logistic Regression (C Vulnerability Risk)",
        "model_version": MODEL_VERSION,
        "dataset_name": "CodeXGLUE Defect Detection (Devign)",
        "dataset_id": "google/code_x_glue_cc_defect_detection",
        "supported_language": "C",
        "label_mapping": {
            "0": "secure",
            "1": "potentially_insecure",
        },
        "positive_class": {
            "id": 1,
            "label": "Insecure",
        },
        "splits": {
            "raw_train_samples": int(len(raw_train_df)),
            "train_samples": len(x_train),
            "train_duplicates_removed": intra_train_dups_removed,
            "cross_split_overlaps_removed_from_train": cross_split_overlap_removed,
            "validation_samples": len(x_val),
            "train_class_counts": {
                "0_secure": int((y_train == 0).sum()),
                "1_insecure": int((y_train == 1).sum()),
            },
            "validation_class_counts": {
                "0_secure": int((y_val == 0).sum()),
                "1_insecure": int((y_val == 1).sum()),
            },
        },
        "training_config": {
            "random_state": RANDOM_STATE,
            "vectorizer": {
                "type": "FeatureUnion",
                "token_tfidf": token_tfidf_config,
                "char_tfidf": char_tfidf_config,
                "c_structural_features": 10,
            },
            "vocabulary_size": vocab_size,
            "classifier": lr_config,
        },
        "validation_metrics": {
            "dummy_most_frequent": dummy_val_metrics,
            "logistic_regression": lr_val_metrics,
        },
        "trained_at": datetime.now(timezone.utc).isoformat(),
    }

    metadata_path = ARTIFACTS_DIR / "model_metadata.json"
    metadata_path.write_text(json.dumps(metadata, indent=2), encoding="utf-8")

    print(
        json.dumps(
            {
                "status": "trained",
                "vocabulary_size": vocab_size,
                "validation_metrics": metadata["validation_metrics"],
                "artifact_path": str(lr_artifact_path.name),
            },
            indent=2,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

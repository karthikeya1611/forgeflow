"""Evaluate the trained ForgeFlow C risk model on the untouched test split."""

from __future__ import annotations

import json
import sys
from pathlib import Path

SRC_DIR = Path(__file__).resolve().parent
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

import joblib
import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
from sklearn.metrics import (
    accuracy_score,
    average_precision_score,
    classification_report,
    confusion_matrix,
    f1_score,
    precision_recall_curve,
    precision_score,
    recall_score,
    roc_auc_score,
    roc_curve,
)

ML_ROOT = Path(__file__).resolve().parent.parent
PROCESSED_DIR = ML_ROOT / "data" / "processed"
ARTIFACTS_DIR = ML_ROOT / "artifacts"
REPORTS_DIR = ML_ROOT / "reports"


def evaluate_pipeline(pipeline, x_test: list[str], y_test: np.ndarray) -> tuple[dict, np.ndarray, np.ndarray]:
    y_pred = pipeline.predict(x_test)
    y_prob = pipeline.predict_proba(x_test)[:, 1]
    cm = confusion_matrix(y_test, y_pred, labels=[0, 1])

    report_dict = classification_report(
        y_test,
        y_pred,
        target_names=["Secure (0)", "Insecure (1)"],
        output_dict=True,
        zero_division=0,
    )

    metrics = {
        "accuracy": round(float(accuracy_score(y_test, y_pred)), 4),
        "precision_weighted": round(float(precision_score(y_test, y_pred, average="weighted", zero_division=0)), 4),
        "recall_weighted": round(float(recall_score(y_test, y_pred, average="weighted", zero_division=0)), 4),
        "f1_weighted": round(float(f1_score(y_test, y_pred, average="weighted", zero_division=0)), 4),
        "insecure_precision": round(float(precision_score(y_test, y_pred, pos_label=1, zero_division=0)), 4),
        "insecure_recall": round(float(recall_score(y_test, y_pred, pos_label=1, zero_division=0)), 4),
        "insecure_f1": round(float(f1_score(y_test, y_pred, pos_label=1, zero_division=0)), 4),
        "roc_auc": round(float(roc_auc_score(y_test, y_prob)), 4),
        "pr_auc": round(float(average_precision_score(y_test, y_prob)), 4),
        "confusion_matrix": {
            "tn": int(cm[0, 0]),
            "fp": int(cm[0, 1]),
            "fn": int(cm[1, 0]),
            "tp": int(cm[1, 1]),
            "matrix": cm.tolist(),
        },
        "classification_report": report_dict,
    }
    return metrics, y_pred, y_prob


def plot_confusion_matrix(cm: np.ndarray, out_path: Path) -> None:
    fig, ax = plt.subplots(figsize=(5.6, 4.8), dpi=150)
    im = ax.imshow(cm, interpolation="nearest", cmap="Blues")
    fig.colorbar(im, ax=ax, fraction=0.046, pad=0.04)

    classes = ["Secure (0)", "Insecure (1)"]
    ax.set(
        xticks=np.arange(len(classes)),
        yticks=np.arange(len(classes)),
        xticklabels=classes,
        yticklabels=classes,
        title="Test Set Confusion Matrix (Logistic Regression)",
        ylabel="Actual Label",
        xlabel="Predicted Label",
    )

    thresh = cm.max() / 2.0 if cm.size else 0.0
    for i in range(cm.shape[0]):
        for j in range(cm.shape[1]):
            ax.text(
                j,
                i,
                f"{cm[i, j]:,}",
                ha="center",
                va="center",
                fontsize=11,
                fontweight="bold",
                color="white" if cm[i, j] > thresh else "#0F172A",
            )

    fig.tight_layout()
    fig.savefig(out_path, dpi=150)
    plt.close(fig)


def plot_roc_curve(y_test: np.ndarray, lr_prob: np.ndarray, dummy_prob: np.ndarray, lr_auc: float, dummy_auc: float, out_path: Path) -> None:
    fpr_lr, tpr_lr, _ = roc_curve(y_test, lr_prob)
    fpr_d, tpr_d, _ = roc_curve(y_test, dummy_prob)

    fig, ax = plt.subplots(figsize=(6.4, 5.0), dpi=150)
    ax.plot(fpr_lr, tpr_lr, color="#2563EB", lw=2.2, label=f"Logistic Regression (AUC = {lr_auc:.4f})")
    ax.plot(fpr_d, tpr_d, color="#64748B", lw=1.6, linestyle="--", label=f"Dummy Majority (AUC = {dummy_auc:.4f})")
    ax.set_title("Test Set ROC Curve", fontsize=12, fontweight="bold")
    ax.set_xlabel("False Positive Rate", fontsize=10)
    ax.set_ylabel("True Positive Rate", fontsize=10)
    ax.grid(True, linestyle="--", alpha=0.35)
    ax.legend(loc="lower right", fontsize=9)

    fig.tight_layout()
    fig.savefig(out_path, dpi=150)
    plt.close(fig)


def plot_pr_curve(y_test: np.ndarray, lr_prob: np.ndarray, dummy_prob: np.ndarray, lr_ap: float, dummy_ap: float, out_path: Path) -> None:
    prec_lr, rec_lr, _ = precision_recall_curve(y_test, lr_prob)
    prec_d, rec_d, _ = precision_recall_curve(y_test, dummy_prob)

    fig, ax = plt.subplots(figsize=(6.4, 5.0), dpi=150)
    ax.plot(rec_lr, prec_lr, color="#7C3AED", lw=2.2, label=f"Logistic Regression (PR-AUC = {lr_ap:.4f})")
    ax.plot(rec_d, prec_d, color="#64748B", lw=1.6, linestyle="--", label=f"Dummy Majority (PR-AUC = {dummy_ap:.4f})")
    ax.set_title("Test Set Precision-Recall Curve (Class 1 = Insecure)", fontsize=11.5, fontweight="bold")
    ax.set_xlabel("Recall", fontsize=10)
    ax.set_ylabel("Precision", fontsize=10)
    ax.grid(True, linestyle="--", alpha=0.35)
    ax.legend(loc="lower left", fontsize=9)

    fig.tight_layout()
    fig.savefig(out_path, dpi=150)
    plt.close(fig)


def plot_model_comparison(lr_metrics: dict, dummy_metrics: dict, out_path: Path) -> None:
    keys = [
        ("accuracy", "Accuracy"),
        ("insecure_precision", "Insecure\nPrecision"),
        ("insecure_recall", "Insecure\nRecall"),
        ("insecure_f1", "Insecure\nF1"),
        ("roc_auc", "ROC-AUC"),
        ("pr_auc", "PR-AUC"),
    ]

    labels = [label for _, label in keys]
    lr_vals = [lr_metrics[k] for k, _ in keys]
    dummy_vals = [dummy_metrics[k] for k, _ in keys]

    x = np.arange(len(keys))
    width = 0.36

    fig, ax = plt.subplots(figsize=(8.6, 5.0), dpi=150)
    bars1 = ax.bar(x - width / 2, dummy_vals, width, label="Dummy (Most Frequent)", color="#64748B")
    bars2 = ax.bar(x + width / 2, lr_vals, width, label="TF-IDF + Logistic Regression", color="#2563EB")

    ax.set_title("Test Set Model Comparison", fontsize=12, fontweight="bold", pad=12)
    ax.set_ylabel("Score", fontsize=10)
    ax.set_xticks(x)
    ax.set_xticklabels(labels, fontsize=9)
    ax.set_ylim(0, 1.08)
    ax.grid(axis="y", linestyle="--", alpha=0.35)
    ax.set_axisbelow(True)
    ax.legend(fontsize=9)

    for bars in (bars1, bars2):
        for bar in bars:
            h = bar.get_height()
            ax.text(bar.get_x() + bar.get_width() / 2, h + 0.015, f"{h:.2f}", ha="center", va="bottom", fontsize=7.8)

    fig.tight_layout()
    fig.savefig(out_path, dpi=150)
    plt.close(fig)


def plot_test_distribution(y_test: np.ndarray, lr_pred: np.ndarray, out_path: Path) -> None:
    labels = ["Secure (0)", "Insecure (1)"]
    actual_counts = [int((y_test == 0).sum()), int((y_test == 1).sum())]
    pred_counts = [int((lr_pred == 0).sum()), int((lr_pred == 1).sum())]

    x = np.arange(2)
    width = 0.35

    fig, ax = plt.subplots(figsize=(6.4, 4.6), dpi=150)
    ax.bar(x - width / 2, actual_counts, width, label="Actual Test Labels", color="#06B6D4")
    ax.bar(x + width / 2, pred_counts, width, label="Predicted Labels", color="#7C3AED")

    ax.set_title("Test Split: Actual vs Predicted Class Distribution", fontsize=11.5, fontweight="bold")
    ax.set_ylabel("Sample Count", fontsize=10)
    ax.set_xticks(x)
    ax.set_xticklabels(labels, fontsize=10)
    ax.grid(axis="y", linestyle="--", alpha=0.35)
    ax.set_axisbelow(True)
    ax.legend(fontsize=9)

    fig.tight_layout()
    fig.savefig(out_path, dpi=150)
    plt.close(fig)


def verify_artifact_inference(pipeline, x_sample: str) -> dict:
    pred = int(pipeline.predict([x_sample])[0])
    probs = pipeline.predict_proba([x_sample])[0]
    p_secure = float(probs[0])
    p_insecure = float(probs[1])
    if not np.isclose(p_secure + p_insecure, 1.0, atol=1e-5):
        raise RuntimeError("Artifact probability outputs do not sum to 1.0.")
    return {
        "verified_load": True,
        "sample_predicted_class": pred,
        "sample_secure_probability": round(p_secure, 4),
        "sample_insecure_probability": round(p_insecure, 4),
    }


def write_evaluation_report(metrics_payload: dict, out_path: Path) -> None:
    lr = metrics_payload["test_metrics"]["logistic_regression"]
    dm = metrics_payload["test_metrics"]["dummy_most_frequent"]
    cm = lr["confusion_matrix"]

    lines = [
        "# Final Model Evaluation Report — ForgeFlow C Code Risk Baseline",
        "",
        "## Model & Dataset Summary",
        f"- **Dataset**: `{metrics_payload['dataset_id']}` (untouched test split: `{metrics_payload['test_samples']:,}` C functions)",
        f"- **Primary Model**: `{metrics_payload['model_name']}` (v{metrics_payload['model_version']})",
        "- **Baseline Comparison**: `DummyClassifier (strategy='most_frequent')`",
        "",
        "## Test Set Performance Comparison",
        "",
        "| Metric | Dummy Baseline | TF-IDF + Logistic Regression |",
        "| :--- | ---: | ---: |",
        f"| Accuracy | {dm['accuracy']:.4f} | {lr['accuracy']:.4f} |",
        f"| Insecure (1) Precision | {dm['insecure_precision']:.4f} | {lr['insecure_precision']:.4f} |",
        f"| Insecure (1) Recall | {dm['insecure_recall']:.4f} | {lr['insecure_recall']:.4f} |",
        f"| Insecure (1) F1-Score | {dm['insecure_f1']:.4f} | {lr['insecure_f1']:.4f} |",
        f"| Weighted F1-Score | {dm['f1_weighted']:.4f} | {lr['f1_weighted']:.4f} |",
        f"| ROC-AUC | {dm['roc_auc']:.4f} | {lr['roc_auc']:.4f} |",
        f"| PR-AUC (Average Precision) | {dm['pr_auc']:.4f} | {lr['pr_auc']:.4f} |",
        "",
        "## Confusion Matrix (Logistic Regression on Test Set)",
        f"- **True Negatives (Secure predicted Secure)**: {cm['tn']:,}",
        f"- **False Positives (Secure flagged Insecure)**: {cm['fp']:,}",
        f"- **False Negatives (Insecure missed as Secure)**: {cm['fn']:,}",
        f"- **True Positives (Insecure flagged Insecure)**: {cm['tp']:,}",
        "",
        "### Interpreting False Positives & False Negatives",
        "- **False Positives**: Benign functions containing token patterns common in vulnerable code (for example pointer arithmetic, memory-management calls, or error-handling identifiers) are flagged as `potentially_insecure`. Developers should treat these as review cues rather than proof of defects.",
        "- **False Negatives**: Vulnerable functions whose flaw depends on subtle control-flow, inter-procedural state, integer overflow conditions, or missing bounds checks across lines can be missed when only surface token frequencies are inspected.",
        "",
        "## Limitations of Bag-of-Tokens / Subword TF-IDF for Code",
        "1. **No Semantic or Control-Flow Understanding**: Token and subword TF-IDF features ignore AST hierarchy, variable aliasing, pointer lifetimes, and dataflow reachability.",
        "2. **C Functions Only**: Trained solely on Devign C functions (`google/code_x_glue_cc_defect_detection`). It must not be applied to JavaScript, Python, Java, or other languages.",
        "3. **Experimental Baseline**: Logistic Regression over TF-IDF provides an interpretable, fast baseline rather than state-of-the-art vulnerability detection, and cannot replace static analysis (Semgrep) or manual code review.",
        "",
        "## Generated Evaluation Graphs",
        "- `confusion_matrix.png`",
        "- `roc_curve.png`",
        "- `precision_recall_curve.png`",
        "- `model_comparison.png`",
        "- `test_class_distribution.png`",
    ]
    out_path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def main() -> int:
    REPORTS_DIR.mkdir(parents=True, exist_ok=True)

    test_path = PROCESSED_DIR / "test.parquet"
    lr_path = ARTIFACTS_DIR / "code_risk_pipeline.joblib"
    dummy_path = ARTIFACTS_DIR / "dummy_baseline_pipeline.joblib"
    metadata_path = ARTIFACTS_DIR / "model_metadata.json"

    for required in (test_path, lr_path, dummy_path, metadata_path):
        if not required.is_file():
            raise FileNotFoundError(f"Missing required file: {required}")

    test_df = pd.read_parquet(test_path)
    x_test = test_df["func"].astype(str).tolist()
    y_test = test_df["target"].astype(int).to_numpy()

    lr_pipeline = joblib.load(lr_path)
    dummy_pipeline = joblib.load(dummy_path)
    metadata = json.loads(metadata_path.read_text(encoding="utf-8"))

    lr_metrics, lr_pred, lr_prob = evaluate_pipeline(lr_pipeline, x_test, y_test)
    dummy_metrics, _, dummy_prob = evaluate_pipeline(dummy_pipeline, x_test, y_test)

    artifact_check = verify_artifact_inference(lr_pipeline, x_test[0])

    # Generate evaluation charts
    cm_arr = np.array(lr_metrics["confusion_matrix"]["matrix"])
    plot_confusion_matrix(cm_arr, REPORTS_DIR / "confusion_matrix.png")
    plot_roc_curve(
        y_test,
        lr_prob,
        dummy_prob,
        lr_metrics["roc_auc"],
        dummy_metrics["roc_auc"],
        REPORTS_DIR / "roc_curve.png",
    )
    plot_pr_curve(
        y_test,
        lr_prob,
        dummy_prob,
        lr_metrics["pr_auc"],
        dummy_metrics["pr_auc"],
        REPORTS_DIR / "precision_recall_curve.png",
    )
    plot_model_comparison(lr_metrics, dummy_metrics, REPORTS_DIR / "model_comparison.png")
    plot_test_distribution(y_test, lr_pred, REPORTS_DIR / "test_class_distribution.png")

    metrics_payload = {
        "model_name": metadata["model_name"],
        "model_version": metadata["model_version"],
        "dataset_id": metadata["dataset_id"],
        "supported_language": metadata["supported_language"],
        "test_samples": len(x_test),
        "test_class_counts": {
            "0_secure": int((y_test == 0).sum()),
            "1_insecure": int((y_test == 1).sum()),
        },
        "test_metrics": {
            "dummy_most_frequent": dummy_metrics,
            "logistic_regression": lr_metrics,
        },
        "artifact_verification": artifact_check,
    }

    (REPORTS_DIR / "evaluation_metrics.json").write_text(
        json.dumps(metrics_payload, indent=2), encoding="utf-8"
    )

    # Persist summary test metrics into model_metadata.json (excluding full nested report for brevity)
    metadata["splits"]["test_samples"] = len(x_test)
    metadata["test_metrics"] = {
        "accuracy": lr_metrics["accuracy"],
        "insecure_precision": lr_metrics["insecure_precision"],
        "insecure_recall": lr_metrics["insecure_recall"],
        "insecure_f1": lr_metrics["insecure_f1"],
        "f1_weighted": lr_metrics["f1_weighted"],
        "roc_auc": lr_metrics["roc_auc"],
        "pr_auc": lr_metrics["pr_auc"],
        "confusion_matrix": lr_metrics["confusion_matrix"],
        "dummy_accuracy": dummy_metrics["accuracy"],
        "dummy_roc_auc": dummy_metrics["roc_auc"],
    }
    metadata_path.write_text(json.dumps(metadata, indent=2), encoding="utf-8")

    write_evaluation_report(metrics_payload, REPORTS_DIR / "final_evaluation_report.md")

    print(
        json.dumps(
            {
                "test_samples": len(x_test),
                "logistic_regression": {
                    k: v
                    for k, v in lr_metrics.items()
                    if k != "classification_report"
                },
                "dummy_most_frequent": {
                    k: v
                    for k, v in dummy_metrics.items()
                    if k != "classification_report"
                },
                "artifact_verification": artifact_check,
            },
            indent=2,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

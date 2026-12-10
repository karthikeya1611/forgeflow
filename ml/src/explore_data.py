"""Exploratory Data Analysis for CodeXGLUE Defect Detection (Devign)."""

from __future__ import annotations

import json
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd

ML_ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = ML_ROOT / "data" / "raw"
REPORTS_DIR = ML_ROOT / "reports"
SPLITS = ("train", "validation", "test")


def analyze_split(df: pd.DataFrame, split_name: str) -> dict:
    total = int(len(df))
    missing_func = int(df["func"].isna().sum())
    empty_func = int(
        df["func"].dropna().astype(str).str.strip().eq("").sum()
    )
    valid_targets = df["target"].isin([0, 1])
    invalid_targets = int((~valid_targets).sum())

    target_counts = df.loc[valid_targets, "target"].astype(int).value_counts().to_dict()
    secure_count = int(target_counts.get(0, 0))
    insecure_count = int(target_counts.get(1, 0))

    funcs = df["func"].fillna("").astype(str)
    char_lengths = funcs.str.len()
    line_lengths = funcs.str.count("\n") + 1

    duplicate_within_split = int(funcs.duplicated(keep="first").sum())
    unique_funcs = int(funcs.nunique())

    return {
        "split": split_name,
        "sample_count": total,
        "secure_count": secure_count,
        "insecure_count": insecure_count,
        "secure_pct": round((secure_count / total) * 100, 2) if total else 0.0,
        "insecure_pct": round((insecure_count / total) * 100, 2) if total else 0.0,
        "missing_func_count": missing_func,
        "empty_func_count": empty_func,
        "invalid_target_count": invalid_targets,
        "duplicate_within_split": duplicate_within_split,
        "unique_functions": unique_funcs,
        "char_length": {
            "mean": round(float(char_lengths.mean()), 2) if total else 0.0,
            "median": round(float(char_lengths.median()), 2) if total else 0.0,
            "min": int(char_lengths.min()) if total else 0,
            "max": int(char_lengths.max()) if total else 0,
            "p95": round(float(np.percentile(char_lengths, 95)), 2) if total else 0.0,
        },
        "line_length": {
            "mean": round(float(line_lengths.mean()), 2) if total else 0.0,
            "min": int(line_lengths.min()) if total else 0,
            "max": int(line_lengths.max()) if total else 0,
        },
    }


def plot_class_distribution(stats: dict, out_path: Path) -> None:
    split_title = stats["split"].capitalize()
    labels = ["Secure (0)", "Insecure (1)"]
    counts = [stats["secure_count"], stats["insecure_count"]]
    colors = ["#2563EB", "#7C3AED"]

    fig, ax = plt.subplots(figsize=(6.5, 4.4), dpi=150)
    bars = ax.bar(labels, counts, color=colors, width=0.52, edgecolor="#1E293B")

    ax.set_title(
        f"{split_title} Split Class Distribution (n = {stats['sample_count']:,})",
        fontsize=12,
        fontweight="bold",
        pad=12,
    )
    ax.set_ylabel("Sample Count", fontsize=10)
    ax.grid(axis="y", linestyle="--", alpha=0.35)
    ax.set_axisbelow(True)
    ax.set_ylim(0, max(counts) * 1.18 if max(counts) > 0 else 10)

    for bar, count in zip(bars, counts):
        pct = (count / stats["sample_count"]) * 100 if stats["sample_count"] else 0.0
        ax.text(
            bar.get_x() + bar.get_width() / 2,
            bar.get_height() + max(counts) * 0.02,
            f"{count:,}\n({pct:.1f}%)",
            ha="center",
            va="bottom",
            fontsize=9,
            fontweight="semibold",
        )

    fig.tight_layout()
    fig.savefig(out_path, dpi=150)
    plt.close(fig)


def plot_length_distribution(split_frames: dict[str, pd.DataFrame], out_path: Path) -> None:
    all_lengths = pd.concat(
        [df["func"].fillna("").astype(str).str.len() for df in split_frames.values()],
        ignore_index=True,
    )
    upper_bound = float(np.percentile(all_lengths, 99))

    fig, ax = plt.subplots(figsize=(8.2, 4.8), dpi=150)
    palette = {
        "train": "#2563EB",
        "validation": "#06B6D4",
        "test": "#7C3AED",
    }

    for split in SPLITS:
        lengths = split_frames[split]["func"].fillna("").astype(str).str.len()
        clipped = lengths[lengths <= upper_bound]
        ax.hist(
            clipped,
            bins=45,
            alpha=0.45,
            density=True,
            label=f"{split.capitalize()} (mean={lengths.mean():.0f} chars)",
            color=palette[split],
            edgecolor="none",
        )

    ax.set_title(
        "Source-Code Function Character Length Distribution (<= 99th Percentile)",
        fontsize=11.5,
        fontweight="bold",
        pad=12,
    )
    ax.set_xlabel("Function Length (characters)", fontsize=10)
    ax.set_ylabel("Density", fontsize=10)
    ax.grid(axis="y", linestyle="--", alpha=0.35)
    ax.legend(frameon=True, fontsize=9)

    fig.tight_layout()
    fig.savefig(out_path, dpi=150)
    plt.close(fig)


def write_markdown_report(summary: dict, out_path: Path) -> None:
    splits = summary["splits"]
    overlap = summary["cross_split_duplicates"]

    lines = [
        "# Dataset Exploration Report — CodeXGLUE Defect Detection (Devign)",
        "",
        "## Overview",
        f"- **Dataset**: `{summary['dataset_id']}`",
        f"- **Total Samples**: {summary['overall']['total_samples']:,}",
        f"- **Total Secure (`0`)**: {summary['overall']['secure_count']:,} ({summary['overall']['secure_pct']}%)",
        f"- **Total Insecure (`1`)**: {summary['overall']['insecure_count']:,} ({summary['overall']['insecure_pct']}%)",
        "- **Language**: C programming language functions only.",
        "",
        "## Split Statistics",
        "",
        "| Split | Samples | Secure (0) | Insecure (1) | Missing/Empty Func | Invalid Target | Within-Split Duplicates | Mean Chars | Min / Max Chars |",
        "| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]

    for split in SPLITS:
        s = splits[split]
        missing_total = s["missing_func_count"] + s["empty_func_count"]
        lines.append(
            f"| {split.capitalize()} | {s['sample_count']:,} | "
            f"{s['secure_count']:,} ({s['secure_pct']}%) | "
            f"{s['insecure_count']:,} ({s['insecure_pct']}%) | "
            f"{missing_total:,} | {s['invalid_target_count']:,} | "
            f"{s['duplicate_within_split']:,} | "
            f"{s['char_length']['mean']:,.1f} | "
            f"{s['char_length']['min']:,} / {s['char_length']['max']:,} |"
        )

    lines.extend(
        [
            "",
            "## Cross-Split Duplicate Check",
            f"- Exact `func` strings appearing in both **Train & Validation**: {overlap['train_and_validation_unique']:,} unique functions ({overlap['validation_rows_in_train']:,} validation rows)",
            f"- Exact `func` strings appearing in both **Train & Test**: {overlap['train_and_test_unique']:,} unique functions ({overlap['test_rows_in_train']:,} test rows)",
            f"- Exact `func` strings appearing in both **Validation & Test**: {overlap['validation_and_test_unique']:,} unique functions",
            "",
            "## Key Observations",
            "1. The official Devign CodeXGLUE splits (`21,854` train / `2,732` validation / `2,732` test) are preserved without modification.",
            "2. Class balance is relatively close to balanced (~54% Secure / ~46% Insecure overall), though slight split-level variation exists.",
            "3. Function lengths vary substantially (right-skewed distribution from short helper functions up to very large C functions).",
            "4. Official splits are retained as published for reproducible benchmarking; any cross-split duplicate functions observed in the raw benchmark are documented above for transparency.",
            "",
            "## Generated Visualizations",
            "- `class_distribution_train.png`",
            "- `class_distribution_validation.png`",
            "- `class_distribution_test.png`",
            "- `code_length_distribution.png`",
        ]
    )

    out_path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def main() -> int:
    REPORTS_DIR.mkdir(parents=True, exist_ok=True)

    split_frames: dict[str, pd.DataFrame] = {}
    split_stats: dict[str, dict] = {}

    for split in SPLITS:
        parquet_path = RAW_DIR / f"{split}.parquet"
        if not parquet_path.is_file():
            raise FileNotFoundError(
                f"Missing raw split at {parquet_path}. Run download_dataset.py first."
            )
        df = pd.read_parquet(parquet_path)
        split_frames[split] = df
        split_stats[split] = analyze_split(df, split)

    train_funcs = set(split_frames["train"]["func"].fillna("").astype(str))
    val_series = split_frames["validation"]["func"].fillna("").astype(str)
    test_series = split_frames["test"]["func"].fillna("").astype(str)
    val_funcs = set(val_series)
    test_funcs = set(test_series)

    total_samples = sum(s["sample_count"] for s in split_stats.values())
    total_secure = sum(s["secure_count"] for s in split_stats.values())
    total_insecure = sum(s["insecure_count"] for s in split_stats.values())

    summary = {
        "dataset_id": "google/code_x_glue_cc_defect_detection",
        "overall": {
            "total_samples": total_samples,
            "secure_count": total_secure,
            "insecure_count": total_insecure,
            "secure_pct": round((total_secure / total_samples) * 100, 2) if total_samples else 0.0,
            "insecure_pct": round((total_insecure / total_samples) * 100, 2) if total_samples else 0.0,
        },
        "splits": split_stats,
        "cross_split_duplicates": {
            "train_and_validation_unique": len(train_funcs & val_funcs),
            "validation_rows_in_train": int(val_series.isin(train_funcs).sum()),
            "train_and_test_unique": len(train_funcs & test_funcs),
            "test_rows_in_train": int(test_series.isin(train_funcs).sum()),
            "validation_and_test_unique": len(val_funcs & test_funcs),
        },
    }

    (REPORTS_DIR / "eda_summary.json").write_text(
        json.dumps(summary, indent=2), encoding="utf-8"
    )

    plot_class_distribution(split_stats["train"], REPORTS_DIR / "class_distribution_train.png")
    plot_class_distribution(split_stats["validation"], REPORTS_DIR / "class_distribution_validation.png")
    plot_class_distribution(split_stats["test"], REPORTS_DIR / "class_distribution_test.png")
    plot_length_distribution(split_frames, REPORTS_DIR / "code_length_distribution.png")
    write_markdown_report(summary, REPORTS_DIR / "dataset_exploration_report.md")

    print(json.dumps(summary, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

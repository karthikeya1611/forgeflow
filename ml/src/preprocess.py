"""Preprocess the CodeXGLUE Devign dataset while preserving official splits."""

from __future__ import annotations

import json
from pathlib import Path

import pandas as pd

ML_ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = ML_ROOT / "data" / "raw"
PROCESSED_DIR = ML_ROOT / "data" / "processed"
SPLITS = ("train", "validation", "test")


def preprocess_split(df: pd.DataFrame, split_name: str) -> tuple[pd.DataFrame, dict]:
    initial_count = int(len(df))

    # Track unusable rows explicitly before filtering
    missing_mask = df["func"].isna()
    func_series = df["func"].fillna("").astype(str)
    # Preserve C syntax and symbols; normalize only CRLF line endings
    func_normalized = func_series.str.replace("\r\n", "\n", regex=False)
    empty_mask = (~missing_mask) & func_normalized.str.strip().eq("")
    invalid_target_mask = ~df["target"].isin([0, 1])

    unusable_mask = missing_mask | empty_mask | invalid_target_mask
    cleaned = df.loc[~unusable_mask].copy()

    cleaned["func"] = func_normalized.loc[~unusable_mask]
    cleaned["target"] = cleaned["target"].astype(int)

    # Keep only canonical columns required for downstream training/evaluation
    keep_cols = [
        col
        for col in ("id", "project", "commit_id", "target", "func")
        if col in cleaned.columns
    ]
    cleaned = cleaned[keep_cols].reset_index(drop=True)

    audit = {
        "split": split_name,
        "initial_count": initial_count,
        "retained_count": int(len(cleaned)),
        "removed_count": int(unusable_mask.sum()),
        "removal_reasons": {
            "missing_func": int(missing_mask.sum()),
            "empty_func": int(empty_mask.sum()),
            "invalid_target": int(invalid_target_mask.sum()),
        },
        "retained_class_counts": {
            "0_secure": int((cleaned["target"] == 0).sum()),
            "1_insecure": int((cleaned["target"] == 1).sum()),
        },
    }
    return cleaned, audit


def main() -> int:
    PROCESSED_DIR.mkdir(parents=True, exist_ok=True)
    audit_report = {
        "dataset_id": "google/code_x_glue_cc_defect_detection",
        "splits_preserved": True,
        "splits": {},
    }

    for split in SPLITS:
        raw_path = RAW_DIR / f"{split}.parquet"
        if not raw_path.is_file():
            raise FileNotFoundError(
                f"Raw split not found at {raw_path}. Run download_dataset.py first."
            )
        raw_df = pd.read_parquet(raw_path)
        cleaned_df, audit = preprocess_split(raw_df, split)

        out_path = PROCESSED_DIR / f"{split}.parquet"
        cleaned_df.to_parquet(out_path, index=False)
        audit_report["splits"][split] = audit

    audit_path = PROCESSED_DIR / "preprocessing_audit.json"
    audit_path.write_text(json.dumps(audit_report, indent=2), encoding="utf-8")

    print(json.dumps(audit_report, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

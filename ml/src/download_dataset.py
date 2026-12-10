"""Download the CodeXGLUE Defect Detection (Devign) dataset from Hugging Face."""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
from pathlib import Path

# Prevent interactive prompts and Xet transfer hangs on Windows
os.environ.setdefault("HF_HUB_DISABLE_XET", "1")
os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")
os.environ.setdefault("HF_DATASETS_TRUST_REMOTE_CODE", "1")

from datasets import load_dataset

DATASET_ID = "google/code_x_glue_cc_defect_detection"
ML_ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = ML_ROOT / "data" / "raw"
SPLITS = ("train", "validation", "test")


def raw_files_exist() -> bool:
    return all((RAW_DIR / f"{split}.parquet").is_file() for split in SPLITS)


def download_with_retries(max_retries: int = 3):
    last_error = None
    for attempt in range(1, max_retries + 1):
        try:
            print(
                f"Downloading {DATASET_ID} (attempt {attempt}/{max_retries})...",
                file=sys.stderr,
                flush=True,
            )
            try:
                return load_dataset(DATASET_ID, trust_remote_code=True)
            except TypeError:
                return load_dataset(DATASET_ID)
        except Exception as exc:  # noqa: BLE001
            last_error = exc
            print(
                f"Download attempt {attempt} failed: {exc}",
                file=sys.stderr,
                flush=True,
            )
            if attempt < max_retries:
                delay = 2**attempt
                print(f"Retrying in {delay}s...", file=sys.stderr, flush=True)
                time.sleep(delay)
    raise RuntimeError(
        f"Failed to download {DATASET_ID} after {max_retries} attempts: {last_error}"
    ) from last_error


def main() -> int:
    parser = argparse.ArgumentParser(description="Download CodeXGLUE Devign dataset")
    parser.add_argument(
        "--force",
        action="store_true",
        help="Re-download even if raw parquet files already exist",
    )
    parser.add_argument(
        "--retries",
        type=int,
        default=3,
        help="Maximum download attempts (default: 3)",
    )
    args = parser.parse_args()

    RAW_DIR.mkdir(parents=True, exist_ok=True)

    if not args.force and raw_files_exist():
        summary_path = RAW_DIR / "dataset_summary.json"
        print("Dataset raw files already exist in ml/data/raw/. Skipping download.")
        if summary_path.is_file():
            print(summary_path.read_text(encoding="utf-8"))
        return 0

    dataset = download_with_retries(max_retries=max(1, args.retries))

    split_counts = {}
    columns = {}
    for split in SPLITS:
        if split not in dataset:
            raise RuntimeError(f"Expected split '{split}' missing from dataset.")
        split_ds = dataset[split]
        out_path = RAW_DIR / f"{split}.parquet"
        split_ds.to_parquet(str(out_path))
        split_counts[split] = len(split_ds)
        columns[split] = list(split_ds.column_names)

    summary = {
        "dataset_id": DATASET_ID,
        "splits": split_counts,
        "total_samples": sum(split_counts.values()),
        "columns": columns,
        "label_mapping": {"0": "Secure", "1": "Insecure"},
    }
    summary_path = RAW_DIR / "dataset_summary.json"
    summary_path.write_text(json.dumps(summary, indent=2), encoding="utf-8")

    print("Dataset download complete:")
    print(json.dumps(summary, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

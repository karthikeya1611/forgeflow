"""Phase 2 Step 1: Dataset Quality Improvement & Clean Split Construction for v2.2.0.

Creates strictly isolated, cleaned training/validation datasets under ml/v2_2/data/:
  - devign_clean_train.parquet (removes trivial stubs & brace-less macro fragments; preserves commit_id)
  - devign_high_conf_train.parquet (commit_size <= 5 high-confidence Devign subset)
  - primevul_clean_train.parquet & primevul_clean_val.parquet
  - primevul_pairs_train.parquet & primevul_pairs_val.parquet (verified 1:1 pre-fix/post-fix semantic pairs)

Strictly preserves all existing datasets and NEVER uses independent_primevul_test.parquet for tuning.
"""
from __future__ import annotations

import difflib
import hashlib
import json
import re
from pathlib import Path

import pandas as pd

REPO_ROOT = Path(r"c:\Users\laksh\OneDrive\ドキュメント\Desktop\forgeflow")
GROUP_DIR = REPO_ROOT / "ml" / "data" / "processed" / "group_isolated"
V21_DATA = REPO_ROOT / "ml" / "v2_1" / "data"
V22_DATA = REPO_ROOT / "ml" / "v2_2" / "data"
V22_REPORTS = REPO_ROOT / "ml" / "v2_2" / "reports"

COMMENT_RE = re.compile(r"/\*.*?\*/|//[^\n]*", re.S)
TOK_RE = re.compile(
    r"[A-Za-z_][A-Za-z0-9_]*|[0-9]+|->|::|==|!=|<=|>=|&&|\|\||[{}()\[\];.,*&|+\-/%=<>!~^]"
)


def norm_nc(code: str) -> str:
    return " ".join(COMMENT_RE.sub(" ", str(code)).split())


def norm_ws(code: str) -> str:
    return " ".join(str(code).split())


def sha256_str(s: str) -> str:
    return hashlib.sha256(s.encode("utf-8", errors="replace")).hexdigest()


def extract_pairs(df: pd.DataFrame, split_name: str) -> tuple[pd.DataFrame, dict]:
    """Extract verified 1:1 (vuln target=1, fixed target=0) pairs inside unique commits."""
    work = df.copy()
    work["func_str"] = work["func"].fillna("").astype(str).str.replace("\r\n", "\n", regex=False)
    work["norm_nc"] = work["func_str"].map(norm_nc)

    pair_rows = []
    skipped_reasons = {
        "not_1v1_commit": 0,
        "missing_file_match": 0,
        "whitespace_or_comment_only_diff": 0,
        "too_short_or_empty": 0,
    }

    for cid, grp in work.groupby("commit_id", sort=False):
        if len(grp) != 2 or set(grp["target"].tolist()) != {0, 1}:
            skipped_reasons["not_1v1_commit"] += 1
            continue

        row_vul = grp[grp["target"] == 1].iloc[0]
        row_fix = grp[grp["target"] == 0].iloc[0]

        if str(row_vul.get("file_name", "")) != str(row_fix.get("file_name", "")):
            skipped_reasons["missing_file_match"] += 1
            continue

        if row_vul["norm_nc"] == row_fix["norm_nc"]:
            skipped_reasons["whitespace_or_comment_only_diff"] += 1
            continue

        fv = row_vul["func_str"]
        ff = row_fix["func_str"]
        if len(TOK_RE.findall(COMMENT_RE.sub(" ", fv))) < 8 or len(TOK_RE.findall(COMMENT_RE.sub(" ", ff))) < 8:
            skipped_reasons["too_short_or_empty"] += 1
            continue

        # Count changed lines to verify genuine semantic patch
        v_lines = [ln.strip() for ln in fv.splitlines() if ln.strip()]
        f_lines = [ln.strip() for ln in ff.splitlines() if ln.strip()]
        sm = difflib.SequenceMatcher(None, v_lines, f_lines)
        changed_ops = [op for op in sm.get_opcodes() if op[0] != "equal"]
        n_changed_lines = sum(max(op[2] - op[1], op[4] - op[3]) for op in changed_ops)

        pair_rows.append(
            {
                "commit_id": str(cid),
                "project": str(row_vul["project"]),
                "file_name": str(row_vul.get("file_name", "")),
                "cwe": str(row_vul.get("cwe", "")),
                "cve": str(row_vul.get("cve", "")),
                "is_cpp_ext": bool(row_vul.get("is_cpp_ext", False)),
                "func_vuln": fv,
                "func_fixed": ff,
                "len_vuln": len(fv),
                "len_fixed": len(ff),
                "changed_lines_est": int(n_changed_lines),
            }
        )

    pairs_df = pd.DataFrame(pair_rows)
    stats = {
        "split": split_name,
        "input_rows": int(len(df)),
        "input_unique_commits": int(df["commit_id"].nunique()),
        "verified_semantic_pairs": int(len(pairs_df)),
        "unique_projects_in_pairs": int(pairs_df["project"].nunique()) if len(pairs_df) else 0,
        "median_changed_lines": float(pairs_df["changed_lines_est"].median()) if len(pairs_df) else 0.0,
        "pct_small_patch_le_5_lines": round(float((pairs_df["changed_lines_est"] <= 5).mean()), 4) if len(pairs_df) else 0.0,
        "skipped_commit_reasons": skipped_reasons,
    }
    return pairs_df, stats


def main() -> int:
    V22_DATA.mkdir(parents=True, exist_ok=True)
    V22_REPORTS.mkdir(parents=True, exist_ok=True)

    # 1. Clean Devign training dataset (group_isolated/train & validation)
    dev_tr = pd.read_parquet(GROUP_DIR / "train.parquet").copy()
    dev_va = pd.read_parquet(GROUP_DIR / "validation.parquet").copy()

    dev_tr["func_str"] = dev_tr["func"].fillna("").astype(str).str.replace("\r\n", "\n", regex=False)
    dev_tr["tok_count"] = dev_tr["func_str"].map(lambda s: len(TOK_RE.findall(COMMENT_RE.sub(" ", s))))
    dev_tr["has_braces"] = dev_tr["func_str"].map(lambda s: ("{" in s) and ("}" in s))
    dev_tr["commit_size"] = dev_tr["commit_id"].map(dev_tr["commit_id"].value_counts())
    dev_tr["hash_nc"] = dev_tr["func_str"].map(lambda s: sha256_str(norm_nc(s)))

    # Exclude provably incomplete / trivial stubs (<12 tokens or missing function braces)
    valid_mask = dev_tr["has_braces"] & (dev_tr["tok_count"] >= 12)
    removed_stubs_incomplete = dev_tr[~valid_mask]
    dev_clean_tr = dev_tr[valid_mask].drop_duplicates(subset=["hash_nc"]).reset_index(drop=True)
    dev_high_conf_tr = dev_clean_tr[dev_clean_tr["commit_size"] <= 5].reset_index(drop=True)

    dev_clean_tr[["id", "project", "commit_id", "target", "func", "commit_size", "tok_count"]].to_parquet(
        V22_DATA / "devign_clean_train.parquet", index=False
    )
    dev_high_conf_tr[["id", "project", "commit_id", "target", "func", "commit_size", "tok_count"]].to_parquet(
        V22_DATA / "devign_high_conf_train.parquet", index=False
    )

    # Mark high-confidence singleton slice on Devign validation WITHOUT removing samples from canonical val
    dev_va_annot = dev_va.copy()
    dev_va_annot["commit_size"] = dev_va_annot["commit_id"].map(dev_va_annot["commit_id"].value_counts())
    dev_va_annot.to_parquet(V22_DATA / "devign_val_canonical.parquet", index=False)

    # 2. Clean PrimeVul single-function + paired 1:1 datasets (train & valid pilots only)
    pv_tr = pd.read_parquet(V21_DATA / "primevul_train_pilot.parquet").copy()
    pv_va = pd.read_parquet(V21_DATA / "primevul_valid_pilot.parquet").copy()

    # Deduplicate same comment/whitespace-normalized code within splits, keeping clean braces where present
    for name, df in [("train", pv_tr), ("val", pv_va)]:
        df["func_str"] = df["func"].fillna("").astype(str).str.replace("\r\n", "\n", regex=False)
        df["tok_count"] = df["func_str"].map(lambda s: len(TOK_RE.findall(COMMENT_RE.sub(" ", s))))
        df["has_braces"] = df["func_str"].map(lambda s: ("{" in s) and ("}" in s))

    pv_clean_tr = pv_tr[(pv_tr["tok_count"] >= 8) & (pv_tr["has_braces"])].reset_index(drop=True)
    pv_clean_va = pv_va.copy()  # preserve full validation split fairly for identical comparisons

    pv_clean_tr.drop(columns=["func_str", "tok_count", "has_braces"]).to_parquet(
        V22_DATA / "primevul_clean_train.parquet", index=False
    )
    pv_clean_va.drop(columns=["func_str", "tok_count", "has_braces"]).to_parquet(
        V22_DATA / "primevul_clean_val.parquet", index=False
    )

    pairs_tr, pair_tr_stats = extract_pairs(pv_clean_tr, "primevul_pairs_train")
    pairs_va, pair_va_stats = extract_pairs(pv_clean_va, "primevul_pairs_val")

    pairs_tr.to_parquet(V22_DATA / "primevul_pairs_train.parquet", index=False)
    pairs_va.to_parquet(V22_DATA / "primevul_pairs_val.parquet", index=False)

    # 3. Leakage assertions (commit_id + hash_nc isolation across train vs val)
    tr_commits = set(dev_clean_tr["commit_id"].astype(str)) | set(pv_clean_tr["commit_id"].astype(str))
    va_commits = set(dev_va["commit_id"].astype(str)) | set(pv_clean_va["commit_id"].astype(str))
    shared_commits = tr_commits & va_commits
    assert len(shared_commits) == 0, f"Commit leakage between clean train and val: {len(shared_commits)}"

    pair_tr_cids = set(pairs_tr["commit_id"])
    pair_va_cids = set(pairs_va["commit_id"])
    assert len(pair_tr_cids & pair_va_cids) == 0, "Pair commit leakage!"

    # Also check commit isolation against independent holdout WITHOUT inspecting holdout targets/labels
    holdout_meta = pd.read_parquet(V21_DATA / "independent_primevul_test.parquet", columns=["commit_id", "project"])
    holdout_cids = set(holdout_meta["commit_id"].astype(str))
    assert len(tr_commits & holdout_cids) == 0, "Train vs holdout commit overlap!"
    assert len(va_commits & holdout_cids) == 0, "Val vs holdout commit overlap!"

    report = {
        "devign_cleaning": {
            "raw_train_rows": int(len(dev_tr)),
            "removed_braceless_or_trivial_stubs": int(len(removed_stubs_incomplete)),
            "removed_breakdown": {
                "missing_braces": int((~dev_tr["has_braces"]).sum()),
                "trivial_lt_12_tokens": int((dev_tr["tok_count"] < 12).sum()),
            },
            "devign_clean_train_rows": int(len(dev_clean_tr)),
            "devign_clean_train_insecure_rate": round(float(dev_clean_tr["target"].mean()), 4),
            "devign_high_conf_commit_le5_rows": int(len(dev_high_conf_tr)),
            "devign_high_conf_insecure_rate": round(float(dev_high_conf_tr["target"].mean()), 4),
            "devign_val_canonical_rows": int(len(dev_va_annot)),
            "devign_val_singleton_rows": int((dev_va_annot["commit_size"] == 1).sum()),
        },
        "primevul_cleaning": {
            "raw_pilot_train_rows": int(len(pv_tr)),
            "primevul_clean_train_rows": int(len(pv_clean_tr)),
            "primevul_clean_val_rows": int(len(pv_clean_va)),
            "pairs_train_stats": pair_tr_stats,
            "pairs_val_stats": pair_va_stats,
        },
        "leakage_checks": {
            "train_vs_val_shared_commits": len(shared_commits),
            "pair_train_vs_val_shared_commits": len(pair_tr_cids & pair_va_cids),
            "train_vs_independent_holdout_shared_commits": len(tr_commits & holdout_cids),
            "val_vs_independent_holdout_shared_commits": len(va_commits & holdout_cids),
        },
    }

    (V22_REPORTS / "dataset_quality_report.json").write_text(
        json.dumps(report, indent=2), encoding="utf-8"
    )
    print(json.dumps(report, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

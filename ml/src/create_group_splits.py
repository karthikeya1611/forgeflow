"""ML Stage 2: Dataset quality improvement and commit-group-isolated splitting.

Preserves all original datasets under ml/data/processed/{train,validation,test}.parquet
and writes new group-isolated splits and full audit trails to:
    ml/data/processed/group_isolated/
"""

from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path

import pandas as pd

ML_ROOT = Path(__file__).resolve().parent.parent
PROCESSED_DIR = ML_ROOT / "data" / "processed"
OUT_DIR = PROCESSED_DIR / "group_isolated"
REPORTS_DIR = ML_ROOT / "reports"
SPLITS = ("train", "validation", "test")
CANONICAL_COLS = ["id", "project", "commit_id", "target", "func"]
TARGET_RATIOS = {"train": 0.80, "validation": 0.10, "test": 0.10}


def sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def normalize_whitespace(text: str) -> str:
    return " ".join(text.split())


def strip_comments_and_whitespace(text: str) -> str:
    no_block = re.sub(r"/\*.*?\*/", " ", text, flags=re.S)
    no_line = re.sub(r"//[^\n]*", " ", no_block)
    return " ".join(no_line.split())


def file_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 16), b""):
            h.update(chunk)
    return h.hexdigest()


def split_summary(df: pd.DataFrame) -> dict:
    total = int(len(df))
    sec = int((df["target"] == 0).sum())
    insec = int((df["target"] == 1).sum())
    proj_counts = {str(k): int(v) for k, v in df["project"].value_counts().items()}
    proj_rates = {}
    for proj in sorted(df["project"].unique()):
        sub = df[df["project"] == proj]
        proj_rates[str(proj)] = {
            "count": int(len(sub)),
            "share": round(float(len(sub) / total), 4) if total else 0.0,
            "secure_0": int((sub["target"] == 0).sum()),
            "insecure_1": int((sub["target"] == 1).sum()),
            "insecure_rate": round(float((sub["target"] == 1).mean()), 4),
        }
    return {
        "rows": total,
        "unique_commit_ids": int(df["commit_id"].nunique()),
        "class_counts": {"0_secure": sec, "1_insecure": insec},
        "insecure_rate": round(float(insec / total), 4) if total else 0.0,
        "project_counts": proj_counts,
        "by_project": proj_rates,
    }


def allocate_stratum_groups(stratum_df: pd.DataFrame) -> dict[str, str]:
    """Deterministically pack commit_id groups into train/validation/test (80/10/10)."""
    grp_sizes = (
        stratum_df.groupby("commit_id")
        .size()
        .reset_index(name="n")
    )
    grp_sizes["tie"] = grp_sizes["commit_id"].map(sha256_text)
    grp_sizes = grp_sizes.sort_values(by=["n", "tie"], ascending=[False, True])

    total_rows = int(len(stratum_df))
    desired = {s: total_rows * r for s, r in TARGET_RATIOS.items()}
    current = {s: 0 for s in SPLITS}
    assignment: dict[str, str] = {}

    for row in grp_sizes.itertuples(index=False):
        # Normalized remaining capacity: higher means further behind target quota
        chosen = max(
            SPLITS,
            key=lambda s: (
                (desired[s] - current[s]) / max(desired[s], 1.0),
                -TARGET_RATIOS[s],  # prefer filling smaller validation/test quotas cleanly on exact ties
                s,
            ),
        )
        assignment[row.commit_id] = chosen
        current[chosen] += int(row.n)

    return assignment


def main() -> int:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    REPORTS_DIR.mkdir(parents=True, exist_ok=True)

    # Snapshot original file hashes to verify immutability after Stage 2
    orig_hashes_before = {
        s: file_sha256(PROCESSED_DIR / f"{s}.parquet") for s in SPLITS
    }

    frames = []
    orig_stats = {}
    for s in SPLITS:
        df = pd.read_parquet(PROCESSED_DIR / f"{s}.parquet")
        orig_stats[s] = split_summary(df)
        df = df.copy()
        df["orig_split"] = s
        frames.append(df)

    full = pd.concat(frames, ignore_index=True)

    # Sanity checks on source columns
    assert full["func"].isna().sum() == 0, "Unexpected null func"
    assert (full["commit_id"].astype(str).str.strip() == "").sum() == 0, "Empty commit_id"
    assert (full.groupby("commit_id")["project"].nunique() > 1).sum() == 0, "Multi-project commit_id"
    assert (full.groupby("commit_id")["target"].nunique() > 1).sum() == 0, "Mixed-label commit_id"

    full["hash_exact"] = full["func"].map(sha256_text)
    full["_norm_ws"] = full["func"].map(normalize_whitespace)
    full["_norm_nc"] = full["func"].map(strip_comments_and_whitespace)
    assert (full["_norm_nc"].str.len() == 0).sum() == 0, "Comment stripping yielded empty code"
    full["hash_ws"] = full["_norm_ws"].map(sha256_text)
    full["hash_nc"] = full["_norm_nc"].map(sha256_text)

    # 1. Identify exact, whitespace-normalized, and comment-stripped conflicting groups
    nc_target_nu = full.groupby("hash_nc")["target"].nunique()
    exact_conf_hashes = set(full.groupby("hash_exact")["target"].nunique().loc[lambda x: x > 1].index)
    ws_conf_hashes = set(full.groupby("hash_ws")["target"].nunique().loc[lambda x: x > 1].index)
    nc_conf_hashes = set(nc_target_nu[nc_target_nu > 1].index)

    conf_mask = full["hash_nc"].isin(nc_conf_hashes)
    conf_df = full.loc[conf_mask].copy()

    def conflict_tier(row) -> str:
        if row["hash_exact"] in exact_conf_hashes:
            return "exact_identical_code_label_tie"
        if row["hash_ws"] in ws_conf_hashes:
            return "whitespace_only_diff_label_tie"
        return "comment_only_diff_label_tie"

    conf_df["exclusion_reason"] = conf_df.apply(conflict_tier, axis=1)
    conf_out = conf_df[
        ["id", "orig_split", "project", "commit_id", "target", "exclusion_reason", "hash_exact", "hash_ws", "hash_nc", "func"]
    ].sort_values(by=["hash_nc", "target", "id"]).reset_index(drop=True)
    conf_out.to_parquet(OUT_DIR / "excluded_conflicting_samples.parquet", index=False)

    non_conf = full.loc[~conf_mask].copy()

    # 2. Deduplicate remaining same-label duplicates using hash_nc (preserving lowest id)
    non_conf = non_conf.sort_values(by=["id"], ascending=True).reset_index(drop=True)
    canonical_map = non_conf.groupby("hash_nc")["id"].first().to_dict()
    dup_mask = non_conf.duplicated(subset=["hash_nc"], keep="first")

    removed_dups = non_conf.loc[dup_mask, ["id", "orig_split", "project", "commit_id", "target", "hash_exact", "hash_ws", "hash_nc", "func"]].copy()
    removed_dups["kept_canonical_id"] = removed_dups["hash_nc"].map(canonical_map)
    removed_dups["removal_reason"] = "same_label_whitespace_normalized_duplicate"
    removed_dups = removed_dups.reset_index(drop=True)
    removed_dups.to_parquet(OUT_DIR / "removed_same_label_duplicates.parquet", index=False)

    clean_pool = non_conf.loc[~dup_mask].copy().reset_index(drop=True)

    # Assert complete uniqueness in clean_pool before splitting
    assert clean_pool["hash_exact"].is_unique
    assert clean_pool["hash_ws"].is_unique
    assert clean_pool["hash_nc"].is_unique
    assert clean_pool["id"].is_unique

    # 3. Stratified Group Split by commit_id across 4 (project, target) strata
    commit_to_split: dict[str, str] = {}
    for (proj, tgt), stratum in clean_pool.groupby(["project", "target"]):
        stratum_assign = allocate_stratum_groups(stratum)
        commit_to_split.update(stratum_assign)

    clean_pool["new_split"] = clean_pool["commit_id"].map(commit_to_split)
    assert clean_pool["new_split"].isin(SPLITS).all()

    new_dfs = {}
    new_stats = {}
    for s in SPLITS:
        sub = (
            clean_pool.loc[clean_pool["new_split"] == s, CANONICAL_COLS]
            .sort_values(by="id")
            .reset_index(drop=True)
        )
        sub.to_parquet(OUT_DIR / f"{s}.parquet", index=False)
        new_dfs[s] = clean_pool.loc[clean_pool["new_split"] == s].copy()
        new_stats[s] = split_summary(sub)

    # 4. Strict leakage & immutability assertions
    leakage_checks = {}
    for i, s1 in enumerate(SPLITS):
        for s2 in SPLITS[i + 1 :]:
            d1, d2 = new_dfs[s1], new_dfs[s2]
            cid_ov = len(set(d1["commit_id"]) & set(d2["commit_id"]))
            id_ov = len(set(d1["id"]) & set(d2["id"]))
            ex_ov = len(set(d1["hash_exact"]) & set(d2["hash_exact"]))
            ws_ov = len(set(d1["hash_ws"]) & set(d2["hash_ws"]))
            nc_ov = len(set(d1["hash_nc"]) & set(d2["hash_nc"]))
            assert cid_ov == 0, f"commit_id leakage {s1}-{s2}: {cid_ov}"
            assert id_ov == 0, f"id leakage {s1}-{s2}: {id_ov}"
            assert ex_ov == 0, f"exact leakage {s1}-{s2}: {ex_ov}"
            assert ws_ov == 0, f"ws leakage {s1}-{s2}: {ws_ov}"
            assert nc_ov == 0, f"nc leakage {s1}-{s2}: {nc_ov}"
            leakage_checks[f"{s1}_vs_{s2}"] = {
                "shared_commit_ids": cid_ov,
                "shared_ids": id_ov,
                "exact_code_overlaps": ex_ov,
                "whitespace_norm_overlaps": ws_ov,
                "comment_stripped_norm_overlaps": nc_ov,
            }

    orig_hashes_after = {
        s: file_sha256(PROCESSED_DIR / f"{s}.parquet") for s in SPLITS
    }
    assert orig_hashes_before == orig_hashes_after, "Original processed files were modified!"

    # Original cross-split overlap baseline for comparison
    orig_split_sets = {
        s: full[full["orig_split"] == s] for s in SPLITS
    }
    orig_leakage = {}
    for i, s1 in enumerate(SPLITS):
        for s2 in SPLITS[i + 1 :]:
            d1, d2 = orig_split_sets[s1], orig_split_sets[s2]
            orig_leakage[f"{s1}_vs_{s2}"] = {
                "shared_commit_ids": len(set(d1["commit_id"]) & set(d2["commit_id"])),
                "exact_code_overlaps": len(set(d1["hash_exact"]) & set(d2["hash_exact"])),
                "whitespace_norm_overlaps": len(set(d1["hash_ws"]) & set(d2["hash_ws"])),
                "comment_stripped_norm_overlaps": len(set(d1["hash_nc"]) & set(d2["hash_nc"])),
            }

    audit = {
        "stage": "ML Stage 2 - Dataset Quality Improvement & Group-Isolated Splitting",
        "grouping_key": "commit_id",
        "grouping_key_validation": {
            "total_rows_audited": int(len(full)),
            "unique_commit_ids_original": int(full["commit_id"].nunique()),
            "missing_or_empty_commit_ids": 0,
            "commit_ids_spanning_multiple_projects": 0,
            "commit_ids_with_mixed_labels": 0,
            "original_commit_ids_crossing_splits": int((full.groupby("commit_id")["orig_split"].nunique() > 1).sum()),
            "original_rows_in_cross_split_commits": int(
                full["commit_id"].isin(
                    full.groupby("commit_id")["orig_split"].nunique().loc[lambda x: x > 1].index
                ).sum()
            ),
        },
        "cleaning_summary": {
            "original_total_rows": int(len(full)),
            "excluded_conflicting_rows": int(len(conf_out)),
            "conflicting_breakdown": {
                str(k): int(v) for k, v in conf_out["exclusion_reason"].value_counts().items()
            },
            "removed_same_label_duplicate_rows": int(len(removed_dups)),
            "clean_retained_total_rows": int(len(clean_pool)),
            "clean_unique_commit_ids": int(clean_pool["commit_id"].nunique()),
        },
        "original_splits": orig_stats,
        "new_group_isolated_splits": new_stats,
        "original_cross_split_leakage": orig_leakage,
        "new_cross_split_leakage": leakage_checks,
        "original_files_preserved_sha256": orig_hashes_after,
    }

    (OUT_DIR / "group_split_audit.json").write_text(
        json.dumps(audit, indent=2), encoding="utf-8"
    )
    print(json.dumps(audit, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

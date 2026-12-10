"""Phase 1: Dataset Quality Audit, Function Label Assessment & PrimeVul Provenance/Overlap Audit."""

from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path

import pandas as pd

REPO_ROOT = Path(r"c:\Users\laksh\OneDrive\ドキュメント\Desktop\forgeflow")
GROUP_DIR = REPO_ROOT / "ml" / "data" / "processed" / "group_isolated"
PV_RAW_DIR = REPO_ROOT / "ml" / "v2_1" / "data" / "primevul_raw"
OUT_DATA_DIR = REPO_ROOT / "ml" / "v2_1" / "data"
REPORTS_DIR = REPO_ROOT / "ml" / "v2_1" / "reports"

COMMENT_RE = re.compile(r"/\*.*?\*/|//[^\n]*", re.S)
TOK_RE = re.compile(r"[A-Za-z_][A-Za-z0-9_]*|[0-9]+|->|==|!=|<=|>=|&&|\|\||[{}()\[\];.,*&|+\-/%=<>!~^]")


def norm_nc(code: str) -> str:
    no_c = COMMENT_RE.sub(" ", str(code))
    return " ".join(no_c.split())


def sha(s: str) -> str:
    return hashlib.sha256(s.encode("utf-8", errors="replace")).hexdigest()


def load_jsonl(path: Path) -> pd.DataFrame:
    rows = []
    with path.open("r", encoding="utf-8") as f:
        for line in f:
            if line.strip():
                rows.append(json.loads(line))
    return pd.DataFrame(rows)


def main() -> int:
    REPORTS_DIR.mkdir(parents=True, exist_ok=True)
    OUT_DATA_DIR.mkdir(parents=True, exist_ok=True)

    # 1. Load Devign group_isolated splits
    dev_tr = pd.read_parquet(GROUP_DIR / "train.parquet")
    dev_va = pd.read_parquet(GROUP_DIR / "validation.parquet")
    dev_te = pd.read_parquet(GROUP_DIR / "test.parquet")
    dev_full = pd.concat([dev_tr.assign(split="train"), dev_va.assign(split="validation"), dev_te.assign(split="test")], ignore_index=True)

    dev_cids = set(dev_full["commit_id"].astype(str))
    dev_projs = {str(p).lower() for p in dev_full["project"].unique()}
    dev_exact_hashes = set(dev_full["func"].astype(str).map(sha))
    dev_nc_hashes = set(dev_full["func"].astype(str).map(lambda s: sha(norm_nc(s))))

    # 2. Function-level quality assessment on Devign group_isolated/train
    tr_cid_counts = dev_tr["commit_id"].map(dev_tr["commit_id"].value_counts())
    tr_tok_counts = dev_tr["func"].astype(str).map(lambda s: len(TOK_RE.findall(COMMENT_RE.sub(" ", s))))
    tr_has_body = dev_tr["func"].astype(str).map(lambda s: "{" in s and "}" in s)

    quality_audit = {
        "devign_train_total": int(len(dev_tr)),
        "devign_train_unique_commits": int(dev_tr["commit_id"].nunique()),
        "commit_size_tiers": {
            "singleton_1": int((tr_cid_counts == 1).sum()),
            "small_2_5": int(((tr_cid_counts >= 2) & (tr_cid_counts <= 5)).sum()),
            "medium_6_20": int(((tr_cid_counts >= 6) & (tr_cid_counts <= 20)).sum()),
            "large_gt20": int((tr_cid_counts > 20).sum()),
        },
        "trivial_or_stub_lt12_tokens": {
            "count": int((tr_tok_counts < 12).sum()),
            "target_0": int(((tr_tok_counts < 12) & (dev_tr["target"] == 0)).sum()),
            "target_1_insecure": int(((tr_tok_counts < 12) & (dev_tr["target"] == 1)).sum()),
        },
        "trivial_lt12_tokens_in_multi_func_commits": {
            "count": int(((tr_tok_counts < 12) & (tr_cid_counts >= 2)).sum()),
            "target_1_insecure": int(((tr_tok_counts < 12) & (tr_cid_counts >= 2) & (dev_tr["target"] == 1)).sum()),
        },
        "missing_braces_incomplete_header_or_macro": int((~tr_has_body).sum()),
    }

    # 3. Audit PrimeVul Paired splits
    pv = {}
    pv_stats = {}
    for s, fname in [
        ("train", "primevul_train_paired.jsonl"),
        ("validation", "primevul_valid_paired.jsonl"),
        ("test", "primevul_test_paired.jsonl"),
    ]:
        df = load_jsonl(PV_RAW_DIR / fname)
        df["func_str"] = df["func"].fillna("").astype(str).str.replace("\r\n", "\n", regex=False)
        df["hash_exact"] = df["func_str"].map(sha)
        df["hash_nc"] = df["func_str"].map(lambda x: sha(norm_nc(x)))
        df["proj_lower"] = df["project"].fillna("").astype(str).str.lower()
        df["commit_str"] = df["commit_id"].fillna("").astype(str)
        df["is_cpp_ext"] = df["file_name"].fillna("").astype(str).str.lower().str.endswith((".cpp", ".cc", ".cxx", ".hpp", ".hh", ".hxx"))
        pv[s] = df

        pv_stats[s] = {
            "rows": int(len(df)),
            "target_counts": {str(k): int(v) for k, v in df["target"].value_counts().items()},
            "unique_projects": int(df["project"].nunique()),
            "unique_commits": int(df["commit_str"].nunique()),
            "top_10_projects": {str(k): int(v) for k, v in df["project"].value_counts().head(10).items()},
            "cpp_extension_rows": int(df["is_cpp_ext"].sum()),
            "rows_with_cve": int((df["cve"].fillna("None").astype(str) != "None").sum()),
            "rows_with_cwe": int(df["cwe"].map(lambda c: isinstance(c, list) and len(c) > 0).sum()),
            "overlap_with_devign": {
                "same_project_ffmpeg_or_qemu_rows": int(df["proj_lower"].isin(dev_projs).sum()),
                "shared_commit_ids": int(len(set(df["commit_str"]) & dev_cids)),
                "exact_func_overlaps": int(df["hash_exact"].isin(dev_exact_hashes).sum()),
                "norm_nc_overlaps": int(df["hash_nc"].isin(dev_nc_hashes).sum()),
            },
        }

    # Check cross-split overlaps inside PrimeVul itself
    pv_cross = {}
    for a, b in [("train", "validation"), ("train", "test"), ("validation", "test")]:
        da, db = pv[a], pv[b]
        shared_projs = set(da["proj_lower"]) & set(db["proj_lower"])
        pv_cross[f"{a}_vs_{b}"] = {
            "shared_projects_count": len(shared_projs),
            "shared_commit_ids": len(set(da["commit_str"]) & set(db["commit_str"])),
            "shared_exact_funcs": len(set(da["hash_exact"]) & set(db["hash_exact"])),
            "shared_norm_nc_funcs": len(set(da["hash_nc"]) & set(db["hash_nc"])),
            "db_rows_in_disjoint_projects": int((~db["proj_lower"].isin(set(da["proj_lower"]))).sum()),
        }

    # Construct clean deduplicated PrimeVul pilot splits & strictly independent test pool
    # Rule for pilot train/valid: remove FFmpeg/qemu (keep Devign benchmark domain separate!) and deduplicate vs Devign & internal conflicts
    seen_nc_hashes = set(dev_nc_hashes)
    tr_clean = pv["train"].copy()
    tr_clean = tr_clean[
        (~tr_clean["proj_lower"].isin(dev_projs))
        & (~tr_clean["commit_str"].isin(dev_cids))
        & (~tr_clean["hash_nc"].isin(seen_nc_hashes))
    ].copy()
    # Drop any conflicting labels inside PrimeVul train
    conf_tr = set(tr_clean.groupby("hash_nc")["target"].nunique().loc[lambda x: x > 1].index)
    tr_clean = tr_clean[~tr_clean["hash_nc"].isin(conf_tr)].drop_duplicates(subset=["hash_nc"]).reset_index(drop=True)
    tr_pilot_cids = set(tr_clean["commit_str"])
    tr_pilot_projs = set(tr_clean["proj_lower"])
    seen_nc_hashes |= set(tr_clean["hash_nc"])

    va_clean = pv["validation"].copy()
    va_clean = va_clean[
        (~va_clean["proj_lower"].isin(dev_projs))
        & (~va_clean["commit_str"].isin(dev_cids | tr_pilot_cids))
        & (~va_clean["hash_nc"].isin(seen_nc_hashes))
    ].copy()
    conf_va = set(va_clean.groupby("hash_nc")["target"].nunique().loc[lambda x: x > 1].index)
    va_clean = va_clean[~va_clean["hash_nc"].isin(conf_va)].drop_duplicates(subset=["hash_nc"]).reset_index(drop=True)
    va_pilot_cids = set(va_clean["commit_str"])
    va_pilot_projs = set(va_clean["proj_lower"])
    seen_nc_hashes |= set(va_clean["hash_nc"])

    # Independent Phase 8 benchmark from PrimeVul test_paired:
    # Strictly exclude Devign (FFmpeg/qemu), strictly exclude any commit or hash in Devign or PV train/valid,
    # AND split into:
    #   (A) repo_disjoint subset (projects NEVER seen in Devign OR PrimeVul train/valid!)
    #   (B) full commit-isolated cross-time subset (seen repos in PrimeVul train, but future unseen commits)
    te_clean = pv["test"].copy()
    te_clean = te_clean[
        (~te_clean["proj_lower"].isin(dev_projs))
        & (~te_clean["commit_str"].isin(dev_cids | tr_pilot_cids | va_pilot_cids))
        & (~te_clean["hash_nc"].isin(seen_nc_hashes))
    ].copy()
    conf_te = set(te_clean.groupby("hash_nc")["target"].nunique().loc[lambda x: x > 1].index)
    te_clean = te_clean[~te_clean["hash_nc"].isin(conf_te)].drop_duplicates(subset=["hash_nc"]).reset_index(drop=True)
    te_clean["repo_seen_in_pv_train_val"] = te_clean["proj_lower"].isin(tr_pilot_projs | va_pilot_projs)

    def to_canonical(df_in: pd.DataFrame) -> pd.DataFrame:
        out = pd.DataFrame({
            "id": df_in["idx"].astype(str),
            "project": df_in["project"].astype(str),
            "commit_id": df_in["commit_str"].astype(str),
            "target": df_in["target"].astype(int),
            "func": df_in["func_str"].astype(str),
            "file_name": df_in["file_name"].fillna("").astype(str),
            "cve": df_in["cve"].fillna("").astype(str),
            "cwe": df_in["cwe"].map(lambda c: ",".join(c) if isinstance(c, list) else str(c)),
            "is_cpp_ext": df_in["is_cpp_ext"].astype(bool),
        })
        if "repo_seen_in_pv_train_val" in df_in.columns:
            out["repo_seen_in_pv_train_val"] = df_in["repo_seen_in_pv_train_val"].astype(bool)
        return out

    to_canonical(tr_clean).to_parquet(OUT_DATA_DIR / "primevul_train_pilot.parquet", index=False)
    to_canonical(va_clean).to_parquet(OUT_DATA_DIR / "primevul_valid_pilot.parquet", index=False)
    te_canon = to_canonical(te_clean)
    te_canon.to_parquet(OUT_DATA_DIR / "independent_primevul_test.parquet", index=False)

    summary = {
        "phase": "Phase 1 - Dataset Quality & PrimeVul Integration Pilot Audit",
        "devign_quality_audit": quality_audit,
        "primevul_provenance": {
            "source": "colin/PrimeVul (mirror of DLVulDet/PrimeVul, ICSE 2025)",
            "license": "MIT (dataset compilation; underlying snippets retain original OSS repo licenses)",
            "splits_audited": pv_stats,
            "primevul_internal_cross_split": pv_cross,
        },
        "clean_pilot_artifacts_saved": {
            "primevul_train_pilot_rows": int(len(tr_clean)),
            "primevul_train_pilot_targets": {str(k): int(v) for k, v in tr_clean["target"].value_counts().items()},
            "primevul_valid_pilot_rows": int(len(va_clean)),
            "primevul_valid_pilot_targets": {str(k): int(v) for k, v in va_clean["target"].value_counts().items()},
            "independent_primevul_test_rows": int(len(te_canon)),
            "independent_primevul_test_targets": {str(k): int(v) for k, v in te_canon["target"].value_counts().items()},
            "independent_test_repo_disjoint_rows": int((~te_canon["repo_seen_in_pv_train_val"]).sum()),
            "independent_test_repo_disjoint_targets": {
                str(k): int(v) for k, v in te_canon.loc[~te_canon["repo_seen_in_pv_train_val"], "target"].value_counts().items()
            },
            "independent_test_unique_repos": int(te_canon["project"].nunique()),
            "independent_test_disjoint_repos_count": int(te_canon.loc[~te_canon["repo_seen_in_pv_train_val"], "project"].nunique()),
        },
    }

    (REPORTS_DIR / "phase1_dataset_quality_report.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
    print(json.dumps(summary, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

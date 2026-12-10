# ForgeFlow ML Stage 2 — Dataset Quality Improvement & Leakage-Safe Splitting Report

**Status:** Complete (Stage 2 Only — Production Model `v1.2.0` & Original Splits Preserved Untouched)  
**Generator Script:** `ml/src/create_group_splits.py`  
**Output Directory:** `ml/data/processed/group_isolated/`  
**Machine-Readable Audit:** `ml/data/processed/group_isolated/group_split_audit.json`

---

## 1. Investigation Findings (Why the Official Split Had Leakage & Label Noise)

Auditing all `27,318` preprocessed Devign rows (`train`: `21,854`, `validation`: `2,732`, `test`: `2,732`) across `FFmpeg` (`9,769`) and `qemu` (`17,549`) revealed two structural issues:

### A. `commit_id` Validity & Severe Cross-Split Leakage
- **No missing or empty values:** `0` null/empty `commit_id` entries across all `27,318` rows (`12,316` unique `commit_id`s).
- **Strict project isolation:** `0` `commit_id`s appear in more than one project (`FFmpeg` vs `qemu`).
- **100% commit-level label homogeneity:** Every single `commit_id` (`12,316 / 12,316`) carries only one target value across all functions extracted from that commit (`6,611` label-`1` commits, `5,705` label-`0` commits; `0` mixed-label commits).
- **Large cross-split leakage in original Devign splits:** `1,902` `commit_id`s (covering `13,661` of `27,318` rows — **50.0% of the entire dataset**) appeared in more than one split:
  - `train` vs `validation`: `1,137` shared `commit_id`s
  - `train` vs `test`: `1,135` shared `commit_id`s
  - `validation` vs `test`: `446` shared `commit_id`s
- **Conclusion:** Because Devign assigns labels at the commit level and multiple functions from one commit share repository context, style, variable names, and identical target labels, splitting randomly at the function level leaks commit identity across `train`/`validation`/`test`. Grouping by `commit_id` is both valid and necessary. Even the largest single commit (`a8170e5e97ad17ca169c64ba87ae2f53850dab4c`, `588` rows in `qemu`, label `0`) represents ~`2.15%` of the dataset and fits cleanly into a single 80/10/10 bucket without distorting class/project proportions.

### B. Exact Duplicates, Normalized Duplicates, and Conflicting Labels
We analyzed three equivalence levels across the full `27,318`-row corpus:
1. **Exact string match (`hash_exact`):** `60` duplicate groups (`120` rows). **All 60 groups (`100%`) are exact `(1, 1)` conflicting-label pairs** (`target=0` once and `target=1` once across different `commit_id`s).
2. **Whitespace-normalized (`hash_ws`):** `79` duplicate groups (`158` rows):
   - `3` same-label duplicate pairs (`6` rows -> `3` redundant copies, all `target=1`: `FFmpeg` ids `[8708, 9162]`, `qemu` ids `[538, 21376]`, `qemu` ids `[19594, 9176]`), 2 of which crossed `train` <-> `test`.
   - `76` `(1, 1)` conflicting-label pairs (`152` rows; `16` additional pairs over exact matching due purely to tabs/spaces/newline formatting).
3. **Comment-stripped + whitespace-normalized (`hash_nc`):** `84` duplicate groups (`168` rows):
   - Same `3` same-label duplicate pairs (`3` redundant rows).
   - `81` `(1, 1)` conflicting-label pairs (`162` rows; `5` extra pairs over whitespace normalization where zero executable C code changed — only single-word typos or spacing inside `/* ... */` comments).

---

## 2. Documented Cleaning & Exclusion Decisions

1. **Exclusion of `162` Conflicting-Label Rows (`81` pairs under `hash_nc`):**
   - Breakdown: `120` rows (`60` pairs) exact identical code, `32` rows (`16` pairs) whitespace-only difference, `10` rows (`5` pairs) comment-only difference.
   - Rationale: Every one of the `81` groups is an exact `1:1` tie (`1` secure label vs `1` insecure label) for identical executable C code across two different commits. Because a static analyzer predicting on `func` alone cannot produce two opposite labels for identical code, `1:1` ties represent unresolvable ground-truth contradiction rather than legitimate "hard samples." Rather than arbitrary `keep="first"` order bias or silent deletion, all `162` rows are exported to `ml/data/processed/group_isolated/excluded_conflicting_samples.parquet` with full metadata and `exclusion_reason`.
2. **Deduplication of `3` Redundant Same-Label Rows:**
   - The `3` whitespace/formatting duplicate pairs with consistent `target=1` retain their lowest-`id` canonical copy; the `3` extra copies are logged in `ml/data/processed/group_isolated/removed_same_label_duplicates.parquet` with `kept_canonical_id`.
   - Note: Original `func` text is preserved **verbatim** (comments are NOT stripped from the stored `func` column); `hash_nc` is used solely as an equivalence key for cleaning.
3. **Clean Pool Size:** `27,318 - 162 - 3 = 27,153` unique C functions across `12,248` unique `commit_id`s.

---

## 3. Group-Aware Stratified Split Design & Size Comparison

Because every `commit_id` has one unique `(project, target)`, the cleaned pool partitions cleanly into 4 commit-disjoint strata: `(FFmpeg, 0)`, `(FFmpeg, 1)`, `(qemu, 0)`, and `(qemu, 1)`. Within each stratum independently, `commit_id` groups are sorted largest-first (`(-size, sha256(commit_id))`) and greedily assigned to `train` (`0.80`), `validation` (`0.10`), and `test` (`0.10`) by maximum normalized remaining quota deficit.

| Dataset Version | Split | Rows | Unique `commit_id`s | Secure (`0`) | Insecure (`1`) | Insecure Rate | `FFmpeg` (Share / Insec Rate) | `qemu` (Share / Insec Rate) |
|---|---|---:|---:|---:|---:|---:|---|---|
| **Original** | `train` | 21,854 | 10,533 | 11,836 | 10,018 | 45.84% | 7,822 (35.79% / 51.41%) | 14,032 (64.21% / 42.74%) |
| **Original** | `validation` | 2,732 | 2,025 | 1,545 | 1,187 | 43.45% | 971 (35.54% / 46.14%) | 1,761 (64.46% / 41.96%) |
| **Original** | `test` | 2,732 | 2,068 | 1,477 | 1,255 | 45.94% | 976 (35.72% / 52.46%) | 1,756 (64.28% / 42.31%) |
| **Group-Isolated** | `train` | 21,719 | 9,862 | 11,819 | 9,900 | 45.58% | 7,728 (35.58% / 51.00%) | 13,991 (64.42% / 42.59%) |
| **Group-Isolated** | `validation` | 2,717 | 1,165 | 1,479 | 1,238 | 45.56% | 967 (35.59% / 50.98%) | 1,750 (64.41% / 42.57%) |
| **Group-Isolated** | `test` | 2,717 | 1,221 | 1,479 | 1,238 | 45.56% | 967 (35.59% / 50.98%) | 1,750 (64.41% / 42.57%) |

---

## 4. Verification Results & Limitations

### Cross-Split Leakage Verification
- `commit_id` overlaps (`train`–`val`, `train`–`test`, `val`–`test`): **`0`, `0`, `0`** (down from `1,137`, `1,135`, `446`).
- `id` overlaps: **`0`, `0`, `0`**.
- Exact / whitespace-normalized / comment-stripped overlaps: **`0`, `0`, `0`** across all split pairs and within each split.
- Original `ml/data/processed/{train,validation,test}.parquet` SHA-256 digests verified unchanged before and after generation.

### Remaining Limitations & Trade-Offs
- **Near-duplicate / patch-sibling functions within a repository:** Functions modified slightly in subsequent commits (e.g., adding a single `if (!ptr) return -1;` bounds check) have distinct normalized hashes and different `commit_id`s, so closely related patched/unpatched versions of the same named function from different commits can still exist across splits. Grouping by commit eliminates *within-commit* leakage without artificially discarding legitimate pre-fix/post-fix pairs across separate commits.
- **Two-project corpus boundary:** Devign contains only `FFmpeg` and `qemu` C functions; domain-specific vocabulary (`av_*`, `QEMU*`, etc.) remains specific to these two codebases.
- **Historical vs clean benchmark comparison:** Stage 2 makes no claim of model accuracy change; in fact, removing commit-level leakage typically produces a **more realistic (often harder)** evaluation benchmark than leaky random splits. Subsequent stages should evaluate both on `group_isolated/test.parquet` (leakage-free primary benchmark) and historical `ml/data/processed/test.parquet` (compatibility reference).

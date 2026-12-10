# ForgeFlow ML Scientific Optimization Report

## 1. Experimental Protocol & Leakage Prevention

- **Dataset**: Official CodeXGLUE Defect Detection (`google/code_x_glue_cc_defect_detection`, C functions from FFmpeg and QEMU).
- **Split Hygiene**:
  - Official `validation.parquet` (`2,732` samples, 43.45% insecure) and `test.parquet` (`2,732` samples, 45.94% insecure) were **preserved completely untouched**.
  - Raw `train.parquet` (`21,854` rows) contained `46` intra-train exact duplicates (`58` whitespace-normalized) and `12` exact text overlaps (`18` whitespace-normalized) with `validation`/`test`. Removing those `76` rows yielded `21,778` clean training samples without exact leakage.
  - Note: Devign's official function-level random split still shares `1,135` `commit_id` identifiers across train and test; we preserve the official split for fair academic comparison and report this openly as a dataset limitation.
- **Strict Validation Selection**: All 22 optimization experiments (`ml/src/optimize_experiments.py`, logged in `ml/reports/validation_optimization_experiments.json`) were evaluated strictly on `validation.parquet` without touching `test.parquet`.

---

## 2. Validation Split Experiments (`n = 2,732`)

| Experiment | Threshold | Accuracy | Precision | Recall | Insecure F1 | Macro F1 | ROC-AUC | PR-AUC | Confusion Matrix (TN / FP / FN / TP) |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| Token `(1,3)` only + LR `C=1.0` | 0.50 | 0.6314 | 0.5665 | 0.6462 | 0.6037 | 0.6296 | 0.6961 | 0.6327 | 958 / 587 / 420 / 767 |
| Char-WB `(3,5)` only + LR `C=1.0` | 0.50 | 0.6471 | 0.5850 | 0.6462 | 0.6141 | 0.6445 | 0.7099 | 0.6451 | 1001 / 544 / 420 / 767 |
| `v1.1.0` `Tok(1,3)+Char(3,5)` LR `C=1.0` | 0.50 | 0.6475 | 0.5848 | 0.6504 | 0.6159 | 0.6451 | 0.7137 | 0.6538 | 997 / 548 / 415 / 772 |
| `v1.1.0` Unweighted LR (`class_weight=None`) | 0.50 | 0.6556 | 0.6088 | 0.5796 | 0.5939 | 0.6474 | 0.7136 | 0.6548 | 1103 / 442 / 499 / 688 |
| `SelectKBest(chi2, k=30000)` + LR `C=1.0` | 0.50 | 0.6449 | 0.5803 | 0.6605 | 0.6178 | 0.6431 | 0.7137 | 0.6495 | 978 / 567 / 403 / 784 |
| `SelectKBest(chi2, k=60000)` + LR `C=1.0` | 0.50 | 0.6475 | 0.5845 | 0.6529 | 0.6168 | 0.6452 | 0.7164 | 0.6566 | 994 / 551 / 412 / 775 |
| `Tok+Char+Struct` LR L1 `C=0.5` | 0.50 | 0.5937 | 0.5290 | 0.5922 | 0.5588 | 0.5911 | 0.6479 | 0.5907 | 919 / 626 / 484 / 703 |
| `Tok+Char+Struct` LR L2 `C=0.25` | 0.50 | 0.6493 | 0.5860 | 0.6571 | 0.6195 | 0.6472 | 0.7135 | 0.6536 | 994 / 551 / 407 / 780 |
| `Tok+Char+Struct` LR L2 `C=0.5` | 0.50 | 0.6508 | 0.5883 | 0.6537 | 0.6193 | 0.6484 | 0.7199 | 0.6649 | 1002 / 543 / 411 / 776 |
| **`Tok+Char+Struct` LR L2 `C=1.0`** | **0.50** | **0.6537** | **0.5928** | **0.6487** | **0.6195** | **0.6509** | **0.7210** | **0.6688** | **1016 / 529 / 417 / 770** |
| `Tok+Char+Struct` LR L2 `C=1.5` | 0.50 | 0.6548 | 0.5937 | 0.6512 | 0.6211 | 0.6521 | 0.7197 | 0.6676 | 1016 / 529 / 414 / 773 |
| `Tok+Char+Struct` LR L2 `C=2.0` | 0.50 | 0.6545 | 0.5928 | 0.6537 | 0.6218 | 0.6519 | 0.7180 | 0.6663 | 1012 / 533 / 411 / 776 |
| `Tok+Char+Struct` `CalibratedLinearSVC(C=0.1)` | 0.50 | 0.6633 | 0.6233 | 0.5687 | 0.5947 | 0.6533 | 0.7207 | 0.6650 | 1137 / 408 / 512 / 675 |
| `Tok+Char+Struct` `CalibratedLinearSVC(C=0.25)` | 0.50 | 0.6603 | 0.6185 | 0.5695 | 0.5930 | 0.6508 | 0.7198 | 0.6650 | 1128 / 417 / 511 / 676 |
| Soft Blend (`LR L2 1.0` + `LinearSVC 0.25`) | 0.50 | 0.6567 | 0.6030 | 0.6142 | 0.6085 | 0.6514 | 0.7207 | 0.6674 | 1065 / 480 / 458 / 729 |
| **Norm-Dedup Train (`v1.2.0`) + `Tok+Char+Struct` LR `C=1.0`** | **0.50** | **0.6534** | **0.5922** | **0.6495** | **0.6195** | **0.6506** | **0.7212** | **0.6691** | **1014 / 531 / 416 / 771** |
| Threshold Tuned (max Macro-F1) Best LR | 0.54 | 0.6625 | 0.6188 | 0.5813 | 0.5995 | 0.6539 | 0.7210 | 0.6688 | 1120 / 425 / 497 / 690 |
| Threshold Tuned (max Accuracy) Best LR | 0.55 | 0.6629 | 0.6248 | 0.5611 | 0.5912 | 0.6522 | 0.7210 | 0.6688 | 1145 / 400 / 521 / 666 |

### Key Scientific Observations on Validation
- **Subword + Structural Features**: Adding `char_wb (3,5)` captures pointer/buffer subwords (`alloc`, `cpy`, `buf`, `ptr`), and adding 10 `CRiskStructuralFeatures` (log length/lines, unsafe API call counts, bounds-check counts, pointer/array ops, control flow counts, unsafe-to-bounds ratio) lifted validation ROC-AUC from `0.6961` (`Tok(1,3)` alone) and `0.7137` (`v1.1.0`) to **`0.7212`** and PR-AUC from `0.6538` to **`0.6691`**.
- **Feature Selection vs Full Union**: `SelectKBest(chi2)` (`k=30k`, `60k`) lost discriminative signal (`0.7137` / `0.7164` vs `0.7210`), so retaining the regularized `125,010`-feature union with `L2 C=1.0` was superior.
- **SVM / Threshold Trade-off**: `CalibratedLinearSVC(C=0.1)` and `t=0.54–0.55` threshold tuning increased validation accuracy (`0.6625–0.6633`) by raising precision (`0.6188–0.6248`), at the cost of dropping insecure recall (`0.6495 → 0.5611–0.5813`, missing ~80–105 more insecure functions). For security triage, preserving `t=0.50` with `class_weight="balanced"` retains higher insecure recall (`0.6495`) while maintaining consistent `p >= 0.50` probability interpretation in the UI.

---

## 3. Preserved Untouched Test Set Progression (`n = 2,732`)

| Model Version | Accuracy | Precision (Insecure) | Recall (Insecure) | Insecure F1 | Weighted F1 | ROC-AUC | PR-AUC | Confusion Matrix (TN / FP / FN / TP) |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| Dummy Baseline (`most_frequent`) | 0.5406 | 0.0000 | 0.0000 | 0.0000 | 0.3794 | 0.5000 | 0.4594 | 1477 / 0 / 1255 / 0 |
| `v1.0.0` (`Tok(1,2)`, raw train) | 0.6204 | 0.5780 | 0.6438 | 0.6091 | 0.6210 | 0.6853 | 0.6418 | 887 / 590 / 447 / 808 |
| `v1.1.0` (`Tok(1,3)+Char(3,5)`, exact dedup) | 0.6340 | 0.5929 | 0.6486 | 0.6195 | 0.6346 | 0.7006 | 0.6569 | 918 / 559 / 441 / 814 |
| **`v1.2.0` (`Tok(1,3)+Char(3,5)+Struct`, norm+exact dedup)** | **0.6384** | **0.5987** | **0.6454** | **0.6212** | **0.6390** | **0.7106** | **0.6812** | **934 / 543 / 445 / 810** |

## 4. False Positives & False Negatives Explanation

- **False Positives (`543` on test set)**: Benign C functions containing high-risk token signatures (manual pointer arithmetic, `memcpy`/`malloc` idioms, error cleanup `goto` blocks, buffer length variables) trigger elevated insecure scores when surface cues resemble historical FFmpeg/QEMU defect commits even though proper bounds checks exist outside local n-gram scope.
- **False Negatives (`445` on test set)**: Insecure functions whose flaw involves subtle integer overflow, race conditions, state-machine misuse across helper calls, or missing subtle semantic checks without signature unsafe function calls are missed because linear bag-of-n-grams + structural counts do not model AST/CFG/inter-procedural dataflow.

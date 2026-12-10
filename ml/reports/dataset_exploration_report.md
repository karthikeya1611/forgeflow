# Dataset Exploration Report — CodeXGLUE Defect Detection (Devign)

## Overview
- **Dataset**: `google/code_x_glue_cc_defect_detection`
- **Total Samples**: 27,318
- **Total Secure (`0`)**: 14,858 (54.39%)
- **Total Insecure (`1`)**: 12,460 (45.61%)
- **Language**: C programming language functions only.

## Split Statistics

| Split | Samples | Secure (0) | Insecure (1) | Missing/Empty Func | Invalid Target | Within-Split Duplicates | Mean Chars | Min / Max Chars |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Train | 21,854 | 11,836 (54.16%) | 10,018 (45.84%) | 0 | 0 | 46 | 2,031.4 | 26 / 142,346 |
| Validation | 2,732 | 1,545 (56.55%) | 1,187 (43.45%) | 0 | 0 | 0 | 1,982.5 | 41 / 137,221 |
| Test | 2,732 | 1,477 (54.06%) | 1,255 (45.94%) | 0 | 0 | 1 | 2,006.0 | 28 / 142,292 |

## Cross-Split Duplicate Check
- Exact `func` strings appearing in both **Train & Validation**: 8 unique functions (8 validation rows)
- Exact `func` strings appearing in both **Train & Test**: 4 unique functions (4 test rows)
- Exact `func` strings appearing in both **Validation & Test**: 1 unique functions

## Key Observations
1. The official Devign CodeXGLUE splits (`21,854` train / `2,732` validation / `2,732` test) are preserved without modification.
2. Class balance is relatively close to balanced (~54% Secure / ~46% Insecure overall), though slight split-level variation exists.
3. Function lengths vary substantially (right-skewed distribution from short helper functions up to very large C functions).
4. Official splits are retained as published for reproducible benchmarking; any cross-split duplicate functions observed in the raw benchmark are documented above for transparency.

## Generated Visualizations
- `class_distribution_train.png`
- `class_distribution_validation.png`
- `class_distribution_test.png`
- `code_length_distribution.png`

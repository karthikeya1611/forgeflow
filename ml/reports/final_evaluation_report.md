# Final Model Evaluation Report — ForgeFlow C Code Risk Baseline

## Model & Dataset Summary
- **Dataset**: `google/code_x_glue_cc_defect_detection` (untouched test split: `2,732` C functions)
- **Primary Model**: `Token + Char-Subword + C-Structural TF-IDF + Logistic Regression (C Vulnerability Risk)` (v1.2.0)
- **Baseline Comparison**: `DummyClassifier (strategy='most_frequent')`

## Test Set Performance Comparison

| Metric | Dummy Baseline | TF-IDF + Logistic Regression |
| :--- | ---: | ---: |
| Accuracy | 0.5406 | 0.6384 |
| Insecure (1) Precision | 0.0000 | 0.5987 |
| Insecure (1) Recall | 0.0000 | 0.6454 |
| Insecure (1) F1-Score | 0.0000 | 0.6212 |
| Weighted F1-Score | 0.3794 | 0.6390 |
| ROC-AUC | 0.5000 | 0.7106 |
| PR-AUC (Average Precision) | 0.4594 | 0.6812 |

## Confusion Matrix (Logistic Regression on Test Set)
- **True Negatives (Secure predicted Secure)**: 934
- **False Positives (Secure flagged Insecure)**: 543
- **False Negatives (Insecure missed as Secure)**: 445
- **True Positives (Insecure flagged Insecure)**: 810

### Interpreting False Positives & False Negatives
- **False Positives**: Benign functions containing token patterns common in vulnerable code (for example pointer arithmetic, memory-management calls, or error-handling identifiers) are flagged as `potentially_insecure`. Developers should treat these as review cues rather than proof of defects.
- **False Negatives**: Vulnerable functions whose flaw depends on subtle control-flow, inter-procedural state, integer overflow conditions, or missing bounds checks across lines can be missed when only surface token frequencies are inspected.

## Limitations of Bag-of-Tokens / Subword TF-IDF for Code
1. **No Semantic or Control-Flow Understanding**: Token and subword TF-IDF features ignore AST hierarchy, variable aliasing, pointer lifetimes, and dataflow reachability.
2. **C Functions Only**: Trained solely on Devign C functions (`google/code_x_glue_cc_defect_detection`). It must not be applied to JavaScript, Python, Java, or other languages.
3. **Experimental Baseline**: Logistic Regression over TF-IDF provides an interpretable, fast baseline rather than state-of-the-art vulnerability detection, and cannot replace static analysis (Semgrep) or manual code review.

## Generated Evaluation Graphs
- `confusion_matrix.png`
- `roc_curve.png`
- `precision_recall_curve.png`
- `model_comparison.png`
- `test_class_distribution.png`

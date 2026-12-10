# ForgeFlow ML — C Code Vulnerability Risk Prediction

An end-to-end, reproducible Machine Learning baseline trained on real labeled C source-code functions to estimate whether a function matches `secure` (`0`) or `potentially_insecure` (`1`) patterns.

> **Scope & Limitations:** This experimental model is trained solely on C programming language functions from the CodeXGLUE Devign benchmark. It does **not** support JavaScript, Python, Java, or other languages, and its predictions are pattern-based risk estimates rather than proof of exploitability or safety.

---

## Architecture

```text
  Devign Dataset (Hugging Face: google/code_x_glue_cc_defect_detection)
         │
         ▼
  [download_dataset.py] ──► ml/data/raw/{train,validation,test}.parquet
         │
         ▼
  [explore_data.py]     ──► ml/reports/{eda_summary.json, *.png, dataset_exploration_report.md}
         │
         ▼
  [preprocess.py]       ──► ml/data/processed/{train,validation,test}.parquet + preprocessing_audit.json
         │
         ▼
  [train.py]            ──► Fits TfidfVectorizer + DummyClassifier / LogisticRegression on train ONLY
         │                  Saves ml/artifacts/{code_risk_pipeline.joblib, model_metadata.json}
         ▼
  [evaluate.py]         ──► Evaluates on untouched test split (2,732 samples)
         │                  Saves ml/reports/{evaluation_metrics.json, *.png, final_evaluation_report.md}
         ▼
  [predict.py] ◄─── stdin/stdout JSON ─── Express [mlPredictionService.js] ──► PostgreSQL (ml_predictions)
                                                   ▲
                                                   │ REST (/api/ml/*)
                                           React [MlPredictionSection.jsx]
```

---

## 1. Dataset Source, Format, and Labels

- **Dataset ID**: `google/code_x_glue_cc_defect_detection` (CodeXGLUE Defect Detection / Devign)
- **Format**: Parquet exports of the original Hugging Face splits (`id`, `func`, `target`, `project`, `commit_id`)
- **Language**: C functions only
- **Official Splits (Preserved)**:
  - Training: `21,854`
  - Validation: `2,732`
  - Testing: `2,732`
  - Total: `27,318`
- **Label Mapping**:
  - `0` → `Secure`
  - `1` → `Insecure` (`potentially_insecure`)

See [DATASET_LICENSE_NOTICE.md](./DATASET_LICENSE_NOTICE.md) for citation and C-UDA licensing notes.

---

## 2. Dataset Exploration & Preprocessing

- [src/explore_data.py](./src/explore_data.py) computes split sizes, class balance, missing/empty rows, within-split and cross-split duplicates, and character/line length statistics, saving matplotlib plots in `reports/` and `reports/dataset_exploration_report.md`.
- [src/preprocess.py](./src/preprocess.py) validates `func` and `target`, normalizes CRLF line endings while preserving C syntax/punctuation, audits any removed invalid rows in `data/processed/preprocessing_audit.json`, and keeps the official splits separated to prevent data leakage.

---

## 3. Feature Extraction & Model Training

- **TF-IDF Vectorization** (`sklearn.feature_extraction.text.TfidfVectorizer`):
  - `ngram_range=(1, 2)`, `max_features=50000`, `min_df=2`, `sublinear_tf=True`, `lowercase=False`
  - Code-aware `token_pattern` preserving identifiers, numeric tokens, and C operators (`->`, `==`, `!=`, `<=`, `>=`, `&&`, `||`, brackets, pointers)
  - Fitted **exclusively on the training split** inside a `scikit-learn` `Pipeline`
- **Models Trained** ([src/train.py](./src/train.py)):
  - **Baseline**: `DummyClassifier(strategy="most_frequent")`
  - **Primary Model**: `LogisticRegression(class_weight="balanced", max_iter=1000, random_state=42, solver="lbfgs")`
- **Artifacts** (`ml/artifacts/`):
  - `code_risk_pipeline.joblib`
  - `dummy_baseline_pipeline.joblib`
  - `model_metadata.json`

---

## 4. Validation, Testing, and Evaluation Metrics

[src/evaluate.py](./src/evaluate.py) evaluates both saved pipelines once on the untouched test split (`2,732` samples) and writes:
- `reports/evaluation_metrics.json`
- `reports/final_evaluation_report.md`
- `reports/confusion_matrix.png`
- `reports/roc_curve.png`
- `reports/precision_recall_curve.png`
- `reports/model_comparison.png`
- `reports/test_class_distribution.png`

---

## 5. Model Limitations

1. **C Functions Only**: Must not be applied to JavaScript, Python, Java, or full multi-file archives.
2. **Bag-of-Words Token Scope**: TF-IDF n-grams capture token/operator frequency patterns, not AST structure, pointer aliasing, or inter-procedural control/data flow.
3. **Experimental Baseline**: Complements—and never replaces—rule-based static analysis (Semgrep) and manual security review.

---

## 6. Commands

### Create Virtual Environment & Install Dependencies (Windows PowerShell)

```powershell
python -m venv ml\.venv
ml\.venv\Scripts\python.exe -m pip install -r ml\requirements.txt
```

### Download Dataset, Run EDA & Preprocess

```powershell
ml\.venv\Scripts\python.exe ml\src\download_dataset.py
ml\.venv\Scripts\python.exe ml\src\explore_data.py
ml\.venv\Scripts\python.exe ml\src\preprocess.py
```

### Train & Evaluate Model

```powershell
ml\.venv\Scripts\python.exe ml\src\train.py
ml\.venv\Scripts\python.exe ml\src\evaluate.py
```

### Run CLI Prediction (`stdin` JSON → `stdout` JSON)

```powershell
'{"code":"void copy_tag(char *dst, const char *src) { strcpy(dst, src); }"}' | ml\.venv\Scripts\python.exe ml\src\predict.py
```

---

## 7. ForgeFlow Integration

- **Express Backend**: `server/src/services/mlPredictionService.js` invokes `ml/src/predict.py` via `child_process.spawn` (`shell: false`, bounded timeout and output size) using `ml/.venv`.
- **PostgreSQL Persistence**: `ml_predictions` table stores SHA-256 `code_hash`, predicted label/class, probabilities, model version, and optional `project_id` (raw submitted source code is never stored).
- **React Frontend**: `CodeIntelligencePage.jsx` includes the **ML-Based Vulnerability Risk Prediction** panel separately from Semgrep static analysis results.

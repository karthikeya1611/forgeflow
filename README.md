# ForgeFlow

**AI-Powered Developer Workspace**

ForgeFlow is a full-stack developer workspace uniting project lifecycle tracking, ZIP-based static security scanning (Semgrep), an interpretable C vulnerability risk ML classifier (TF-IDF + Logistic Regression), a project-aware AI Developer Copilot (OpenAI-compatible / Gemini), and a PostgreSQL-backed Developer Analytics Dashboard.

> **Current Stage:** Phase 8 Complete — Full-Stack Integration, Gemini Reliability Hardening, ML v1.1.0 Evaluation, Production Readiness & Documentation.

---

## Project Architecture

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                     React 18 + Vite + Tailwind CSS                      │
│  Overview │ Projects │ Code Intelligence │ AI Copilot │ Analytics       │
└───────────────────────────────┬─────────────────────────────────────────┘
                                │ REST JSON / Multipart ZIP (/api/*)
                                ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                  Node.js + Express Backend (server/)                    │
│  CORS (multi-origin) • Security Headers • Input Validators • Error Map  │
├───────────────┬───────────────────┬──────────────────┬──────────────────┤
│ Project CRUD  │ Code Intelligence │ ML Risk Service  │ AI Copilot       │
│               │ yauzl + Semgrep   │ Python subprocess│ Bounded retrieval│
└───────┬───────┴─────────┬─────────┴────────┬─────────┴────────┬─────────┘
        │                 │                  │                  │
        ▼                 ▼                  ▼                  ▼
┌────────────────┐ ┌──────────────┐ ┌─────────────────┐ ┌─────────────────┐
│ PostgreSQL 17  │ │ Semgrep CLI  │ │ ml/.venv Python │ │ OpenAI-Compat   │
│ (forgeflow_db) │ │ Local rules  │ │ joblib pipeline │ │ Endpoint/Gemini │
└────────────────┘ └──────────────┘ └─────────────────┘ └─────────────────┘
```

---

## Technology Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend (`client/`)** | React 18, Vite 6, JavaScript (ES modules), Tailwind CSS 4, Lucide React |
| **Backend (`server/`)** | Node.js, Express 4, `pg` (`node-postgres`), `multer`, `yauzl`, `cors`, `dotenv` |
| **Database** | PostgreSQL 17 (`forgeflow_db`, parameterized queries, `JSONB`, triggers, B-tree indexes) |
| **Static Analysis** | Semgrep Community Edition (`child_process.spawn`, `shell: false`, `--json --metrics=off`) |
| **Machine Learning (`ml/`)** | Python 3.12 (`ml/.venv`), `pandas`, `numpy`, `scikit-learn`, `joblib`, `matplotlib`, Hugging Face `datasets` |
| **AI Copilot** | Server-side `fetch` proxy to OpenAI-compatible Chat Completions API (configured for Google Gemini) |

---

## Repository Structure

```text
forgeflow/
├── README.md
├── SMOKE_TEST_CHECKLIST.md
├── .gitignore
├── sample-test-project/             # Sample JS + Python project for testing scans & Copilot
├── sample-test-project.zip
├── client/
│   ├── .env.example
│   ├── package.json
│   ├── vite.config.js               # Dev proxy (/api -> http://localhost:5000)
│   └── src/
│       ├── App.jsx                  # Hash routing & module navigation
│       ├── components/              # Shared UI, Code Intelligence, Copilot, Analytics charts
│       ├── layouts/DashboardLayout.jsx
│       ├── pages/                   # Overview, Projects, ProjectDetails, CodeIntelligence, AiCopilot, Analytics, Settings
│       ├── services/api.js          # Fetch client supporting VITE_API_BASE_URL or /api proxy
│       └── utils/projectHelpers.js
├── server/
│   ├── .env.example
│   ├── package.json
│   └── src/
│       ├── app.js                   # Security headers, multi-origin CORS, JSON limit (2mb), error middleware
│       ├── index.js                 # Startup diagnostics & SIGTERM/SIGINT graceful shutdown
│       ├── config/                  # env.js, codeIntelligence.js
│       ├── controllers/             # health, project, codeUpload, analysis, ml, copilot, analytics
│       ├── db/                      # pool.js, init.js, schema.sql, migrations/002..005
│       ├── middleware/              # asyncHandler, errorHandler, notFound, uploadMiddleware
│       ├── routes/                  # Modular Express routers mounted at /api
│       ├── services/                # zipService, storageService, semgrepService, analysisService, mlPredictionService, codeRetrievalService, aiProviderService, copilotService, analyticsService
│       └── validators/              # Request body & query parameter validation
└── ml/
    ├── README.md
    ├── requirements.txt
    ├── artifacts/                   # Trained joblib pipelines & model_metadata.json
    ├── data/                        # Raw & processed CodeXGLUE Devign splits
    ├── reports/                     # Evaluation JSON, confusion matrix, ROC/PR charts
    └── src/                         # download_dataset.py, explore_data.py, preprocess.py, features.py, train.py, evaluate.py, optimize_experiments.py, predict.py
```

---

## Prerequisites

- **Node.js** v18+ (verified on Node.js v24) and **npm**
- **PostgreSQL 17** running on `localhost:5432` with database `forgeflow_db`
- **Python 3.12** (with `ml/.venv` created and `ml/requirements.txt` installed)
- **Semgrep Community Edition** installed locally (e.g., `pip install semgrep`)

---

## Environment Variables (No Secrets)

### Backend (`server/.env`)

Copy `server/.env.example` to `server/.env` and fill in your credentials locally (never commit `.env` files):

| Variable | Description | Default / Example |
| :--- | :--- | :--- |
| `DATABASE_URL` | PostgreSQL connection string for `forgeflow_db` | `postgresql://postgres:YOUR_PASSWORD@localhost:5432/forgeflow_db` |
| `PORT` | Backend HTTP port | `5000` |
| `NODE_ENV` | Runtime mode (`development` or `production`) | `development` |
| `CLIENT_ORIGIN` | Allowed CORS origin(s), comma-separated | `http://localhost:5173` |
| `SEMGREP_CONFIG` | Semgrep ruleset passed to `--config` | `p/security-audit` |
| `SEMGREP_TIMEOUT_MS` | Max Semgrep execution time (ms) | `120000` |
| `SEMGREP_BIN` | Optional explicit path to `semgrep.exe` / binary | Empty (uses `PATH`) |
| `ML_PYTHON_BIN` | Optional path to Python executable inside `ml/.venv` | Auto-resolved `ml/.venv/...` |
| `AI_PROVIDER` | External LLM provider adapter type | `openai_compatible` |
| `AI_BASE_URL` | Base URL for OpenAI-compatible Chat Completions API | `https://generativelanguage.googleapis.com/v1beta/openai/` |
| `AI_API_KEY` | Server-side LLM API key (never sent to frontend or logs) | *(set privately in `server/.env`)* |
| `AI_MODEL` | Target chat completions model ID | `gemini-3.5-flash` (or `gemini-3.8-flash`) |
| `AI_TIMEOUT_MS` | Total LLM request deadline in ms (capped at `120000`) | `120000` |
| `AI_RETRY_ATTEMPTS` | Bounded retries (`0`–`2`) on transient `502`/`503`/`504` or socket resets | `1` |

### Frontend (`client/.env`)

Copy `client/.env.example` to `client/.env` only if deploying frontend and backend on separate origins:

| Variable | Description | Default |
| :--- | :--- | :--- |
| `VITE_API_BASE_URL` | Optional deployed backend origin (without trailing `/api`). Leave blank in local Vite dev to use the `/api` proxy. | `""` (uses `/api`) |

---

## Database Setup & Initialization

1. Confirm PostgreSQL 17 is running and create `forgeflow_db` if not already created:
   ```sql
   CREATE DATABASE forgeflow_db;
   ```
2. Run the idempotent schema + migration runner:
   ```bash
   cd server
   npm install
   npm run db:init
   ```
   This applies `server/src/db/schema.sql` (`projects` + update trigger) and migrations `002` through `005` (`code_uploads`, `analysis_runs`, `analysis_findings`, `ml_predictions`, `copilot_conversations`, `copilot_messages`, and analytics timestamp indexes) safely via `IF NOT EXISTS`.

---

## Running Locally

Start the backend and frontend in separate terminals:

```bash
# Terminal 1: Backend (http://localhost:5000)
cd server
npm run dev

# Terminal 2: Frontend (http://localhost:5173)
cd client
npm install
npm run dev
```

For ML setup and retraining commands, see [ml/README.md](./ml/README.md).

---

## API Overview (`/api`)

| Module | Endpoints |
| :--- | :--- |
| **Health** | `GET /api/health` |
| **Projects** | `GET /api/projects`, `GET /api/projects/:id`, `POST /api/projects`, `PUT /api/projects/:id`, `DELETE /api/projects/:id` |
| **Code Intelligence** | `POST /api/projects/:id/code-uploads`, `GET /api/projects/:id/code-uploads`, `GET /api/code-uploads/:uploadId`, `POST /api/code-uploads/:uploadId/analyze`, `GET /api/analysis-runs/:runId`, `GET /api/analysis-runs/:runId/findings`, `GET /api/projects/:id/analysis-runs` |
| **ML Prediction** | `GET /api/ml/health`, `GET /api/ml/model-info`, `POST /api/ml/predict`, `GET /api/projects/:id/ml-predictions` |
| **AI Copilot** | `GET /api/copilot/health`, `POST /api/projects/:projectId/copilot/conversations`, `GET /api/projects/:projectId/copilot/conversations`, `GET /api/copilot/conversations/:conversationId`, `GET /api/copilot/conversations/:conversationId/messages`, `POST /api/copilot/conversations/:conversationId/messages`, `DELETE /api/copilot/conversations/:conversationId` |
| **Analytics (Read-Only)** | `GET /api/analytics/overview`, `GET /api/analytics/projects`, `GET /api/analytics/code-intelligence`, `GET /api/analytics/ml`, `GET /api/analytics/copilot`, `GET /api/analytics/timeline` *(supports `range`, `startDate`, `endDate`, `projectId`, `bucket`)* |

---

## ML Methodology & Limitations (C Risk Prediction)

- **Dataset**: Official CodeXGLUE Defect Detection (`google/code_x_glue_cc_defect_detection` / Devign — `train: 21,854`, `validation: 2,732`, `test: 2,732` C functions across FFmpeg and QEMU).
- **Leakage & Duplicate Audit (Phase 8)**:
  - Auditing `train.parquet` found `46` intra-train exact duplicates (`58` whitespace-normalized) and `12` exact text overlaps (`18` whitespace-normalized) with `validation`/`test`, plus `1,135` shared `commit_id` identifiers across the official Devign function-level random split.
  - `ml/src/train.py` (`v1.2.0`) removes those `76` duplicate/cross-split-overlapping rows from `train` (`21,778` clean training samples) while **preserving the official `validation` and `test` splits (`2,732` each) unchanged** for fair, uninflated comparison.
- **Model Progression (`v1.0.0` → `v1.1.0` → `v1.2.0`)** validated strictly on `validation.parquet` before final evaluation on `test.parquet`:
  - `v1.0.0` (Token `1–2` TF-IDF, `50k` features, `LogisticRegression`): Test Accuracy `0.6204`, Insecure F1 `0.6091`, ROC-AUC `0.6853`, PR-AUC `0.6418`.
  - `v1.1.0` (Token `1–3` + `char_wb` `3–5` TF-IDF): Test Accuracy `0.6340`, Insecure F1 `0.6195`, ROC-AUC `0.7006`, PR-AUC `0.6569`.
  - `v1.2.0` (`FeatureUnion` of C Token `1–3` n-grams `80k` + `char_wb` `3–5` subword n-grams `45k` + 10 `CRiskStructuralFeatures`, `LogisticRegression(solver="liblinear", class_weight="balanced", C=1.0)`):
    - **Validation (`2,732`)**: Accuracy `0.6534`, Insecure Precision `0.5922`, Insecure Recall `0.6495`, Insecure F1 `0.6195`, ROC-AUC `0.7212`, PR-AUC `0.6691`.
    - **Untouched Test (`2,732`)**: Accuracy **`0.6384`**, Insecure Precision **`0.5987`**, Insecure Recall **`0.6454`**, Insecure F1 **`0.6212`**, Weighted F1 **`0.6390`**, ROC-AUC **`0.7106`**, PR-AUC **`0.6812`** (`DummyClassifier` baseline: Accuracy `0.5406`, ROC-AUC `0.5000`).
  - See [ml/reports/optimization_experiments_report.md](./ml/reports/optimization_experiments_report.md) for the complete 22-experiment validation study, SVM comparison, and threshold analysis.
- **Limitations**:
  - Evaluates surface lexical and subword patterns only—no AST/CFG/pointer alias or inter-procedural dataflow analysis.
  - Trained exclusively on C functions from FFmpeg and QEMU (`google/code_x_glue_cc_defect_detection`).
  - Outputs **probabilistic review signals**, not confirmed security vulnerabilities; always pair with Semgrep and manual review.

---

## AI Copilot Architecture & Reliability

- Connects server-side (`server/src/services/aiProviderService.js`) to an OpenAI-compatible Chat Completions endpoint (`Authorization: Bearer <AI_API_KEY>`). Never stores or exposes API keys in PostgreSQL, frontend bundles, or HTTP responses.
- Retrieves bounded project context (`server/src/services/codeRetrievalService.js`) confined inside `server/storage/uploads/`, excluding `.env`/key files, redacting secrets, and capping context at **8 chunks / 12,000 characters**.
- Supports 6 developer modes (`explain_code`, `project_qa`, `explain_bug`, `suggest_fix`, `generate_tests`, `generate_docs`) persisted in `copilot_conversations` and `copilot_messages`.
- **Reliability & Error Distinction**:
  - **Application errors (`400`, config `503`)** fail immediately with clear input/configuration messages.
  - **Upstream provider failures** preserve HTTP `503` (temporary high-demand overload), `429` (rate limit/quota), `502` (gateway/rejected model/token-exhausted empty response), and `504` (request timeout), with bounded retry (`AI_RETRY_ATTEMPTS=1`) on transient `502`/`503`/`504` and network resets (`ECONNRESET`/`ETIMEDOUT`).
  - *Model Latency Note*: Newer reasoning models like `gemini-3.8-flash` spend internal thinking tokens and typically take `60–110+s` (or return temporary `503 UNAVAILABLE` under demand spikes), whereas `gemini-3.5-flash` responded in `~4s` in diagnostics. Setting `AI_TIMEOUT_MS=120000` accommodates high-latency thinking models; switching `AI_MODEL=gemini-3.5-flash` lowers latency when preferred.

---

## Testing & Smoke Verification

Follow [SMOKE_TEST_CHECKLIST.md](./SMOKE_TEST_CHECKLIST.md) for the full manual and automated verification sequence, including:
- Backend health & PostgreSQL connectivity (`GET /api/health`)
- Production frontend bundle check (`cd client && npm run build`)
- Production backend boot & graceful `SIGTERM` shutdown (`NODE_ENV=production node src/index.js`)
- End-to-end checks for Project CRUD, ZIP extraction traversal guards, Semgrep scans, ML `v1.1.0` inference, Copilot CRUD/persistence, and Analytics aggregation accuracy.

---

## Deployment Preparation Checklist

*(ForgeFlow is prepared for deployment; live cloud deployment is not performed by local dev scripts.)*

1. Provision PostgreSQL 17 and run `NODE_ENV=production npm run db:init` inside `server/`.
2. Set production secrets cleanly in host environment variables (`DATABASE_URL`, `AI_API_KEY`, `NODE_ENV=production`, multi-origin `CLIENT_ORIGIN=https://your-frontend.example.com`).
3. Ensure `semgrep` CLI and Python `ml/.venv` (`ml/requirements.txt`) + `ml/artifacts/code_risk_pipeline.joblib` are present on the backend runtime host (or set `SEMGREP_BIN` / `ML_PYTHON_BIN`).
4. Build the static frontend (`cd client && npm run build`) and serve `client/dist/` behind Nginx/CDN or reverse proxy `/api/*` to the Node server (or set `VITE_API_BASE_URL` before building).
5. Start the Express server with `npm start` behind HTTPS termination (`trust proxy` is enabled, `x-powered-by` is disabled, security headers are applied, and `SIGTERM`/`SIGINT` triggers clean pool shutdown).

---

## Interview Demonstration Workflow

1. **System Architecture (`#overview`)**: Show live backend + PostgreSQL connectivity check (`SELECT 1`) and modular 5-tier workspace architecture.
2. **Project Management (`#projects`)**: Create/filter a project; explain PostgreSQL constraints, `updated_at` trigger, and parameterized queries preventing SQL injection.
3. **Code Intelligence (`#code-intelligence`)**: Upload `sample-test-project.zip`, explain `yauzl` ZIP-slip/symlink/size defenses, run a real Semgrep scan (`spawn` with `shell: false`), and filter normalized `ERROR`/`WARNING`/`INFO` findings.
4. **ML Vulnerability Predictor (`#code-intelligence`)**: Paste a C `strcpy` snippet vs a bounded `snprintf` snippet; explain `FeatureUnion` (`Token 1–3` + `Char-WB 3–5` TF-IDF + `LogisticRegression`), why `v1.1.0` improved test ROC-AUC from `0.6853` to `0.7006` after deduplicating train leaks, and why ML scores are probabilistic cues rather than static proofs.
5. **AI Developer Copilot (`#ai-copilot`)**: Acknowledge privacy consent, run `Explain Bug` on a Semgrep finding, and explain bounded secret-redacted retrieval, `copilot_messages` persistence, and server-side API key isolation.
6. **Developer Analytics (`#analytics`)**: Toggle `30D`/`All Time`, `Project` filter, and show PostgreSQL CTE-aggregated metrics across Projects, Semgrep, ML risk histograms, and metadata-only Copilot usage.

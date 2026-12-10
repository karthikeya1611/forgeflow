# ForgeFlow — Reproducible Final Smoke-Test Checklist

Run these checks sequentially after starting PostgreSQL 17 (`forgeflow_db`), the backend (`server/`), and the frontend (`client/`).

---

## 1. Environment & Database Readiness

- [ ] **PostgreSQL 17 service running** on `localhost:5432` and database `forgeflow_db` exists.
- [ ] **Apply idempotent schema & migrations**:
  ```powershell
  cd server
  npm run db:init
  ```
  Expected: `ForgeFlow database schema initialized successfully (4 migration(s) applied).`
- [ ] **Verify no secrets tracked**: confirm `server/.env` and `client/.env` are excluded by `.gitignore`.

## 2. Backend Startup & Health

- [ ] **Start backend** (`cd server; npm run dev` or `NODE_ENV=production npm start`).
  Expected startup log includes: `PostgreSQL=connected | ML=ready (v1.2.0) | Copilot=configured (...)`.
- [ ] **Health check**: `GET http://localhost:5000/api/health` returns `200 OK` with `database.status = "connected"`.
- [ ] **Security headers & CORS**: response includes `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, omits `X-Powered-By`, and rejects untrusted `Origin` headers.

## 3. Project Management CRUD (Phases 2–3)

- [ ] Create a temporary project via **Projects** page (`POST /api/projects`) and verify `201 Created`.
- [ ] Update status/description (`PUT /api/projects/:id`) and confirm `updated_at` refreshes in PostgreSQL.
- [ ] Verify search, status filter, and project details page (`#projects/<id>`).

## 4. Code Intelligence & Semgrep (Phase 4)

- [ ] Upload `sample-test-project.zip` (`POST /api/projects/:id/code-uploads`) and verify `201 Created` with detected languages (`JavaScript`, `Python`).
- [ ] Trigger static analysis (`POST /api/code-uploads/:uploadId/analyze`) and poll `GET /api/analysis-runs/:runId` until `status = "completed"`.
- [ ] Verify normalized findings (`ERROR`, `WARNING`, `INFO`) in `GET /api/analysis-runs/:runId/findings` and UI severity/search filters.

## 5. ML C-Function Risk Prediction (Phase 5 + Phase 8 v1.2.0)

- [ ] `GET http://localhost:5000/api/ml/health` returns `available: true, artifactReady: true, modelVersion: "1.2.0"`.
- [ ] `GET http://localhost:5000/api/ml/model-info` returns `accuracy: 0.6384`, `roc_auc: 0.7106`, `test_sample_count: 2732`.
- [ ] `POST http://localhost:5000/api/ml/predict` with a C `strcpy` snippet returns `potentially_insecure` and persists metadata (`code_hash`, probabilities) to `ml_predictions`.
- [ ] Confirm probabilistic model disclaimer banner is visible in UI.

## 6. AI Developer Copilot (Phase 6)

- [ ] `GET http://localhost:5000/api/copilot/health` returns `configured: true, available: true` and never exposes `AI_API_KEY`.
- [ ] Open `#ai-copilot`, confirm external provider notice, create a conversation (`POST /api/projects/:id/copilot/conversations`).
- [ ] Send a prompt (`POST /api/copilot/conversations/:id/messages`); verify grounded response referencing `context_files`, PostgreSQL persistence (`GET .../messages`), and graceful upstream error mapping (`503`/`504`) if the external Gemini endpoint experiences temporary demand spikes.
- [ ] Delete conversation (`DELETE /api/copilot/conversations/:id`) and confirm cascaded removal of `copilot_messages`.

## 7. Developer Analytics Dashboard (Phase 7)

- [ ] Verify all 6 endpoints return `200 OK`:
  - `/api/analytics/overview`
  - `/api/analytics/projects`
  - `/api/analytics/code-intelligence`
  - `/api/analytics/ml`
  - `/api/analytics/copilot`
  - `/api/analytics/timeline`
- [ ] Open `http://localhost:5173/#analytics`, test date presets (`7D`, `30D`, `All Time`, empty `Custom` range `2099-01-01`..`2099-01-02`), `Project` dropdown filter, `Day`/`Week` trend toggle, and confirm no API keys, code snippets, or chat contents are exposed.

## 8. Frontend Production Build & Cleanup

- [ ] Run production bundle build:
  ```powershell
  cd client
  npm run build
  ```
  Expected: `vite build` succeeds cleanly with `0` errors.
- [ ] Delete any temporary smoke-test project created in step 3 (`DELETE /api/projects/:id`) so workspace data remains clean.

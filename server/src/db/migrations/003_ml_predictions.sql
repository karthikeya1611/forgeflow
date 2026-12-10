-- ForgeFlow Phase 5 Migration: ML Prediction History Table
-- Idempotent migration: safe to run repeatedly without deleting existing data.

CREATE TABLE IF NOT EXISTS ml_predictions (
  id SERIAL PRIMARY KEY,
  project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
  code_hash VARCHAR(64) NOT NULL,
  predicted_label VARCHAR(40) NOT NULL CHECK (
    predicted_label IN ('secure', 'potentially_insecure')
  ),
  predicted_class INTEGER NOT NULL CHECK (predicted_class IN (0, 1)),
  secure_probability DOUBLE PRECISION NOT NULL CHECK (
    secure_probability >= 0 AND secure_probability <= 1
  ),
  insecure_probability DOUBLE PRECISION NOT NULL CHECK (
    insecure_probability >= 0 AND insecure_probability <= 1
  ),
  model_version VARCHAR(40) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ml_predictions_project_id
  ON ml_predictions (project_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ml_predictions_created_at
  ON ml_predictions (created_at DESC);

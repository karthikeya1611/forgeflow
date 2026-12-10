-- ForgeFlow Phase 4 Migration: Code Intelligence Tables
-- Idempotent migration: safe to run repeatedly without deleting existing data.

CREATE TABLE IF NOT EXISTS code_uploads (
  id SERIAL PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  upload_uid VARCHAR(64) NOT NULL UNIQUE,
  original_filename VARCHAR(255) NOT NULL,
  storage_directory TEXT NOT NULL,
  total_files INTEGER NOT NULL DEFAULT 0 CHECK (total_files >= 0),
  supported_files INTEGER NOT NULL DEFAULT 0 CHECK (supported_files >= 0),
  total_size BIGINT NOT NULL DEFAULT 0 CHECK (total_size >= 0),
  detected_languages JSONB NOT NULL DEFAULT '{}'::jsonb,
  upload_status VARCHAR(30) NOT NULL DEFAULT 'uploaded' CHECK (
    upload_status IN ('uploaded', 'failed')
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_code_uploads_project_id
  ON code_uploads (project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS analysis_runs (
  id SERIAL PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  upload_id INTEGER NOT NULL REFERENCES code_uploads(id) ON DELETE CASCADE,
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'running', 'completed', 'failed')
  ),
  scanner_name VARCHAR(60) NOT NULL DEFAULT 'Semgrep Community Edition',
  scanner_version VARCHAR(60),
  error_message TEXT,
  total_findings INTEGER NOT NULL DEFAULT 0 CHECK (total_findings >= 0),
  error_findings INTEGER NOT NULL DEFAULT 0 CHECK (error_findings >= 0),
  warning_findings INTEGER NOT NULL DEFAULT 0 CHECK (warning_findings >= 0),
  info_findings INTEGER NOT NULL DEFAULT 0 CHECK (info_findings >= 0),
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_analysis_runs_project_id
  ON analysis_runs (project_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_analysis_runs_upload_id
  ON analysis_runs (upload_id);

CREATE INDEX IF NOT EXISTS idx_analysis_runs_status
  ON analysis_runs (status);

CREATE TABLE IF NOT EXISTS analysis_findings (
  id SERIAL PRIMARY KEY,
  analysis_run_id INTEGER NOT NULL REFERENCES analysis_runs(id) ON DELETE CASCADE,
  rule_id VARCHAR(255) NOT NULL,
  title VARCHAR(255) NOT NULL,
  message TEXT NOT NULL,
  severity VARCHAR(20) NOT NULL CHECK (
    severity IN ('ERROR', 'WARNING', 'INFO')
  ),
  original_severity VARCHAR(40),
  file_path TEXT NOT NULL,
  start_line INTEGER NOT NULL DEFAULT 1 CHECK (start_line >= 0),
  end_line INTEGER NOT NULL DEFAULT 1 CHECK (end_line >= 0),
  code_snippet TEXT NOT NULL DEFAULT '',
  category VARCHAR(120),
  cwe JSONB NOT NULL DEFAULT '[]'::jsonb,
  owasp JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_analysis_findings_run_id
  ON analysis_findings (analysis_run_id);

CREATE INDEX IF NOT EXISTS idx_analysis_findings_severity
  ON analysis_findings (analysis_run_id, severity);

CREATE INDEX IF NOT EXISTS idx_analysis_findings_file_path
  ON analysis_findings (analysis_run_id, file_path);

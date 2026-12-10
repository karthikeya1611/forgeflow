-- ForgeFlow Phase 7 Migration: Read-Only Analytics Query Indexes
-- Adds date-range indexes on existing timestamp columns without altering tables.

CREATE INDEX IF NOT EXISTS idx_analysis_runs_created_at
  ON analysis_runs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_copilot_messages_created_at
  ON copilot_messages (created_at DESC);

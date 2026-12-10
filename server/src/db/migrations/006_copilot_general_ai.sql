-- ForgeFlow Phase 4 AI Copilot Migration: General AI + Project-Aware Conversations
-- Idempotent migration: safe to run repeatedly without deleting existing records.

ALTER TABLE copilot_conversations
  ALTER COLUMN project_id DROP NOT NULL;

CREATE INDEX IF NOT EXISTS idx_copilot_conversations_general_updated
  ON copilot_conversations (updated_at DESC, id DESC)
  WHERE project_id IS NULL;

ALTER TABLE copilot_messages
  DROP CONSTRAINT IF EXISTS copilot_messages_mode_check;

ALTER TABLE copilot_messages
  ADD CONSTRAINT copilot_messages_mode_check CHECK (
    mode IN (
      'general_chat',
      'explain_code',
      'project_qa',
      'explain_bug',
      'suggest_fix',
      'generate_tests',
      'generate_docs'
    )
  );

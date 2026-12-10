-- ForgeFlow Phase 6 Migration: AI Copilot Conversation & Message Persistence
-- Idempotent migration: safe to run repeatedly without deleting existing data.

CREATE TABLE IF NOT EXISTS copilot_conversations (
  id SERIAL PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title VARCHAR(200) NOT NULL DEFAULT 'New Conversation',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT copilot_conversations_title_not_empty CHECK (
    char_length(trim(title)) > 0
  )
);

CREATE INDEX IF NOT EXISTS idx_copilot_conversations_project_id
  ON copilot_conversations (project_id, updated_at DESC);

CREATE OR REPLACE FUNCTION set_copilot_conversations_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_copilot_conversations_updated_at ON copilot_conversations;

CREATE TRIGGER trg_copilot_conversations_updated_at
  BEFORE UPDATE ON copilot_conversations
  FOR EACH ROW
  EXECUTE FUNCTION set_copilot_conversations_updated_at();

CREATE TABLE IF NOT EXISTS copilot_messages (
  id SERIAL PRIMARY KEY,
  conversation_id INTEGER NOT NULL REFERENCES copilot_conversations(id) ON DELETE CASCADE,
  role VARCHAR(20) NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  mode VARCHAR(40) NOT NULL CHECK (
    mode IN (
      'explain_code',
      'project_qa',
      'explain_bug',
      'suggest_fix',
      'generate_tests',
      'generate_docs'
    )
  ),
  model_name VARCHAR(120),
  context_files JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_copilot_messages_conversation_id
  ON copilot_messages (conversation_id, created_at ASC, id ASC);

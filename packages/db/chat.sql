CREATE TABLE IF NOT EXISTS chat_state (
  user_id uuid PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  messages jsonb NOT NULL DEFAULT '[]',
  constraints jsonb NOT NULL DEFAULT '{"allergens":[]}',
  pending_confirmation text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE chat_state ADD COLUMN IF NOT EXISTS pending_preview jsonb;

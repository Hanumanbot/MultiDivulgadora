-- IA de gerenciamento de grupos (17/12/2026): tudo DESLIGADO por padrão.
ALTER TABLE whatsapp_groups ADD COLUMN IF NOT EXISTS ai_posts_enabled BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE whatsapp_groups ADD COLUMN IF NOT EXISTS ai_replies_enabled BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE whatsapp_groups ADD COLUMN IF NOT EXISTS ai_moderation_enabled BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE whatsapp_groups ADD COLUMN IF NOT EXISTS ai_instructions TEXT;
ALTER TABLE whatsapp_groups ADD COLUMN IF NOT EXISTS ai_forbidden_words TEXT;
ALTER TABLE whatsapp_groups ADD COLUMN IF NOT EXISTS ai_moderation_action TEXT NOT NULL DEFAULT 'flag';
ALTER TABLE whatsapp_groups ADD COLUMN IF NOT EXISTS ai_reply_cooldown_minutes INTEGER NOT NULL DEFAULT 5;
ALTER TABLE whatsapp_connections ADD COLUMN IF NOT EXISTS ai_daily_reply_limit INTEGER NOT NULL DEFAULT 100;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='whatsapp_groups_ai_moderation_action_check') THEN
    ALTER TABLE whatsapp_groups ADD CONSTRAINT whatsapp_groups_ai_moderation_action_check
      CHECK (ai_moderation_action IN ('flag','delete','remove'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='whatsapp_groups_ai_reply_cooldown_check') THEN
    ALTER TABLE whatsapp_groups ADD CONSTRAINT whatsapp_groups_ai_reply_cooldown_check
      CHECK (ai_reply_cooldown_minutes BETWEEN 1 AND 1440);
  END IF;
END $$;
CREATE TABLE IF NOT EXISTS group_messages (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  connection_id INTEGER REFERENCES whatsapp_connections(id) ON DELETE SET NULL,
  group_id INTEGER REFERENCES whatsapp_groups(id) ON DELETE SET NULL,
  group_jid TEXT NOT NULL,
  participant_jid TEXT,
  participant_name TEXT,
  wa_message_id TEXT,
  direction TEXT NOT NULL DEFAULT 'in' CHECK (direction IN ('in','out')),
  body TEXT,
  status TEXT NOT NULL DEFAULT 'received',
  reply_to_id INTEGER REFERENCES group_messages(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_group_messages_wa
  ON group_messages(group_id, wa_message_id, direction)
  WHERE wa_message_id IS NOT NULL AND wa_message_id <> '';
CREATE INDEX IF NOT EXISTS idx_group_messages_tenant ON group_messages(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_group_messages_group ON group_messages(group_id, direction, created_at DESC);
CREATE TABLE IF NOT EXISTS moderation_events (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  connection_id INTEGER REFERENCES whatsapp_connections(id) ON DELETE SET NULL,
  group_id INTEGER REFERENCES whatsapp_groups(id) ON DELETE SET NULL,
  group_message_id INTEGER REFERENCES group_messages(id) ON DELETE SET NULL,
  participant_jid TEXT,
  reason TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('flag','delete','remove','skipped_admin','failed')),
  detail TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_moderation_events_tenant ON moderation_events(tenant_id, created_at DESC);

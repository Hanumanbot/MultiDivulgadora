-- Gerenciamento completo do WhatsApp (18/12/2026)

CREATE TABLE IF NOT EXISTS whatsapp_messages (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  connection_id INTEGER REFERENCES whatsapp_connections(id) ON DELETE CASCADE,
  chat_jid TEXT NOT NULL,
  participant_jid TEXT,
  participant_name TEXT,
  wa_message_id TEXT,
  direction TEXT NOT NULL DEFAULT 'in' CHECK (direction IN ('in','out')),
  body TEXT,
  media_type TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_wa_messages_wa
  ON whatsapp_messages(connection_id, chat_jid, wa_message_id, direction)
  WHERE wa_message_id IS NOT NULL AND wa_message_id <> '';
CREATE INDEX IF NOT EXISTS idx_wa_messages_chat ON whatsapp_messages(tenant_id, connection_id, chat_jid, created_at DESC);

-- WhatsApp via Evolution API (17/12/2026): cada conexão vira uma instância
-- Evolution (instance_name único, ex. md-t<tenant>-c<conexão>) e o status
-- ganha 'connecting' (aguardando leitura do QR Code).
-- Idempotente; o servidor também garante via ensureWhatsappSchema().
ALTER TABLE whatsapp_connections ADD COLUMN IF NOT EXISTS instance_name TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_wa_connections_instance
  ON whatsapp_connections(instance_name) WHERE instance_name IS NOT NULL AND instance_name <> '';
ALTER TABLE whatsapp_connections DROP CONSTRAINT IF EXISTS whatsapp_connections_status_check;
ALTER TABLE whatsapp_connections ADD CONSTRAINT whatsapp_connections_status_check
  CHECK (status IN ('disconnected','connecting','connected','error'));

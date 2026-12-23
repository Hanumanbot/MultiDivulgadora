-- Pagamentos de assinatura (Stripe cartão / OpenPix Pix) — idempotente.
-- O servidor também garante esta tabela sozinho (ensurePaymentsSchema),
-- então rodar isto é opcional/documentação. Só o webhook confirmado
-- marca status='paid' e ativa o plano do tenant.
CREATE TABLE IF NOT EXISTS payments (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('stripe','openpix')),
  external_id TEXT NOT NULL,
  plan TEXT NOT NULL,
  billing_period TEXT NOT NULL DEFAULT 'monthly' CHECK (billing_period IN ('monthly','annual')),
  currency TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','failed','cancelled','refunded','expired')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  paid_at TIMESTAMPTZ,
  UNIQUE (provider, external_id)
);
CREATE INDEX IF NOT EXISTS idx_payments_tenant ON payments(tenant_id, created_at DESC);
-- Bancos criados antes do status 'expired' (webhook CHARGE_EXPIRED do Pix
-- avulso de plano): troca o CHECK antigo pelo novo, idempotente. O servidor
-- também faz isto sozinho em ensurePaymentsSchema().
ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_status_check;
ALTER TABLE payments ADD CONSTRAINT payments_status_check
  CHECK (status IN ('pending','paid','failed','cancelled','refunded','expired'));

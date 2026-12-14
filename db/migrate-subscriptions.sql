-- Assinaturas recorrentes (Pix Automático OpenPix/Woovi) — idempotente.
-- O servidor também garante esta tabela sozinho (ensureSubscriptionsSchema),
-- então rodar isto é opcional/documentação. Não grava CPF/CNPJ nem endereço
-- do cliente: esses dados vão só para a Woovi na criação da assinatura.
-- Status: pending_authorization -> active (PIX_AUTOMATIC_APPROVED),
-- rejected (PIX_AUTOMATIC_REJECTED), past_due (ciclo recusado),
-- cancelled (cancelamento nosso ou webhook).
CREATE TABLE IF NOT EXISTS subscriptions (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  provider TEXT NOT NULL DEFAULT 'openpix' CHECK (provider IN ('openpix')),
  correlation_id TEXT NOT NULL,
  external_id TEXT,
  recurrency_id TEXT,
  plan TEXT NOT NULL,
  billing_period TEXT NOT NULL DEFAULT 'monthly' CHECK (billing_period IN ('monthly','annual')),
  currency TEXT NOT NULL DEFAULT 'BRL',
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  status TEXT NOT NULL DEFAULT 'pending_authorization'
    CHECK (status IN ('pending_authorization','active','rejected','cancelled','past_due')),
  next_charge_at TIMESTAMPTZ,
  last_paid_at TIMESTAMPTZ,
  authorized_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (provider, correlation_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_subscriptions_external
  ON subscriptions(provider, external_id) WHERE external_id IS NOT NULL AND external_id <> '';
CREATE INDEX IF NOT EXISTS idx_subscriptions_tenant ON subscriptions(tenant_id, created_at DESC);

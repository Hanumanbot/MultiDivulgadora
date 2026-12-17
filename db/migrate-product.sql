-- Pacote Produto (17/12/2026): login do afiliado, taxa de entrada com
-- split, créditos de IA por plano e recuperação de senha.
-- Idempotente nos 3 lugares: db/init.sql, db/migrate-product.sql e
-- ensureProductSchema() em server/index.js.

-- Afiliado ganha senha própria e status de taxa de entrada pendente.
ALTER TABLE affiliates ADD COLUMN IF NOT EXISTS password_hash TEXT;
ALTER TABLE affiliates ADD COLUMN IF NOT EXISTS entry_fee_amount_cents INTEGER
  CHECK (entry_fee_amount_cents IS NULL OR entry_fee_amount_cents >= 0);
ALTER TABLE affiliates ADD COLUMN IF NOT EXISTS entry_fee_paid_at TIMESTAMPTZ;
ALTER TABLE affiliates DROP CONSTRAINT IF EXISTS affiliates_status_check;
ALTER TABLE affiliates ADD CONSTRAINT affiliates_status_check
  CHECK (status IN ('active','paused','pending_payment'));

-- Tokens de uso único (convite do afiliado e recuperação de senha).
-- Só o hash SHA-256 do token fica no banco; o token puro nunca é logado.
CREATE TABLE IF NOT EXISTS auth_tokens (
  id SERIAL PRIMARY KEY,
  purpose TEXT NOT NULL CHECK (purpose IN ('affiliate_invite','password_reset')),
  tenant_id INTEGER REFERENCES tenants(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  affiliate_id INTEGER REFERENCES affiliates(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_auth_tokens_lookup
  ON auth_tokens(purpose, token_hash);

-- Sessão do afiliado: separada da sessão do lojista (cookie próprio).
CREATE TABLE IF NOT EXISTS affiliate_sessions (
  id SERIAL PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  affiliate_id INTEGER NOT NULL REFERENCES affiliates(id) ON DELETE CASCADE,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_affiliate_sessions_token
  ON affiliate_sessions(token_hash);

-- Cobrança da taxa de entrada do afiliado: conta Woovi da Multi com split
-- para a subconta do lojista (mesmo desenho dos produtos).
CREATE TABLE IF NOT EXISTS affiliate_entry_charges (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  affiliate_id INTEGER NOT NULL REFERENCES affiliates(id) ON DELETE CASCADE,
  correlation_id TEXT NOT NULL UNIQUE,
  payment_link_url TEXT,
  br_code TEXT,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  platform_fee_pct NUMERIC(6,2),
  platform_fee_cents INTEGER NOT NULL DEFAULT 0 CHECK (platform_fee_cents >= 0),
  seller_amount_cents INTEGER NOT NULL DEFAULT 0 CHECK (seller_amount_cents >= 0),
  subaccount_pix_key TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','paid','cancelled','expired')),
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_aff_entry_charges_affiliate
  ON affiliate_entry_charges(affiliate_id, created_at DESC);

-- Créditos de IA por plano (desenho aprovado em 13/12/2026).
-- Saldo em lotes: incluídos do plano (não acumulam, renovam por mês;
-- Free = 25 uma única vez) e pacotes comprados (validade de 90 dias).
CREATE TABLE IF NOT EXISTS ai_credit_accounts (
  tenant_id INTEGER PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  included_period TEXT,
  included_granted INTEGER NOT NULL DEFAULT 0 CHECK (included_granted >= 0),
  free_granted BOOLEAN NOT NULL DEFAULT false,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ai_credit_lots (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  source TEXT NOT NULL CHECK (source IN ('included','purchased')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  remaining INTEGER NOT NULL CHECK (remaining >= 0),
  period TEXT,
  reference TEXT UNIQUE,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ai_credit_lots_tenant
  ON ai_credit_lots(tenant_id, source, expires_at);
CREATE TABLE IF NOT EXISTS ai_credit_ledger (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN
    ('included_grant','purchase','debit','expire','adjustment')),
  credits INTEGER NOT NULL,
  balance_after INTEGER NOT NULL,
  description TEXT,
  reference TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ai_credit_ledger_tenant
  ON ai_credit_ledger(tenant_id, created_at DESC);
-- Reserva antes de gerar; débito só no sucesso (commit), falha libera.
CREATE TABLE IF NOT EXISTS ai_credit_reservations (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  credits INTEGER NOT NULL CHECK (credits > 0),
  kind TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'reserved'
    CHECK (status IN ('reserved','committed','released')),
  reference TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ai_credit_reservations_tenant
  ON ai_credit_reservations(tenant_id, status);
-- Compra de pacote de créditos (Pix OpenPix ou cartão Stripe); o webhook
-- confirmado credita o lote, idempotente por (provider, external_id).
CREATE TABLE IF NOT EXISTS ai_credit_purchases (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('stripe','openpix')),
  external_id TEXT NOT NULL,
  pack TEXT NOT NULL,
  credits INTEGER NOT NULL CHECK (credits > 0),
  currency TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','paid','failed','cancelled','expired')),
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (provider, external_id)
);
CREATE INDEX IF NOT EXISTS idx_ai_credit_purchases_tenant
  ON ai_credit_purchases(tenant_id, created_at DESC);

-- Vídeo gerado com créditos da plataforma: reserva ligada à mídia para
-- debitar só quando o vídeo fica pronto (falha libera a reserva).
ALTER TABLE ad_media ADD COLUMN IF NOT EXISTS credit_reservation_id INTEGER
  REFERENCES ai_credit_reservations(id) ON DELETE SET NULL;
ALTER TABLE ad_media ADD COLUMN IF NOT EXISTS credit_cost INTEGER
  CHECK (credit_cost IS NULL OR credit_cost >= 0);
ALTER TABLE ad_media ADD COLUMN IF NOT EXISTS funding TEXT
  CHECK (funding IS NULL OR funding IN ('byok','credits'));

-- Anúncio a partir de foto (17/12/2026): visão BYOK, criativo com máscara,
-- vídeo BYOK assíncrono e link de pagamento Woovi do produto com SPLIT.
-- Idempotente nos 3 lugares: db/init.sql, db/migrate-photo-ads.sql e
-- ensurePhotoAdSchema() em server/index.js.
-- Mídia (foto, criativos e vídeo) fica em BYTEA no Postgres: o deploy atual
-- não tem volume para o app, e assim a mídia entra no backup do banco e o
-- envio ao WhatsApp usa base64 direto, sem URL pública.
-- Contas (decisão do Rodrigo, 17/12/2026): o lojista NÃO usa conta Woovi
-- própria. Toda cobrança de produto sai pela conta da Multi
-- (OPENPIX_APP_ID do .env) com split para a subconta do lojista
-- (identificada pela chave Pix dele); o restante fica na conta principal
-- como taxa da plataforma. Sem campo de AppID do lojista.
ALTER TABLE ai_connections ADD COLUMN IF NOT EXISTS vision_model TEXT;
ALTER TABLE ai_connections ADD COLUMN IF NOT EXISTS video_provider TEXT;
ALTER TABLE ai_connections ADD COLUMN IF NOT EXISTS video_model TEXT;
ALTER TABLE ai_connections ADD COLUMN IF NOT EXISTS video_base_url TEXT;
ALTER TABLE ai_connections ADD COLUMN IF NOT EXISTS video_api_key_encrypted TEXT;
ALTER TABLE ai_connections ADD COLUMN IF NOT EXISTS video_api_key_iv TEXT;
ALTER TABLE ai_connections ADD COLUMN IF NOT EXISTS video_api_key_tag TEXT;

ALTER TABLE ad_catalog ADD COLUMN IF NOT EXISTS category TEXT;
ALTER TABLE ad_catalog ADD COLUMN IF NOT EXISTS post_text TEXT;
ALTER TABLE ad_catalog ADD COLUMN IF NOT EXISTS payment_link_url TEXT;
ALTER TABLE ad_catalog ADD COLUMN IF NOT EXISTS payment_correlation_id TEXT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS category TEXT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS post_text TEXT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS payment_link_url TEXT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS payment_correlation_id TEXT;

CREATE TABLE IF NOT EXISTS ad_media (
  id SERIAL PRIMARY KEY,
  public_id TEXT NOT NULL UNIQUE,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  ad_id INTEGER REFERENCES ad_catalog(id) ON DELETE CASCADE,
  product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK (kind IN ('photo','creative_square','creative_story','video')),
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
  width INTEGER,
  height INTEGER,
  duration_seconds INTEGER,
  aspect TEXT,
  style TEXT,
  status TEXT NOT NULL DEFAULT 'ready' CHECK (status IN ('generating','ready','error')),
  provider TEXT,
  provider_job_id TEXT,
  prompt TEXT,
  error TEXT,
  data BYTEA,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ad_media_tenant ON ad_media(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ad_media_ad ON ad_media(ad_id, kind, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ad_media_generating ON ad_media(status) WHERE status='generating';

ALTER TABLE queue_items ADD COLUMN IF NOT EXISTS media_id INTEGER REFERENCES ad_media(id) ON DELETE SET NULL;

-- Subconta Woovi do lojista dentro da conta da Multi. Na Woovi a subconta é
-- identificada pela chave Pix do recebedor (é também o destino do saque).
-- platform_fee_pct NULL = padrão do plano; withdrawal_fee_cents NULL =
-- padrão da plataforma (markup sobre o custo Woovi de saque).
CREATE TABLE IF NOT EXISTS tenant_payment_accounts (
  tenant_id INTEGER PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  pix_key TEXT,
  pix_key_type TEXT,
  subaccount_name TEXT,
  woovi_subaccount_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','error')),
  status_detail TEXT,
  platform_fee_pct NUMERIC(6,2) CHECK (platform_fee_pct IS NULL OR (platform_fee_pct >= 0 AND platform_fee_pct <= 100)),
  withdrawal_fee_cents INTEGER CHECK (withdrawal_fee_cents IS NULL OR withdrawal_fee_cents >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Cobranças Pix de produto/anúncio (link divulgado nos grupos), sempre na
-- conta da Multi com split: seller_amount_cents vai para a subconta do
-- lojista, platform_fee_cents fica na conta principal.
CREATE TABLE IF NOT EXISTS product_payment_charges (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  ad_id INTEGER REFERENCES ad_catalog(id) ON DELETE SET NULL,
  product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
  correlation_id TEXT NOT NULL UNIQUE,
  payment_link_url TEXT,
  br_code TEXT,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  platform_fee_pct NUMERIC(6,2),
  platform_fee_cents INTEGER NOT NULL DEFAULT 0 CHECK (platform_fee_cents >= 0),
  seller_amount_cents INTEGER NOT NULL DEFAULT 0 CHECK (seller_amount_cents >= 0),
  subaccount_pix_key TEXT,
  group_number INTEGER CHECK (group_number IS NULL OR group_number > 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','cancelled','expired')),
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_product_charges_tenant ON product_payment_charges(tenant_id, created_at DESC);

-- Venda de produto confirmada pelo webhook (idempotente por correlation_id).
-- Com group_number de afiliado, também entra em affiliate_sales/comissão.
CREATE TABLE IF NOT EXISTS product_sales (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  ad_id INTEGER REFERENCES ad_catalog(id) ON DELETE SET NULL,
  product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
  affiliate_id INTEGER REFERENCES affiliates(id) ON DELETE SET NULL,
  group_number INTEGER,
  correlation_id TEXT NOT NULL UNIQUE,
  product_title TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  platform_fee_cents INTEGER NOT NULL DEFAULT 0,
  seller_amount_cents INTEGER NOT NULL DEFAULT 0,
  sold_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_product_sales_tenant ON product_sales(tenant_id, sold_at DESC);

-- Saques da subconta para a chave Pix do lojista. A taxa de saque cobrada
-- (markup) é debitada da subconta para a conta principal via
-- POST /subaccount/{pixKey}/debit antes do saque do líquido; se o saque
-- falhar depois do débito, o status fica 'fee_debited' e o retry retoma só
-- o saque, sem debitar a taxa de novo.
CREATE TABLE IF NOT EXISTS tenant_withdrawals (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  fee_cents INTEGER NOT NULL DEFAULT 0 CHECK (fee_cents >= 0),
  net_cents INTEGER NOT NULL CHECK (net_cents > 0),
  pix_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested','fee_debited','sent','failed')),
  detail TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_tenant_withdrawals_tenant ON tenant_withdrawals(tenant_id, created_at DESC);

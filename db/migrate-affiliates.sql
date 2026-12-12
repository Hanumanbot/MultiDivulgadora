-- Multi Divulgadora — migração da solução de afiliados (idempotente).
-- O servidor também garante este schema em runtime (ensureAffiliateSchema),
-- então rodar isto manualmente é opcional: psql "$DATABASE_URL" -f db/migrate-affiliates.sql

-- --- Solução de afiliados (base, sem credencial de marketplace) ---
-- O lojista cadastra afiliados (cada um com seu grupo, ex. grupo 17, e sua
-- comissão individual), um banco de anúncios para divulgar e registra as
-- vendas (manual hoje; importação de marketplace depois, sem duplicar pelo
-- external_order_id). Pagamento ao afiliado é manual/Zoop depois
-- (affiliate_payouts é só o registro). Sem limite de plano nesta base.
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS affiliate_enabled BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS affiliate_entry_fee_enabled BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS affiliate_entry_fee_cents INTEGER NOT NULL DEFAULT 0 CHECK (affiliate_entry_fee_cents >= 0);

CREATE TABLE IF NOT EXISTS affiliates (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  email TEXT,
  whatsapp TEXT,
  commission_pct NUMERIC(6,2) NOT NULL DEFAULT 0 CHECK (commission_pct >= 0 AND commission_pct <= 100),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused')),
  group_number INTEGER CHECK (group_number > 0),
  group_label TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, group_number)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_affiliates_tenant_email ON affiliates(tenant_id, lower(email)) WHERE email IS NOT NULL AND email <> '';
CREATE INDEX IF NOT EXISTS idx_affiliates_tenant ON affiliates(tenant_id);

-- Banco de anúncios: ofertas de marketplace para o afiliado divulgar.
-- Separado de products (produto próprio do lojista, com tipo/vitrine):
-- aqui o essencial é título, imagem, link do marketplace e preço.
CREATE TABLE IF NOT EXISTS ad_catalog (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT,
  image_url TEXT,
  product_url TEXT,
  marketplace TEXT NOT NULL DEFAULT 'outro' CHECK (marketplace IN ('shopee','tiktok','mercado_livre','outro')),
  price_cents INTEGER NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
  commission_base_cents INTEGER CHECK (commission_base_cents IS NULL OR commission_base_cents >= 0),
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ad_catalog_tenant ON ad_catalog(tenant_id);

CREATE TABLE IF NOT EXISTS affiliate_sales (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  affiliate_id INTEGER NOT NULL REFERENCES affiliates(id) ON DELETE CASCADE,
  ad_id INTEGER REFERENCES ad_catalog(id) ON DELETE SET NULL,
  marketplace TEXT NOT NULL DEFAULT 'outro' CHECK (marketplace IN ('shopee','tiktok','mercado_livre','outro')),
  external_order_id TEXT,
  product_title TEXT NOT NULL,
  sale_amount_cents INTEGER NOT NULL CHECK (sale_amount_cents >= 0),
  commission_pct NUMERIC(6,2) NOT NULL CHECK (commission_pct >= 0 AND commission_pct <= 100),
  commission_cents INTEGER NOT NULL DEFAULT 0 CHECK (commission_cents >= 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','paid','cancelled')),
  sold_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_affiliate_sales_external ON affiliate_sales(tenant_id, external_order_id) WHERE external_order_id IS NOT NULL AND external_order_id <> '';
CREATE INDEX IF NOT EXISTS idx_affiliate_sales_tenant ON affiliate_sales(tenant_id, sold_at DESC);
CREATE INDEX IF NOT EXISTS idx_affiliate_sales_affiliate ON affiliate_sales(affiliate_id, status);

-- Pagamento manual ao afiliado (Zoop/manual): só registro, sem transferência.
CREATE TABLE IF NOT EXISTS affiliate_payouts (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  affiliate_id INTEGER NOT NULL REFERENCES affiliates(id) ON DELETE CASCADE,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  method TEXT NOT NULL DEFAULT 'manual' CHECK (method IN ('zoop','manual','pix','outro')),
  note TEXT,
  paid_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_affiliate_payouts_affiliate ON affiliate_payouts(affiliate_id);

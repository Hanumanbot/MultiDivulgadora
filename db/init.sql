-- Multi Divulgadora — esquema Postgres 16
-- Rode na primeira subida: psql "$DATABASE_URL" -f db/init.sql
-- (o docker-compose já monta este arquivo em /docker-entrypoint-initdb.d)
-- Multi-tenant: cadastro principal por formulário (e-mail + senha);
-- Google OAuth é só uma opção de login. 1 conta = 1 tenant.
-- Planos são estáticos no código (server/index.js, PLANS) — não há tabela plans.
-- Link de pagamento: provider 'manual' por enquanto; a integração Zoop
-- (subagent) está estacionada e entra depois em POST /api/payment-links.
CREATE TABLE IF NOT EXISTS tenants (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT UNIQUE,
  owner_user_id INTEGER,
  plan TEXT NOT NULL DEFAULT 'free' CHECK (plan IN ('free','ini','pro','cre','emp')),
  billing_period TEXT NOT NULL DEFAULT 'monthly' CHECK (billing_period IN ('monthly','annual')),
  operating_days TEXT NOT NULL DEFAULT '1,2,3,4,5',
  operating_start TIME NOT NULL DEFAULT '09:00',
  operating_end TIME NOT NULL DEFAULT '18:00',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER REFERENCES tenants(id) ON DELETE CASCADE,
  google_sub TEXT UNIQUE,
  email TEXT UNIQUE,
  password_hash TEXT,
  name TEXT,
  picture TEXT,
  phone TEXT,
  role TEXT NOT NULL DEFAULT 'owner' CHECK (role IN ('owner','reseller','admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS sessions (
  id SERIAL PRIMARY KEY,
  token_hash TEXT UNIQUE,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  tenant_id INTEGER REFERENCES tenants(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_sessions_token_hash ON sessions(token_hash);
CREATE INDEX IF NOT EXISTS idx_users_tenant ON users(tenant_id);

-- Leads da home (formulário público, sem tenant — viram conta depois)
CREATE TABLE IF NOT EXISTS leads (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  whatsapp TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'home',
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','contacted','converted')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_leads_email ON leads(email);

CREATE TABLE IF NOT EXISTS products (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  price_cents INTEGER NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
  type TEXT NOT NULL DEFAULT 'physical' CHECK (type IN ('physical','course','service','mentorship')),
  image_url TEXT,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS affiliate_ids (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER REFERENCES tenants(id) ON DELETE CASCADE,
  marketplace TEXT NOT NULL CHECK (marketplace IN ('shopee','amazon','magalu','mercado_livre','tiktok_shop','shein','natura','avon')),
  affiliate_id TEXT NOT NULL,
  sub_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, marketplace)
);
CREATE TABLE IF NOT EXISTS whatsapp_connections (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER REFERENCES tenants(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  phone TEXT,
  provider TEXT NOT NULL DEFAULT 'evolution',
  status TEXT NOT NULL DEFAULT 'disconnected' CHECK (status IN ('disconnected','connecting','connected','error')),
  instance_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_wa_connections_instance
  ON whatsapp_connections(instance_name) WHERE instance_name IS NOT NULL AND instance_name <> '';
CREATE TABLE IF NOT EXISTS whatsapp_groups (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER REFERENCES tenants(id) ON DELETE CASCADE,
  connection_id INTEGER REFERENCES whatsapp_connections(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  group_jid TEXT,
  niche TEXT,
  member_count INTEGER NOT NULL DEFAULT 0 CHECK (member_count >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS posts (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER REFERENCES tenants(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('affiliate','shop','payment')),
  title TEXT,
  content TEXT NOT NULL,
  product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
  marketplace TEXT,
  link_url TEXT,
  tone TEXT NOT NULL DEFAULT 'friendly' CHECK (tone IN ('urgent','friendly','professional')),
  ai_generated BOOLEAN NOT NULL DEFAULT false,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','queued','sent')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS queue_items (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER REFERENCES tenants(id) ON DELETE CASCADE,
  group_id INTEGER REFERENCES whatsapp_groups(id) ON DELETE CASCADE,
  post_id INTEGER REFERENCES posts(id) ON DELETE SET NULL,
  content TEXT NOT NULL,
  link_url TEXT,
  scheduled_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  interval_minutes INTEGER NOT NULL DEFAULT 5 CHECK (interval_minutes BETWEEN 1 AND 30),
  priority INTEGER NOT NULL DEFAULT 0 CHECK (priority IN (0,1)),
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sent','failed','skipped','cancelled')),
  sent_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_queue_due ON queue_items(status, scheduled_at, priority);

-- Conexão de IA do cliente (BYOK). A chave NUNCA é devolvida pela API nem
-- aparece em log: fica cifrada (AES-256-GCM) em api_key_encrypted/iv/tag.
CREATE TABLE IF NOT EXISTS ai_connections (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER REFERENCES tenants(id) ON DELETE CASCADE UNIQUE,
  provider TEXT NOT NULL DEFAULT 'anthropic',
  model TEXT NOT NULL DEFAULT 'claude-sonnet-5-5',
  base_url TEXT NOT NULL DEFAULT 'https://api.anthropic.com/v1',
  api_key_encrypted TEXT,
  api_key_iv TEXT,
  api_key_tag TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Prompts pré-programados da plataforma (globais, não por tenant).
-- O backend chama a IA do cliente com um destes prompts + variáveis.
CREATE TABLE IF NOT EXISTS ai_prompts (
  id SERIAL PRIMARY KEY,
  key TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  system_prompt TEXT NOT NULL,
  variables JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_default BOOLEAN NOT NULL DEFAULT true,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Link de pagamento — PLACEHOLDER MANUAL por enquanto.
-- provider 'manual': o dono cola o próprio link (manual_url) ou deixa
-- aguardando (status awaiting_manual_link). zoop_ref/zoop_url ficam para
-- quando a integração com o subagent Zoop for formulada (ver README).
CREATE TABLE IF NOT EXISTS payment_links (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER REFERENCES tenants(id) ON DELETE CASCADE,
  seller_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  product_name TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  method TEXT NOT NULL CHECK (method IN ('pix','link','boleto')),
  installments INTEGER NOT NULL DEFAULT 1 CHECK (installments BETWEEN 1 AND 21),
  type TEXT NOT NULL DEFAULT 'physical' CHECK (type IN ('physical','course','service','mentorship')),
  tone TEXT NOT NULL DEFAULT 'friendly' CHECK (tone IN ('urgent','friendly','professional')),
  manual_url TEXT,
  status TEXT NOT NULL DEFAULT 'awaiting_manual_link' CHECK (status IN ('awaiting_manual_link','active','paid','cancelled')),
  provider TEXT NOT NULL DEFAULT 'manual',
  zoop_ref TEXT,
  zoop_url TEXT,
  ref_code TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS resellers (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER REFERENCES tenants(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  email TEXT,
  whatsapp TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS vitrine_settings (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER REFERENCES tenants(id) ON DELETE CASCADE UNIQUE,
  title TEXT NOT NULL DEFAULT 'Minha vitrine',
  slug TEXT UNIQUE NOT NULL,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_products_tenant ON products(tenant_id);
CREATE INDEX IF NOT EXISTS idx_affiliate_tenant ON affiliate_ids(tenant_id);
CREATE INDEX IF NOT EXISTS idx_connections_tenant ON whatsapp_connections(tenant_id);
CREATE INDEX IF NOT EXISTS idx_groups_tenant ON whatsapp_groups(tenant_id);
CREATE INDEX IF NOT EXISTS idx_posts_tenant ON posts(tenant_id);
CREATE INDEX IF NOT EXISTS idx_queue_tenant ON queue_items(tenant_id);
CREATE INDEX IF NOT EXISTS idx_payment_links_tenant ON payment_links(tenant_id);
CREATE INDEX IF NOT EXISTS idx_resellers_tenant ON resellers(tenant_id);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_tenants_owner_user') THEN
    ALTER TABLE tenants ADD CONSTRAINT fk_tenants_owner_user
      FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END $$;

-- Prompts pré-programados (seed). Variáveis entre {{chaves}} são preenchidas
-- pelo backend com os dados do produto/oferta — nunca inventadas pela IA.
INSERT INTO ai_prompts (key, name, system_prompt, variables) VALUES
('post_afiliado', 'Post de afiliado',
 'Você escreve posts curtos de oferta para WhatsApp, em português brasileiro, para um afiliado de marketplace. Regras: use SOMENTE os dados fornecidos (produto, preço, marketplace, link de afiliado e SubID). Não invente preços, descontos, estoque ou prazos. Não crie falsa urgência sobre estoque, a não ser que o dado venha no pedido. Inclua o link de afiliado exatamente como fornecido, com o SubID. Termine com uma chamada para ação curta. Tom: {{tom}}.',
 '["produto","preco","marketplace","link","subid","tom"]'::jsonb),
('post_lojista', 'Post do lojista',
 'Você escreve posts curtos de oferta para WhatsApp, em português brasileiro, para um lojista que vende o próprio produto. Regras: use SOMENTE os dados fornecidos (produto, preço, tipo, link da vitrine ou de pagamento). Não invente preços, descontos, estoque ou prazos. Não crie falsa urgência sobre estoque, a não ser que o dado venha no pedido. Termine com uma chamada para ação curta. Tom: {{tom}}.',
 '["produto","preco","tipo","link","tom"]'::jsonb),
('mensagem_pagamento', 'Mensagem de pagamento',
 'Você escreve a mensagem de venda que acompanha um link de pagamento no WhatsApp, em português brasileiro. Regras: use SOMENTE os dados fornecidos (produto, preço, forma de pagamento, parcelas e link). Se for PIX, deixe claro que é à vista. Se for cartão ou boleto, mostre o parcelamento informado (até 21x) e o valor de cada parcela somente se ele for fornecido. Não invente valores, prazos ou condições. Tom: {{tom}}.',
 '["produto","preco","forma","parcelas","link","tom"]'::jsonb),
('chamada_persuasiva', 'Chamada persuasiva',
 'Você escreve UMA headline persuasiva (uma linha) e UMA chamada para ação curta para uma oferta de WhatsApp, em português brasileiro. Use SOMENTE os dados fornecidos (produto e preço). Não invente descontos, estoque ou prazos. Não use palavras como "últimas unidades" ou "acaba hoje" sem que isso venha no pedido. Tom: {{tom}}.',
 '["produto","preco","tom"]'::jsonb),
('reescrita_espelhamento', 'Reescrita de espelhamento',
 'Você reescreve uma oferta recebida de um grupo de ofertas, em português brasileiro, mantendo TODOS os fatos e preços originais e trocando apenas o link pelo link de afiliado fornecido ({{link}}). Não altere preços, não invente descontos e não adicione informações que não estavam na oferta original. Se a oferta original tiver cupom, mantenha-o. Tom: {{tom}}.',
 '["oferta_original","link","tom"]'::jsonb)
ON CONFLICT (key) DO NOTHING;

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

-- Afiliados nos recebimentos (22/12/2026): o afiliado cadastra a própria
-- chave Pix e ganha uma subconta na conta da plataforma, igual ao lojista.
-- Na venda de produto atribuída pelo group_number, a comissão dele entra
-- direto na divisão do pagamento (lojista + afiliado + plataforma) quando
-- a subconta está ativa; sem chave ativa, a comissão segue o registro
-- manual atual. Idempotente nos 3 lugares: db/init.sql,
-- db/migrate-affiliate-payments.sql e ensureAffiliatePaymentSchema() em
-- server/index.js. Para o cliente é Recebimentos/saldo/saque — o nome do
-- provedor não aparece na interface.

CREATE TABLE IF NOT EXISTS affiliate_payment_accounts (
  affiliate_id INTEGER PRIMARY KEY REFERENCES affiliates(id) ON DELETE CASCADE,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  pix_key TEXT,
  pix_key_type TEXT,
  subaccount_name TEXT,
  woovi_subaccount_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','error')),
  status_detail TEXT,
  withdrawal_fee_cents INTEGER CHECK (withdrawal_fee_cents IS NULL OR withdrawal_fee_cents >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_aff_pay_accounts_tenant
  ON affiliate_payment_accounts(tenant_id, affiliate_id);

-- Saques do afiliado para a própria chave Pix, mesmo desenho do lojista:
-- a taxa de saque é debitada antes do líquido; se o saque falhar depois
-- do débito, status 'fee_debited' e a nova tentativa não debita de novo.
CREATE TABLE IF NOT EXISTS affiliate_withdrawals (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  affiliate_id INTEGER NOT NULL REFERENCES affiliates(id) ON DELETE CASCADE,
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
CREATE INDEX IF NOT EXISTS idx_aff_withdrawals_affiliate
  ON affiliate_withdrawals(affiliate_id, created_at DESC);

-- Divisão em três na cobrança de produto: seller_amount_cents (lojista) +
-- affiliate_amount_cents (comissão do afiliado) + platform_fee_cents
-- (plataforma) = amount_cents. affiliate_amount_cents = 0 quando o
-- afiliado não tem subconta ativa (comissão manual, como hoje).
ALTER TABLE product_payment_charges
  ADD COLUMN IF NOT EXISTS affiliate_id INTEGER REFERENCES affiliates(id) ON DELETE SET NULL;
ALTER TABLE product_payment_charges
  ADD COLUMN IF NOT EXISTS affiliate_commission_pct NUMERIC(6,2);
ALTER TABLE product_payment_charges
  ADD COLUMN IF NOT EXISTS affiliate_amount_cents INTEGER NOT NULL DEFAULT 0
  CHECK (affiliate_amount_cents >= 0);
ALTER TABLE product_payment_charges
  ADD COLUMN IF NOT EXISTS affiliate_pix_key TEXT;
ALTER TABLE product_payment_charges
  ADD COLUMN IF NOT EXISTS commission_base_cents INTEGER
  CHECK (commission_base_cents IS NULL OR commission_base_cents >= 0);

ALTER TABLE product_sales
  ADD COLUMN IF NOT EXISTS affiliate_amount_cents INTEGER NOT NULL DEFAULT 0;

-- Como a comissão foi paga: 'balance' = caiu no saldo do afiliado na
-- divisão do pagamento (ou foi marcada como paga pelo saldo, sem
-- transferência inventada); 'manual' = registro manual do lojista.
ALTER TABLE affiliate_sales
  ADD COLUMN IF NOT EXISTS commission_paid_via TEXT
  CHECK (commission_paid_via IS NULL OR commission_paid_via IN ('manual','balance'));
ALTER TABLE affiliate_sales
  ADD COLUMN IF NOT EXISTS commission_paid_at TIMESTAMPTZ;

ALTER TABLE affiliate_payouts DROP CONSTRAINT IF EXISTS affiliate_payouts_method_check;
ALTER TABLE affiliate_payouts ADD CONSTRAINT affiliate_payouts_method_check
  CHECK (method IN ('zoop','manual','pix','outro','balance'));

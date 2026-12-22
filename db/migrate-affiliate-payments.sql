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

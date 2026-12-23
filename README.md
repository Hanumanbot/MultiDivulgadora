# Multi Divulgadora — Backend MVP

**Foco:** solução para o lojista no WhatsApp (produto próprio, link de pagamento, revendedores, grupos e fila) **e, desde 12/12/2026, a base da solução de afiliados** — banco de anúncios, afiliado identificado pelo grupo, comissão individual e acumulado. As integrações de marketplace (Shopee, TikTok Shop, Mercado Livre) entram depois via API de desenvolvedor; a base de afiliados não depende de credencial de marketplace (venda manual/importada).

Automação de vendas no WhatsApp com IA para lojistas com revendedores e representantes (e, na Fase 2, afiliados de marketplaces). A plataforma escreve o post, coloca o link de afiliado ou de pagamento e envia para os grupos no horário escolhido.

Stack (a mesma do 3D System): **Node 20 vanilla, só a dependência `pg`, HTTP nativo, Postgres 16, Docker Compose + nginx + certbot**. Sem frameworks.

## O que é real e o que é placeholder (honesto)

| Módulo | Estado no MVP |
|---|---|
| Cadastro da home (`POST /api/auth/register`) | Real — cria tenant + owner (nome, e-mail, WhatsApp e senha) e já entra logado |
| Leads (`POST /api/leads`) | Real — salva no Postgres (formulário público de interesse) |
| Login por formulário + multi-tenant | Real — cadastro principal é e-mail + senha (hash scrypt com salt); 1 conta = 1 tenant, sessão 30 dias, só o hash SHA-256 da sessão fica no banco |
| Login Google (opcional) | Real — só uma opção de login; se o e-mail já tiver conta pelo formulário, o Google é vinculado ao mesmo tenant |
| Planos + limites (grupos, conexões, revendedores) | Real no servidor — `GET /api/plans`; troca de plano só grava o plano, **sem checkout e sem cobrança** |
| Produtos, vitrine, revendedores | Real — fluxo do lojista (Fase 1) |
| Solução de afiliados (banco de anúncios, grupo, comissão, acumulado) | Real a base — afiliados com comissão individual e número de grupo único, `ad_catalog`, vendas manuais com comissão calculada e snapshot, payouts manuais; **sem limite de plano nesta base**. Integração Shopee/TikTok/Mercado Livre ainda não: venda é registrada manual/importada (`external_order_id` único evita duplicar) |
| IDs de afiliado, espelhamento, modo clone, SubID | Tabelas/rotas existem; integração de marketplace entra depois |
| Conexão de IA do cliente (BYOK) + prompts pré-programados | Real — a chave fica cifrada (AES-256-GCM); sem conexão, `POST /api/posts/generate` usa o modelo local e responde `fallback:true` (nunca finge que foi IA) |
| WhatsApp: conexões, grupos, fila (intervalo 1–30 min, fura-fila, horário de funcionamento) | Real — Evolution API self-hosted (QR Code, grupos); **sem `EVOLUTION_API_KEY`, os itens ficam em `queued` e nada é marcado como enviado** |
| Link de pagamento | **Placeholder manual** — `POST /api/payment-links` aceita `manual_url` (status `active`) ou fica `awaiting_manual_link`. Nenhum link é gerado automaticamente e nenhum link falso é inventado |

### Zoop subagent — ponto de integração (estacionado)

O subagent de pagamentos (Zoop) foi estacionado pelo Rodrigo em 10/12/2026 e será formulado depois. O ponto de integração é `POST /api/payment-links` em `server/index.js` (comentário `Zoop subagent integration point`): quando o subagent for formulado, implemente ali a criação da cobrança no Zoop, grave `zoop_ref`/`zoop_url` (colunas já existem) e devolva status `active` com a URL real — mantendo o fallback manual. O subagent também vai operar um número de WhatsApp; isso ainda precisa ser definido (número de cada cliente ou número central) antes de implementar o webhook de mensagens recebidas.

## Planos

| Plano | Preço | Grupos | Conexões | Revendedores | Taxa Pix por venda | IA dos grupos |
|---|---|---|---|---|---|---|
| Free | R$ 0 | 1 | 1 | 0 | **10% (a maior)** | Não |
| Iniciante | R$ 59,90/mês | 1 | 1 | 0 | 7% | Sim |
| Pro | R$ 89,90/mês | 5 | 2 | 5 | 5% | Sim |
| Creators | R$ 149/mês | 15 | 3 | 20 | 3% | Sim |
| Empresarial | a partir de R$ 300/mês | 25–300 | 5 | 100 | 2% | Sim |

Anual: −20% no valor mensal. Garantia: 7 dias. Link de pagamento Pix em todos os planos.

**Regra do plano Grátis (decisão do Rodrigo, 22/12/2026):** taxa Pix maior
(10%, cai para 7/5/3/2% nos pagos — `PLAN_PLATFORM_FEE_PCT`, fonte única,
exposta em `GET /api/plans` e em Recebimentos), **somente 1 grupo** (vale
para sincronizar, criar grupo pelo gerenciamento do WhatsApp, cadastrar
grupo e agendar post; quem tem grupos além do limite após downgrade só
agenda nos primeiros até o limite) e **sem acesso a controlar a IA dos
grupos** — respostas automáticas, moderação e posts gerados por IA são
bloqueados no servidor (`403 plan_upgrade_required`), inclusive no webhook
de mensagens; a aba IA dos grupos mostra o recurso e convida a assinar.
Criar anúncio manual e agendar continuam liberados no Grátis. A trava da
criação de anúncio com IA/criativo está preparada atrás da constante
`FREE_PLAN_AI_AD_CREATION_BLOCKED` (hoje `false`, aguardando decisão).
Master/admin nunca é travado. Marketplaces: Shopee, Amazon, Magalu, Mercado Livre, TikTok Shop, Shein, Natura, Avon. Suporte: WhatsApp +55 (27) 99516-2500. Empresa: **Multihub · CNPJ 24.865.916/0001-72**.

## Estrutura

- `server/index.js` — API completa (único arquivo, como no 3D System)
- `db/init.sql` — todas as tabelas + seed dos 5 prompts pré-programados
- `public/index.html` — home ligada ao backend (cadastro → `/api/auth/register`, planos ← `/api/plans`, gerador de pagamento → `/api/payment-links`)
- `public/login.html` — entrar/cadastrar por e-mail + senha, com botão do Google como opção
- `public/app.html` — área logada (tenant, plano, usuário, sair + seção de afiliados: lista com acumulado, criar afiliado/anúncio, registrar venda)
- `public/afiliado.html` — página pública do programa de afiliados (tudo pronto, só divulgar; sem promessa de ganho)
- `db/migrate-affiliates.sql` — migração idempotente da solução de afiliados (o servidor também a garante sozinho)
- `db/migrate-password-auth.sql` — migração idempotente da coluna `password_hash` (o servidor também a garante sozinho)
- `docker-compose.yml`, `Dockerfile`, `nginx.conf`, `deploy.sh`, `scripts/renew-ssl.sh`

## Rodar localmente

```bash
cp .env.example .env
# edite o .env com uma senha forte
docker-compose up -d --build
# abra http://localhost
```

Sem Docker:

```bash
npm install
DATABASE_URL=postgres://usuario:senha@localhost:5432/multidivulgadora npm start
```

Sem `DATABASE_URL`, o servidor sobe mesmo assim: `GET /api/health` e `GET /api/plans` funcionam sem banco; as demais rotas respondem 503.

## Cadastro e login (multi-tenant)

O cadastro principal é pelo formulário: `POST /api/auth/register` (nome, e-mail, WhatsApp com DDD e senha de pelo menos 8 caracteres) cria o tenant, o usuário `owner` e a sessão. `POST /api/auth/login` entra com e-mail + senha. A senha é guardada só como hash scrypt com salt por usuário (`scrypt$N$r$p$salt$hash`); conta criada só pelo Google não tem senha e é orientada a entrar pelo Google. A coluna `users.password_hash` entra em `db/init.sql` para bancos novos e, em banco já existente, é garantida de forma idempotente pelo servidor (`ensurePasswordColumn`, `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`) antes do register/login/callback do Google — `db/migrate-password-auth.sql` documenta a mesma migração. Funciona sem credenciais do Google.

### Login com Google (opcional)

1. No Google Cloud Console, crie um ID do cliente OAuth (Aplicativo da Web) e adicione a URI de redirecionamento autorizada exatamente:
   ```
   https://multidivulgadora.com.br/auth/google/callback
   ```
2. No `.env` da VPS:
   ```bash
   GOOGLE_CLIENT_ID=xxxx.apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=xxxx
   GOOGLE_REDIRECT_URI=https://multidivulgadora.com.br/auth/google/callback
   SESSION_SECRET=$(openssl rand -hex 32)
   ENCRYPTION_KEY=$(openssl rand -hex 32)
   ```
3. O primeiro login de um Google novo cria um tenant e o usuário vira `owner`; se já existir conta do formulário com o mesmo e-mail e sem `google_sub`, o Google é vinculado a essa conta/tenant em vez de criar outra. A sessão dura 30 dias (cookie `session`, HttpOnly, SameSite=Lax, Secure em HTTPS). Sem as credenciais Google, `/auth/google` responde 503. Sem o banco, as rotas protegidas respondem 503.

## Endpoints

Públicos: `GET /api/health`, `GET /api/plans[?period=monthly|annual]`, `POST /api/leads`, `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/vitrine/:slug`. Todo o resto de `/api/*` exige sessão; mutações exigem o header `X-CSRF-Token` (token em `GET /api/auth/me`).

- Auth: `POST /api/auth/register`, `POST /api/auth/login`, `GET /auth/google`, `GET /auth/google/callback`, `POST /api/auth/logout`, `GET /api/auth/me` (plano, `is_admin`, `needs_profile_completion`, `csrf_token`, `plan_limits`)
- Perfil/tenant: `GET/PUT /api/profile`, `GET/PUT /api/tenant`, `POST /api/tenant/plan` (só grava o plano; sem checkout)
- CRUD (tenant isolado, limites de plano no create): `GET/POST/PUT/PATCH/DELETE /api/products`, `/api/affiliate-ids`, `/api/whatsapp-connections`, `/api/whatsapp-groups`, `/api/resellers`
- Fila: `GET /api/queue[?status=]`, `POST /api/queue`, `POST /api/queue/:id/fura-fila`, `POST /api/queue/:id/cancel`
- Posts: `GET /api/posts`, `POST /api/posts/generate {kind: affiliate|shop|payment, product_id|product_name, amount_cents, link, marketplace, subid, tone, type, method, installments, oferta_original}`
- IA do cliente: `GET/PUT/DELETE /api/ai/connection` (nunca devolve a chave), `POST /api/ai/connection/test`, `GET /api/ai/prompts`, `PUT /api/ai/prompts/:key` (owner)
- Pagamento (placeholder): `GET/POST /api/payment-links`, `DELETE /api/payment-links/:id`
- Vitrine: `GET/PUT /api/vitrine` (configuração), `GET /api/vitrine/:slug` (pública)
- Afiliados (lojista, tenant isolado): `GET/PUT /api/affiliate-program` (programa ligado/desligado, taxa única de entrada opcional em centavos — só configuração, sem cobrança ainda), CRUD `/api/affiliates` (listagem já traz vendas, total vendido, comissão acumulada/pendente, pago e a receber; `group_number` omitido = próximo número livre), `GET /api/affiliates/:id/summary` (acumulado + mix de produtos do mais ao menos vendido), CRUD `/api/ads` (banco de anúncios; separado de `products`, que é produto próprio do lojista), `POST /api/affiliate-sales {affiliate_id|group_number, ad_id?, product_title?, sale_amount_cents?, marketplace?, external_order_id?, status?}` (comissão = base × % do afiliado, com snapshot do %; base é `commission_base_cents` do anúncio quando o valor não é informado), `GET /api/affiliate-sales[?affiliate_id=&status=&marketplace=]`, `PATCH /api/affiliate-sales/:id {status}` (cancelada sai do acumulado), `GET/POST /api/affiliate-payouts` (registro manual/Zoop de pagamento; a receber = comissão acumulada não cancelada − pago)
- Admin (só `usemultihub@gmail.com`, 403 para os demais): `GET /api/admin/subscribers`, `GET /api/leads`, `PUT /api/leads/:id`

## Prompts pré-programados (seed em `db/init.sql`)

1. `post_afiliado` — post de oferta de marketplace, com link + SubID, sem inventar preço/estoque.
2. `post_lojista` — post do produto próprio do lojista.
3. `mensagem_pagamento` — mensagem que acompanha o link (PIX à vista; cartão/boleto até 21x).
4. `chamada_persuasiva` — headline + CTA, sem falsa urgência.
5. `reescrita_espelhamento` — reescreve a oferta mantendo fatos/preços e trocando só o link.

Variáveis entre `{{chaves}}` (`{{produto}}`, `{{preco}}`, `{{link}}`, `{{subid}}`, `{{tom}}` etc.) são preenchidas pelo backend. O dono da conta pode editar o `system_prompt` em `PUT /api/ai/prompts/:key`.

## Segurança

- **CSRF:** token por sessão (HMAC do token com `SESSION_SECRET`), exigido em toda mutação de `/api/*` via `X-CSRF-Token`. Logout é isento.
- **Telefone obrigatório no servidor:** escritas são bloqueadas até o telefone ser salvo (`PUT /api/profile`), exceto o próprio perfil e `/api/auth/*`.
- **Limites de plano no servidor:** grupos, conexões e revendedores são contados no banco antes de criar; o front não decide nada sozinho. Admin não é limitado.
- **Chaves de IA cifradas:** AES-256-GCM com `ENCRYPTION_KEY` (32 bytes em hex). Sem ela, o backend recusa guardar chaves. A chave nunca é devolvida pela API nem aparece em log.
- **Queries parametrizadas** em tudo; corpo limitado a 1 MB; erros 500 genéricos (`Erro interno — tente novamente`), detalhe só no log.
- **Rate limiting** em memória por IP: 10 req/min em `/auth/*`, em `POST /api/auth/register`, em `POST /api/auth/login` e em `POST /api/leads` (também no nginx).
- **Cabeçalhos de segurança só no nginx** (para não duplicar).
- **Fila honesta:** sem `EVOLUTION_API_KEY` (e sem o provedor genérico antigo), nada é marcado como enviado; fora do horário de funcionamento o item espera a próxima volta do worker (60s); o intervalo entre envios do grupo é respeitado (o item é reagendado, não descartado).

## WhatsApp via Evolution API (17/12/2026)

Decisão do Rodrigo: **Evolution API self-hosted na VPS** (imagem
`evoapicloud/evolution-api:v2.3.7`), conexão por QR Code e envio para
grupos — a API oficial da Meta não posta em grupos. Cada conexão do
lojista vira uma instância Evolution (`md-t<tenant>-c<conexão>`,
`WHATSAPP-BAILEYS`); a chave global vive só no `.env` da VPS
(`EVOLUTION_API_KEY`) e nunca chega ao navegador — o QR Code é entregue
pelo nosso backend.

Endpoints (sessão + CSRF; mutações só o dono da conta):
`POST /api/whatsapp-connections/:id/connect` (cria a instância e devolve
o QR em base64), `GET .../status`, `POST .../disconnect` (logout +
delete da instância), `POST .../sync-groups` (importa os grupos do
número até o limite do plano e reporta quantos ficaram fora). Webhook
`POST /api/webhooks/evolution` (evento `CONNECTION_UPDATE`, segredo em
`EVOLUTION_WEBHOOK_SECRET`) atualiza o status sem polling; a tela também
faz polling como fallback. O worker da fila envia de verdade via
`sendText` para o `group_jid`; sem conexão conectada o item continua na
fila, erro respondido pela Evolution marca `failed` com motivo resumido
e Evolution inalcançável mantém `queued` para a próxima volta.

### Ligar na VPS

1. Gere três segredos fortes **na VPS** (nunca no repo/chat):
   `openssl rand -hex 32` para cada um.
2. No `.env`: `EVOLUTION_API_KEY=`, `EVOLUTION_DB_PASSWORD=`,
   `EVOLUTION_WEBHOOK_SECRET=` e `COMPOSE_PROFILES=whatsapp`.
3. Rode `./deploy.sh` — sobem `evolution-api`, `evolution-db` (Postgres
   próprio) e `evolution-redis`, só na rede interna do compose, **sem
   porta pública**. Sessões persistem nos volumes
   `evolution_instances`/`evolution_pgdata`/`evolution_redis`.
4. No painel, cadastre a conexão, toque **Conectar** e escaneie o QR
   Code com o WhatsApp do número (Aparelhos conectados). Depois
   **Sincronizar grupos** e agende um post de teste.

Sem `EVOLUTION_API_KEY`/`COMPOSE_PROFILES`, nada muda: conexões ficam
"aguardando provedor" e a fila guarda os posts sem enviar.

**Risco honesto:** é automação não-oficial (WhatsApp Web/Baileys).
Disparo em massa pode banir o número. Recomendação ao lojista (também na
tela): número dedicado para divulgação, intervalos entre envios
respeitados e nada de mensagem para quem não pediu.

## Deploy na VPS Linux (HostGator)

1. Aponte o DNS de `multidivulgadora.com.br` para o IP da VPS.
2. Na VPS, instale Docker e Docker Compose, clone o repo em `/opt/multidivulgadora` e crie o `.env`.
3. Rode `./deploy.sh`.
4. Emita o certificado SSL:
   ```bash
   docker-compose run --rm certbot certonly --webroot -w /var/www/certbot -d multidivulgadora.com.br --email suporte@multihub.com.br --agree-tos --non-interactive
   ```
5. Renovação automática: cron semanal (domingo, 3h):
   ```bash
   0 3 * * 0 cd /opt/multidivulgadora && ./scripts/renew-ssl.sh >> /var/log/multidivulgadora-renew.log 2>&1
   ```

## Teste na VPS (2 minutos)

1. `curl http://localhost/api/health` → `{"status":"ok","app":"multidivulgadora","db":"ok",...}`.
2. `curl http://localhost/api/plans` → 5 planos com preços e limites.
3. Preencha o cadastro da home (com senha) → conta criada e redirecionada para `/app.html` já logada.
4. Saia e entre de novo em `/login.html` com e-mail + senha → `GET /api/auth/me` traz plano `free` (o WhatsApp do cadastro já preenche o telefone). Login com Google é opcional, quando as credenciais estiverem configuradas.
5. `POST /api/payment-links` sem `manual_url` → status `awaiting_manual_link`, `url: null` (nada falso gerado).

## Licença

MIT

## Internacional: idiomas, marca e pagamentos (13/12/2026)

### Idiomas e marca por região

- Idiomas: **pt** (padrão), **en** (EUA) e **es** (América Latina), em `public/i18n.js`
  (dicionário único; home, login, afiliado e área logada — navegação, títulos e
  indicadores — traduzidos; privacidade/termos seguem em português com aviso
  traduzido de que a versão em português prevalece).
- Detecção automática pelo idioma do computador do cliente
  (`navigator.language`, com `Accept-Language` como dica via cookie
  `md_lang_hint`); **seletor manual PT/EN/ES** visível na home, login e área
  logada. A escolha manual vence o automático e o padrão do host, e fica salva
  em `localStorage` + cookie `md_lang`.
- Regra única de marca (em `public/i18n.js` e espelhada em `regionOf()` no
  servidor): **multipromoter.com / www.multipromoter.com = "Multi Promoter" +
  en + USD + Stripe**; **multidivulgadora.com.br = "Multi Divulgadora" + pt +
  BRL**. Idioma en fora do domínio dos EUA também mostra "Multi Promoter".
  O domínio dos EUA ainda pode não resolver — a regra fica pronta para quando
  o DNS apontar (apontar o A record para a VPS e emitir o certificado, como
  foi feito para o .com.br).
- Moeda: pt = BRL (preços atuais); en/es = USD com preços próprios
  **provisórios, aguardando aprovação**: Iniciante US$ 12, Pro US$ 19,
  Creators US$ 29, Empresarial US$ 59 por mês (anual −20%). Sem conversão
  automática de câmbio. Mapa único: `PLAN_PRICES_USD` no servidor e em
  `public/i18n.js` — mudar nos dois lugares.

### Pagamentos: Stripe + OpenPix/Woovi (sem SDK, HTTPS nativo)

- `POST /api/checkout/stripe` cria sessão de Checkout de assinatura (moeda da
  região) e devolve a URL; `POST /api/checkout/openpix` cria cobrança Pix
  **avulsa** e devolve QR/copia-e-cola; `POST /api/checkout/openpix-recurring`
  cria assinatura **Pix recorrente (Pix Automático)** na Woovi
  (`POST /api/v1/subscriptions`, `type: PIX_RECURRING`, jornada 3
  `PAYMENT_ON_APPROVAL`: paga a primeira parcela e autoriza a recorrência no
  mesmo QR/link; `retryPolicy: THREE_RETRIES_7_DAYS`; mensal = `MONTHLY`,
  anual = `ANNUALLY` com o total anual). Todos exigem sessão + CSRF e dono.
- **Pix em todas as regiões**: inclusive en/USD (Multi Promoter), as opções
  Pix avulso e Pix recorrente aparecem ao lado do Stripe. Como Pix só liquida
  em BRL, as cobranças OpenPix usam o **preço BRL** do mesmo plano/período e
  a interface em inglês avisa ("Pix (charged in BRL)"). O plano ativado é o
  mesmo. *(Regra a confirmar com o Rodrigo.)*
- Pix recorrente exige CPF/CNPJ e endereço do pagador (obrigatório na
  Woovi): a tela coleta só nessa opção, valida CPF/CNPJ (dígitos) e CEP no
  servidor e envia só para a Woovi — **não gravamos CPF/CNPJ nem endereço**
  no nosso banco. Tabela `subscriptions` (init.sql +
  `db/migrate-subscriptions.sql` + garantia em runtime) guarda só o mínimo
  operacional (correlationID, globalID, plano, valor, status, vencimento).
- Webhooks do Pix Automático no mesmo `POST /api/webhooks/openpix`:
  `PIX_AUTOMATIC_APPROVED` ativa assinatura e plano;
  `PIX_AUTOMATIC_REJECTED` marca recusada sem ativar;
  `PIX_AUTOMATIC_COBR_COMPLETED` registra o pagamento do ciclo (idempotente)
  e renova — se chegar antes da aprovação, registra sem ativar (a ativação
  vem do APPROVED, recomendação da Woovi); `PIX_AUTOMATIC_COBR_REJECTED`
  marca `past_due`; `PIX_AUTOMATIC_CANCELLED` marca cancelada (cancelamento
  feito no banco do pagador). Aliases `OPENPIX:SUBSCRIPTION_*` também são
  aceitos no código (não cadastrar os dois nomes no painel).
- Cancelamento: `POST /api/subscriptions/openpix/cancel` (dono + CSRF) chama
  `PUT /api/v1/subscriptions/{globalID}/cancel` na Woovi e só marca
  cancelada localmente se a Woovi confirmar. `GET /api/subscriptions/openpix`
  devolve o status para o cartão Assinatura.
- Jornada 1 (`PUSH_NOTIFICATION`, autorização direta no app do banco) NÃO é
  usada: exige habilitação da conta pelo suporte da Woovi.
- **Sem chave no `.env`, respondem 503 honesto** ("pagamento não configurado —
  nenhuma cobrança foi feita"). Nunca fingem cobrança.
- **Só o webhook confirmado ativa o plano** — nunca o retorno do navegador
  (que mostra só "confirmação pendente"):
  - `POST /api/webhooks/stripe` — assinatura HMAC verificada com
    `STRIPE_WEBHOOK_SECRET` e tolerância de 5 min.
  - `POST /api/webhooks/openpix` — RSA-SHA256 (`x-webhook-signature`)
    verificada com as chaves públicas que o servidor busca sozinho no
    endpoint aberto da Woovi (`GET /api/v1/webhook/public-keys`, cache de
    1h; **não precisa copiar chave pública para o `.env`** —
    `OPENPIX_WEBHOOK_PUBLIC_KEY` é só uma chave extra opcional, e o
    HMAC-SHA1 legado com `OPENPIX_WEBHOOK_SECRET` só entra se não houver
    header RSA). Atenção: as chaves vêm da base configurada em
    `OPENPIX_API_BASE` — base de produção com webhook de sandbox (ou o
    contrário) faz a verificação responder 400. O handler loga uma linha
    enxuta por webhook (evento + correlationID) para depuração.
  - Eventos tratados em `POST /api/webhooks/openpix` (cadastrar **todos**,
    um webhook por evento, mesma URL, vinculados ao aplicativo):
    `OPENPIX:CHARGE_COMPLETED` (Pix avulso de plano, produto com split,
    taxa de entrada, pacote de créditos — desambiguado pelo
    correlationID), `OPENPIX:CHARGE_EXPIRED` (marca `expired` em plano,
    produto, taxa de entrada e créditos), `PIX_AUTOMATIC_APPROVED`,
    `PIX_AUTOMATIC_REJECTED`, `PIX_AUTOMATIC_COBR_COMPLETED`,
    `PIX_AUTOMATIC_COBR_REJECTED`, `PIX_AUTOMATIC_CANCELLED`
    (cancelamento no banco do pagador) e `OPENPIX:MOVEMENT_CONFIRMED` /
    `OPENPIX:MOVEMENT_FAILED` (saque de subconta). Aliases
    `OPENPIX:SUBSCRIPTION_*` são aceitos no código, mas **não** cadastrar
    os dois nomes — só os oficiais acima.
- Tabela `payments` (init.sql + `db/migrate-payments.sql` + garantia em
  runtime), idempotente por `(provider, external_id)`.
- Troca de plano (`POST /api/tenant/plan`): **com checkout configurado, plano
  pago não é mais concedido de graça** (responde 402 `checkout_required`);
  sem chaves, mantém o comportamento anterior declarado
  (`checkout_connected:false`) para não quebrar a operação.
- Front: botões de assinar na home e cartão "Assinatura" na área logada;
  três opções em todas as regiões: Pix avulso, Pix recorrente e cartão
  Stripe (Pix sempre cobrado em BRL, com aviso na interface fora do pt).

### O que o Rodrigo precisa criar para ativar (checklist)

1. **Stripe** (https://dashboard.stripe.com): criar a conta (empresa), pegar a
   chave secreta (`sk_live_...`, ou `sk_test_...` para o primeiro teste) e
   cadastrar o webhook `https://multidivulgadora.com.br/api/webhooks/stripe`
   com os eventos `checkout.session.completed` e
   `checkout.session.async_payment_succeeded`; copiar o segredo do webhook
   (`whsec_...`).
2. **OpenPix/Woovi**: no sandbox (https://app.woovi-sandbox.com) ou em
   produção (https://app.woovi.com), criar o aplicativo de API em
   API/Plugins com os escopos que o código usa — cobrança (criar),
   Pix Automático/assinatura (criar e cancelar) e **subconta (criar,
   consultar saldo, debitar taxa e sacar)**; sem escopo de subconta/saque,
   split e saque falham. Pegar o AppID e cadastrar **um webhook por
   evento**, todos ativos, vinculados ao aplicativo e apontando para
   `https://multidivulgadora.com.br/api/webhooks/openpix`:
   `OPENPIX:CHARGE_COMPLETED`, `OPENPIX:CHARGE_EXPIRED`,
   `PIX_AUTOMATIC_APPROVED`, `PIX_AUTOMATIC_REJECTED`,
   `PIX_AUTOMATIC_COBR_COMPLETED`, `PIX_AUTOMATIC_COBR_REJECTED`,
   `PIX_AUTOMATIC_CANCELLED` (se o painel oferecer),
   `OPENPIX:MOVEMENT_CONFIRMED` e `OPENPIX:MOVEMENT_FAILED` (se oferecer).
   A Woovi só cria o webhook depois de um teste assinado responder 200 —
   crie o primeiro e confira o 200 antes dos demais. **Não precisa copiar
   chave pública**: o servidor busca as chaves de verificação sozinho.
   Split/subconta também precisa estar habilitado na conta (em produção,
   Contas > Subcontas após a aprovação do cadastro).
3. No `.env` da VPS (nunca no Git, nunca no chat): `STRIPE_SECRET_KEY`,
   `STRIPE_WEBHOOK_SECRET` e `OPENPIX_APP_ID`. No **sandbox**, adicionar
   também `OPENPIX_API_BASE=https://api.woovi-sandbox.com`; em **produção**,
   remover essa linha (padrão é `https://api.woovi.com`) e trocar o AppID
   pelo de produção — AppID e base sempre do mesmo ambiente. Reiniciar o
   app (deploy).
4. Aprovar (ou ajustar) os preços USD provisórios acima.
5. Primeiro teste: no **sandbox da Woovi** (conta de teste dedicada, não a
   master), assinar um plano via Pix avulso, simular o pagamento da
   cobrança no painel sandbox e conferir o plano liberado só pelo webhook
   (linha `paid` em `payments`); repetir para pacote de créditos, subconta
   + link de produto com split, taxa de entrada, saque e expiração de
   cobrança; no Pix recorrente, criar a assinatura, autorizar se o sandbox
   permitir e testar o cancelamento. Com chaves de teste do Stripe,
   assinar um plano logado e conferir a linha `paid` e o plano do tenant.
   Só depois repetir o Pix avulso em produção com valor baixo.
6. Quando o domínio dos EUA for apontado: DNS de multipromoter.com (+ www)
   para a VPS, certificado HTTPS e, se quiser, `PUBLIC_BASE_URL` por domínio.

## IA de gerenciamento de grupos (posts, respostas e moderação)

Seção **IA dos grupos** no painel (planos pagos; no Grátis o servidor
bloqueia ligar/controlar e a aba mostra o convite para assinar). Tudo
**desligado por padrão** e ligado grupo a grupo pelo lojista (`ai_posts_enabled`, `ai_replies_enabled`,
`ai_moderation_enabled` em `whatsapp_groups`; migração
`db/migrate-ai-groups.sql`, também garantida em runtime).

- **BYOK — Claude é o padrão**: o seletor da conexão de IA
  (`/api/ai/connection`, chave AES-256-GCM, nunca devolvida) vem em
  **Claude (Anthropic)**, modelo `claude-sonnet-5-5`, base
  `https://api.anthropic.com/v1`. O backend chama a Messages API
  (`POST /v1/messages`, headers `x-api-key` e `anthropic-version`,
  `system` separado e `max_tokens`), inclusive visão com imagem em
  base64 para foto → anúncio. **Gemini** e **OpenAI/compatível**
  continuam como opções pelo formato `chat/completions`, para quem já
  usa. Sem IA conectada, posts usam o modelo
  local declarado (`fallback:true`) e **nenhuma resposta automática é
  enviada** — nada de resposta falsa. Respostas e posts consomem o
  provedor do cliente (custo por uso dele).
- **Posts**: escolher anúncio/produto + grupos com posts ligados gera uma
  prévia editável por grupo (tom do nicho + instruções do lojista, link
  quando houver). Só agenda na fila (`queue_items`) após confirmação.
- **Respostas**: o webhook da Evolution recebe `MESSAGES_UPSERT` (junto de
  `CONNECTION_UPDATE`). Só mensagem de grupo, não `fromMe`, grupo com
  respostas ligadas, e só quando é pergunta ou menção ao número; a IA
  classifica e responde com base no catálogo/anúncios (JSON
  `should_reply`/`reply`, sem inventar preço/estoque). Limites: intervalo
  mínimo entre respostas por grupo (padrão 5 min), teto diário por conexão
  (padrão 100), delay humano aleatório de 8–25s antes de enviar
  (`AI_REPLY_DELAY_MS` sobrescreve, útil em teste). Mídia sem texto é
  ignorada; o próprio número nunca é respondido.
- **Moderação**: link externo, palavra proibida configurada ou spam
  repetido (3x a mesma mensagem em 10 min) gera evento conforme a ação do
  grupo — `flag` (padrão seguro: só registra e mostra no painel), `delete`
  (apaga para todos via Evolution) ou `remove` (remove o participante, só
  se explicitamente escolhido, com confirmação forte na tela). Admin do
  grupo e o próprio número nunca são moderados quando a informação está
  disponível.
- **Auditoria/privacidade**: ao ligar respostas/moderação, as mensagens
  dos grupos passam a ser lidas e registradas em `group_messages` e
  `moderation_events`, visíveis no painel com contadores do dia. Grupo
  desligado nem é registrado. Avise os participantes conforme a sua
  política de privacidade.
- **Risco de ban**: automação de WhatsApp pode banir o número. Use número
  dedicado, ligue grupo por grupo, mantenha intervalos/tetos e revise os
  posts. Respostas automáticas aumentam o risco em relação a só postar.
- Incertezas da Evolution v2.3.x (parse defensivo): formato exato do
  payload `MESSAGES_UPSERT`, endpoint de apagar para todos
  (`DELETE /chat/deleteMessageForEveryone/{instance}`) e de remover
  participante (`POST /group/updateParticipant/{instance}`, com fallback
  `PUT`) podem variar entre builds — confirmar no primeiro uso real.

## Anúncio a partir de foto + recebimentos com split (17/12/2026)

Na seção **Banco de anúncios → Criar anúncio de foto** o lojista envia a foto
do produto (JPEG/PNG/WebP, até 8 MB, tipo validado pelos magic bytes) e a IA
de visão **do cliente** (BYOK, `vision_model` na conexão de IA; vazio usa o
modelo principal) devolve título, descrição, categoria, texto de post, prompt
de movimento e preço **somente se visível na foto** (senão `null`, nunca
inventado). Tudo é editável antes de salvar em `ad_catalog` (e, se marcado,
também em `products`). Sem IA conectada: erro honesto, nenhum anúncio falso.
O custo de cada análise/vídeo cai na chave do cliente, e a tela avisa isso.

- **Criativo com máscara**: imagem raster 1080×1080 e/ou 1080×1920 com foto,
  título, preço (se houver), marca da loja e chamada; três máscaras
  (clássica/promoção/minimalista), prévia e download. Rasterização com
  `sharp` (nova dependência em `package.json`; o `Dockerfile` já roda
  `npm install`, sem passo novo — confirmar o build Alpine/musl no primeiro
  deploy, pois é binário nativo com prebuild).
- **Vídeo**: o cliente escolhe imagem, vídeo ou os dois. **Claude não
  gera vídeo** — a tela avisa e a chave do Claude não é usada como chave
  de vídeo. Vídeo é BYOK
  assíncrono (status gerando/pronto/erro, player, download): provedor
  configurável na conexão de IA — `gemini-omni`, `gemini-veo` (API Gemini,
  `predictLongRunning`) ou `openai-compatible` (`POST {base}/videos` +
  polling + `/content`); modelo/base/chave próprios (chave de vídeo cifrada;
  vazia, usa a chave de IA principal). Prompt de movimento editável, duração
  4–15s, story 9:16 ou quadrado 1:1 (se o provedor não aceitar 1:1, o erro
  dele aparece na tela — não fingimos quadrado). Sem provedor conectado, a
  opção continua visível, o erro é honesto e a imagem não trava. Gerações
  `generating` retomam após restart do app. **Incerteza**: nomes de modelo e
  formato exato da API Gemini Omni/Veo mudam (modelos preview já foram
  retirados); o primeiro teste real precisa confirmar modelo disponível na
  conta paga do cliente, endpoint e formato de entrada/download. No desenho
  de créditos futuro já aprovado, Video Lite 8s = 50 créditos e Video
  Fast = 100; aqui é BYOK puro, sem crédito da plataforma.
- **Armazenamento de mídia**: foto, criativos e vídeo ficam em `BYTEA` no
  Postgres (`ad_media`), porque o deploy atual não tem volume para o app:
  entra no backup do banco, sobrevive a redeploy e o envio ao WhatsApp usa
  base64 direto, sem URL pública. Servida só por rota autenticada e isolada
  por tenant (`GET /api/ad-media/:publicId`, UUID não enumerável, com Range
  para o player). Vídeo guardado até 32 MB.
- **Envio nos grupos**: a fila aceita `media_id` (validado por tenant e
  status `ready`); o worker envia imagem/vídeo via Evolution `sendMedia`
  (base64, legenda = texto + link; texto acima de 1024 caracteres vai em
  mensagem separada logo depois). Post sem mídia continua `sendText`. O
  preview de post com IA a partir de anúncio usa o criativo/vídeo pronto e
  prioriza o link de pagamento sobre o link do produto.

### Link de pagamento do produto: split Woovi (conta da Multi)

Decisão do Rodrigo (17/12/2026): **o cliente não usa conta Woovi própria e
não há campo de AppID do lojista.** Toda cobrança de produto sai pela conta
Woovi da Multi (`OPENPIX_APP_ID` do `.env`) com **split** para a subconta do
lojista:

1. Em **Recebimentos**, o lojista cadastra a chave Pix dele; o backend cria/
   vincula a subconta (`POST /api/v1/subaccount {name, pixKey}` — na Woovi a
   subconta é identificada pela chave Pix, que é também o destino do saque).
2. Ao salvar o anúncio da foto (ou pelo botão **Link Pix**), com preço > 0, o
   backend cria a cobrança (`POST /api/v1/charge`) com
   `splits: [{pixKey, value: parte do lojista, splitType: SPLIT_SUB_ACCOUNT}]`;
   o restante fica na conta principal como **taxa da plataforma**:
   Free 10%, Iniciante 7%, Pro 5%, Creators 3%, Empresarial 2%
   (sobrescrevível por tenant pelo admin em
   `PUT /api/admin/tenants/:id/fees`). Grava `payment_link_url` +
   `payment_correlation_id` no anúncio/produto e a cobrança em
   `product_payment_charges`; o post divulgado inclui esse link.
3. O webhook `OPENPIX:CHARGE_COMPLETED` reconhece o `correlationID` do
   produto, registra a venda em `product_sales` (idempotente) e, se a
   cobrança tiver `group_number`, credita a comissão do afiliado em
   `affiliate_sales` (base = `commission_base_cents` do anúncio, senão o
   valor bruto). A cobrança do produto expira em **7 dias**
   (`expiresIn: 604800` — tempo de o cliente ver a postagem no grupo e
   pagar; depois disso gerar um novo link) e a da taxa de entrada em 1h;
   cobrança expirada marca `expired` pelo webhook `CHARGE_EXPIRED`.
4. **Saldo e saque**: a tela mostra saldo da subconta (consultado na Woovi;
   se indisponível, estimativa local rotulada), taxa aplicada e vendas. O
   saque pede confirmação mostrando valor, **taxa de saque** (padrão
   R$ 2,90 — markup sobre o custo Woovi de R$ 1,00 por saque de subconta;
   `WITHDRAWAL_FEE_CENTS` no env ou por tenant) e líquido. A taxa é debitada
   da subconta para a conta principal
   (`POST /api/v1/subaccount/{pixKey}/debit`) e o líquido é sacado
   (`POST /api/v1/subaccount/{pixKey}/withdraw {value}`) para a chave Pix do
   lojista. Se o saque falhar depois do débito, fica `fee_debited` e o retry
   retoma só o saque, sem debitar a taxa de novo. Confirmação final chega
   pelos webhooks `OPENPIX:MOVEMENT_CONFIRMED/FAILED` (registrar esses
   eventos no painel Woovi junto dos demais).
5. **Habilitação comercial**: split/subconta precisa estar habilitado na
   conta da Multi pelo suporte da Woovi, e o AppID precisa dos escopos de
   cobrança e subconta (criar, saldo, débito e saque). Sem isso, a tela
   mostra o erro da Woovi com essa orientação — nenhuma cobrança é gerada
   silenciosamente na conta errada. Erro honesto também sem preço, sem chave
   Pix cadastrada ou sem `OPENPIX_APP_ID`. A estrutura contábil/fiscal de
   marketplace (receber pela Multi e repassar) deve ser validada com o
   contador, como a própria Woovi orienta.

Schema idempotente nos três lugares (`db/init.sql`,
`db/migrate-photo-ads.sql`, runtime `ensurePhotoAdSchema()`). Endpoints:
`POST /api/ads/from-photo/analyze`, `POST /api/ads/from-photo`,
`GET /api/ads/:id/media`, `POST /api/ads/:id/creative`,
`POST /api/ads/:id/video`, `POST /api/ads/:id/payment-link`,
`POST /api/products/:id/payment-link`, `GET /api/ad-media/:publicId`,
`GET/PUT /api/receiving`, `POST /api/receiving/withdraw`,
`POST /api/receiving/withdrawals/:id/retry`. Textos do painel em pt/en/es.

## Pacote Produto — afiliado, taxa de entrada, créditos de IA e senha

Entregue em 17/12/2026. Schema idempotente nos três lugares
(`db/init.sql`, `db/migrate-product.sql`, runtime `ensureProductSchema()`).
Textos pt/en/es.

### Login do afiliado

O lojista clica em **Convidar** na linha do afiliado
(`POST /api/affiliates/:id/invite`) e recebe um link de uso único, válido
por 7 dias (`/afiliado.html?invite=...`), para compartilhar no WhatsApp ou
e-mail — se o SMTP estiver configurado e o afiliado tiver e-mail, o convite
também é enviado por e-mail. No link ele define a própria senha
(`POST /api/affiliate-auth/accept-invite`) e entra na área dele, com
**sessão separada** da do lojista (cookie `affiliate_session` + CSRF
próprio). Depois, login por e-mail + senha em
`POST /api/affiliate-auth/login` (se o mesmo e-mail for afiliado em mais de
uma loja, a tela pede para escolher a loja). A área
(`GET /api/affiliate-auth/me`, página `/afiliado.html`) mostra só os dados
dele: a receber, pendente, já pago, acumulado, comissão individual, grupo,
mix de produtos do mais ao menos vendido, vendas e pagamentos — nunca
dados de outros afiliados/tenants nem configurações do lojista. Só o hash
SHA-256 de tokens e sessões fica no banco; a senha do afiliado usa o mesmo
scrypt com salt do lojista.

### Taxa de entrada do afiliado

Configuração em `GET/PUT /api/affiliate-program`
(`affiliate_entry_fee_enabled`/`affiliate_entry_fee_cents`) e na tela de
Afiliados do painel. Com a taxa ligada, afiliado novo nasce
`pending_payment` com o valor congelado; sem taxa, entra direto. O botão
**Pagar taxa de entrada com Pix** na área do afiliado
(`POST /api/affiliate-auth/entry-fee/checkout`) cria a cobrança na conta
Woovi da Multi com **split para a subconta do lojista** (mesma taxa de
plataforma dos produtos) e o webhook `OPENPIX:CHARGE_COMPLETED` confirma,
marca `entry_fee_paid_at` e ativa o afiliado. Sem `OPENPIX_APP_ID`, sem
chave Pix do lojista ou sem habilitação de split, erro honesto — nada é
cobrado silenciosamente.

### Recebimentos do afiliado (22/12/2026)

O afiliado sobe para os recebimentos igual ao lojista, sem nome de provedor
na interface (para ele é **Recebimentos/saldo/saque**):

- Na área dele (`/afiliado.html`), cadastra a **própria chave Pix**
  (`GET/PUT /api/affiliate-auth/receiving`, sessão do afiliado + CSRF,
  isolado por afiliado/loja). Com o provedor configurado, o backend
  cria/vincula a subconta dele na conta da plataforma
  (`affiliate_payment_accounts`); sem provedor, a chave fica guardada como
  pendente e o erro é honesto — nada finge ativação.
- Na venda de produto atribuída pelo `group_number`, com o saldo do
  afiliado ativo a divisão passa a ser em três: **lojista + comissão
  individual do afiliado + taxa da plataforma do plano** (base de comissão
  do anúncio quando houver; % e base congelados na cobrança). Sem chave
  ativa — ou se a ativação falhar na hora — a comissão segue o **registro
  manual** atual e a venda não trava. Mesma chave para loja e afiliado:
  uma parte só, somada.
- O webhook registra a venda com `affiliate_amount_cents`; comissão que
  caiu no saldo entra em `affiliate_sales` como `paid` +
  `commission_paid_via='balance'` (idempotente pelo correlationID). Sem
  divisão, `confirmed` manual como antes. "A receber" do lojista passa a
  ser só o que ele ainda deve por fora do saldo.
- Área do afiliado: **saldo** (consultado no provedor; estimativa local
  rotulada como fallback), vendas com a marca "no seu saldo", **saque**
  para a chave dele (`POST /api/affiliate-auth/receiving/withdraw` com
  confirmação valor/taxa/líquido, mesma taxa de saque configurável do
  lojista — override do afiliado, senão a da loja, senão o padrão) e
  histórico com nova tentativa. Falha depois do débito da taxa fica
  `fee_debited` e o retry (`.../withdrawals/:id/retry`) não debita de
  novo. `OPENPIX:MOVEMENT_CONFIRMED/FAILED` também reconhece o saque do
  afiliado (`md-aff-withdraw-<id>`).
- Taxa de entrada e comissão manual continuam iguais. Venda manual pode
  ser marcada como paga pelo saldo (`PATCH /api/affiliate-sales/:id`
  `{status:'paid', paid_via:'balance'}`, exige saldo ativo): é **registro
  de conciliação, sem transferência inventada** — o saldo no provedor não
  muda com a marcação.
- Schema idempotente nos 3 lugares: `db/init.sql`,
  `db/migrate-affiliate-payments.sql` e `ensureAffiliatePaymentSchema()`.

**O que só liga em produção:** conta do provedor em produção com
split/subconta habilitados e escopos de subconta (criar, saldo, débito,
saque) e cobrança; webhooks de produção registrados (cobrança concluída/
expirada e movimento confirmado/falho); `OPENPIX_APP_ID` de produção só
no `.env` da VPS. **KYC do afiliado** (identidade, documento, chave Pix do
mesmo titular) é a etapa seguinte, já desenhada na prévia — hoje a chave é
validada só pelo formato. Decisões de dinheiro pendentes: taxa de saque do
afiliado (hoje herda a da loja/padrão), quem arca com a comissão quando
ela + taxa do plano passam do preço (hoje a geração do link é recusada) e
se a marcação manual "paga pelo saldo" deve um dia mover dinheiro de
verdade (débito da loja → saldo do afiliado) ou seguir só conciliação.
Mesma pessoa afiliada em várias lojas com a mesma chave Pix compartilha a
mesma subconta no provedor — os registros ficam isolados por loja, o
saldo consultado é o da chave.

### Créditos de IA por plano

Desenho aprovado em 13/12/2026: **imagem 5 créditos, vídeo lite 50, vídeo
fast 100**. Incluídos: Free 25 (uma única vez), Iniciante 200/mês, Pro
500/mês, Creators 1.000/mês, Empresarial 2.500/mês — incluídos não
acumulam e renovam na virada do mês (fuso America/Sao_Paulo); upgrade no
meio do mês completa até o teto do novo plano. Pacotes avulsos: 500 por
R$ 49,90 (US$ 9,90), 1.500 por R$ 119,90 (US$ 24,90) e 5.000 por
R$ 349,90 (US$ 69,90), validade de 90 dias. Saldo em lotes
(`ai_credit_lots`) com extrato (`ai_credit_ledger`) em
`GET /api/ai/credits`; compra em `POST /api/ai/credits/purchase` via Pix
OpenPix ou cartão Stripe, creditada só pelo webhook confirmado
(idempotente). A geração reserva os créditos antes e **debita só no
sucesso** — falha libera a reserva sem debitar. Vale para a análise de
foto (imagem, 5) e para o vídeo da plataforma (lite/fast conforme
`quality`); o criativo com máscara é local e não consome crédito. **BYOK
não debita**: com a IA do cliente conectada, a geração usa a chave dele;
sem BYOK (ou com `funding:'credits'`), usa a IA da plataforma. Para
texto/visão, o padrão é **Claude**: `PLATFORM_AI_PROVIDER=anthropic`,
`PLATFORM_AI_API_KEY`, `PLATFORM_AI_MODEL` (padrão
`claude-sonnet-5-5`), `PLATFORM_AI_VISION_MODEL` e
`PLATFORM_AI_BASE_URL` (também aceita `ANTHROPIC_API_KEY`/
`ANTHROPIC_MODEL`/`ANTHROPIC_VISION_MODEL`/`ANTHROPIC_BASE_URL`).
Compatibilidade: quem já configurou `GEMINI_API_KEY`/`GEMINI_*` continua
funcionando como plataforma Gemini, sem trocar nada. Vídeo por créditos
segue exigindo `GEMINI_API_KEY` (Gemini/Veo), porque Claude não gera
vídeo. Variáveis no `.env.example`, repassadas no `docker-compose.yml` —
sem chave, os créditos aparecem no painel mas a geração por créditos
responde erro honesto e o BYOK segue funcionando.

### Recuperação de senha e login Google

`POST /api/auth/forgot-password` cria token de uso único (1 hora, só o
hash no banco) e envia o link por SMTP nativo (`SMTP_HOST/PORT/USER/PASS/
FROM`, STARTTLS na 587 ou TLS na 465). Sem SMTP configurado, responde 503
honesto e nenhum token é criado nem exposto; com SMTP, a resposta é sempre
a mesma, exista o e-mail ou não. `POST /api/auth/reset-password` troca a
senha e derruba as sessões antigas. O login Google já existia
(`GOOGLE_CLIENT_ID/SECRET` por env, mesmo e-mail vincula à conta do
formulário sem duplicar tenant); agora `GET /api/auth/config` informa se
ele está configurado e o botão na página de login só aparece quando está —
sem credenciais, o login por formulário funciona normalmente.

### O que depende de credencial real

- **SMTP** (`SMTP_*` no `.env` da VPS): recuperação de senha e convite por
  e-mail. Sem ele, convite funciona pelo link compartilhado manualmente.
- **Google** (`GOOGLE_CLIENT_ID/SECRET` + redirect autorizado no Google
  Cloud): botão de login com Google.
- **IA da plataforma** (`PLATFORM_AI_API_KEY` do Claude, ou
  `ANTHROPIC_API_KEY`; confirmar o modelo na conta): texto/visão por
  créditos. `GEMINI_API_KEY` continua aceita para texto/visão e é a
  chave do vídeo por créditos (Veo). Sem chave da plataforma, só BYOK.
- **Woovi produção com split habilitado**: taxa de entrada e compra de
  pacotes via Pix; Stripe para pacotes no cartão.

## Gerenciamento do WhatsApp (18/12/2026)

A aba WhatsApp gerencia o número conectado pela plataforma: conversas recentes
com busca, histórico e resposta em texto ou mídia; grupos com participantes
(adicionar, remover, promover/rebaixar admin), nome, descrição, quem pode
enviar, criar grupo e sair do grupo; perfil do número (nome, recado e foto).
Tudo isolado por conta e por conexão, com confirmação nas ações destrutivas.

Endpoints Evolution v2.3.x usados: `chat/findChats`, `chat/findMessages`,
`chat/markMessageAsRead`, `chat/findContacts`, `message/sendText`,
`message/sendMedia`, `group/participants`, `group/updateParticipant`,
`group/create`, `group/updateGroupSubject`, `group/updateGroupDescription`,
`group/updateGroupPicture`, `group/updateSetting`, `group/leaveGroup`,
`chat/fetchProfile`, `chat/updateProfileName`, `chat/updateProfileStatus`,
`chat/updateProfilePicture`. Incertezas declaradas: o formato de
`findChats`/`findMessages`/`participants`/`fetchProfile` varia entre builds
2.x (parse defensivo + histórico local `whatsapp_messages` alimentado pelo
webhook `MESSAGES_UPSERT` e pelos envios da plataforma como fallback);
`updateParticipant` aceita POST ou PUT conforme a build; foto de grupo/perfil
em base64 pode ser recusada por builds que só aceitam URL — o erro aparece na
tela, nada finge sucesso. Histórico anterior à conexão depende do que a
Evolution tiver armazenado; sem registro nela, a conversa começa vazia.

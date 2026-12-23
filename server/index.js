// Multi Divulgadora — API Node 20 + Postgres
// Sem dependências pesadas além de `pg`. Sem frameworks.
// Roda com: node server/index.js  (DATABASE_URL no .env)
// Planos, marketplaces e limites: fonte da verdade é a home (public/index.html).
// Link de pagamento: PLACEHOLDER MANUAL — o subagent Zoop está estacionado.
// Ver "Zoop subagent integration point" em POST /api/payment-links e no README.
'use strict';
const http = require('http');
const https = require('https');
const net = require('net');
const tls = require('tls');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { URL } = require('url');

let Pool = null;
try { ({ Pool } = require('pg')); } catch (e) { Pool = null; }

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const DATABASE_URL = process.env.DATABASE_URL || '';
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET || '';
const GOOGLE_REDIRECT_URI = process.env.GOOGLE_REDIRECT_URI || 'https://multidivulgadora.com.br/auth/google/callback';
let SESSION_SECRET = process.env.SESSION_SECRET || '';
if (!SESSION_SECRET) {
  SESSION_SECRET = crypto.randomBytes(32).toString('hex');
  console.warn('[auth] SESSION_SECRET não configurado — gerado um aleatório em memória; sessões não sobrevivem a restart. Gere um fixo com: openssl rand -hex 32');
}
const SESSION_DAYS = 30;
// Contas master/admin da plataforma (sem limite de plano, área do administrador).
const ADMIN_EMAILS = new Set(['usemultihub@gmail.com', 'multitecnologia@gmail.com']);
function isAdminEmail(email) { return ADMIN_EMAILS.has(String(email || '').toLowerCase()); }

// Provedor de envio de WhatsApp: Evolution API self-hosted (decisão do
// Rodrigo em 17/12/2026 — QR Code, envio para grupos). Opcional: sem
// EVOLUTION_API_KEY a fila fica em "queued" e NADA é marcado como enviado.
// WHATSAPP_PROVIDER_URL/TOKEN é o provedor genérico antigo, mantido como
// fallback só quando a Evolution não está configurada.
const WHATSAPP_PROVIDER_URL = (process.env.WHATSAPP_PROVIDER_URL || '').replace(/\/$/, '');

// Pagamentos de assinatura: Stripe (cartão, EUA/internacional) e
// OpenPix/Woovi (Pix, Brasil). Sem SDK: HTTPS nativo. Chaves SÓ por env;
// sem chave o checkout responde 503 honesto e nada é cobrado/ativado.
const STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY || '';
const STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || '';
const OPENPIX_APP_ID = process.env.OPENPIX_APP_ID || '';
// Base da API Woovi: produção por padrão; sandbox usa
// OPENPIX_API_BASE=https://api.woovi-sandbox.com no .env.
const OPENPIX_API_BASE = (process.env.OPENPIX_API_BASE || 'https://api.woovi.com').replace(/\/$/, '');
const OPENPIX_WEBHOOK_PUBLIC_KEY = process.env.OPENPIX_WEBHOOK_PUBLIC_KEY || '';
const OPENPIX_WEBHOOK_SECRET = process.env.OPENPIX_WEBHOOK_SECRET || '';
const PUBLIC_BASE_URL = (process.env.PUBLIC_BASE_URL || '').replace(/\/$/, '');
// IA da plataforma (créditos por plano): chave SÓ por env, nunca no código.
// Claude/Anthropic é o padrão para texto e visão. Variáveis genéricas:
// PLATFORM_AI_PROVIDER (anthropic|gemini|openai-compatible),
// PLATFORM_AI_API_KEY, PLATFORM_AI_MODEL, PLATFORM_AI_VISION_MODEL e
// PLATFORM_AI_BASE_URL. ANTHROPIC_API_KEY/ANTHROPIC_MODEL também funcionam.
// Compatibilidade: quem já configurou GEMINI_API_KEY/GEMINI_* continua igual
// (inclusive vídeo); Claude não gera vídeo, então vídeo por créditos segue
// exigindo a chave Gemini/Veo da plataforma.
const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || '';
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
const GEMINI_BASE_URL = (process.env.GEMINI_BASE_URL
  || 'https://generativelanguage.googleapis.com/v1beta/openai').replace(/\/$/, '');
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
const GEMINI_VISION_MODEL = process.env.GEMINI_VISION_MODEL || GEMINI_MODEL;
const GEMINI_VIDEO_BASE_URL = (process.env.GEMINI_VIDEO_BASE_URL
  || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/$/, '');
const GEMINI_VIDEO_MODEL_LITE = process.env.GEMINI_VIDEO_MODEL_LITE || 'veo-3.1-lite-generate-preview';
const GEMINI_VIDEO_MODEL_FAST = process.env.GEMINI_VIDEO_MODEL_FAST || 'veo-3.1-fast-generate-preview';
const PLATFORM_AI_PROVIDER_RAW = String(process.env.PLATFORM_AI_PROVIDER || '').trim().toLowerCase();
const PLATFORM_AI_PROVIDER = ['anthropic', 'claude'].includes(PLATFORM_AI_PROVIDER_RAW) ? 'anthropic'
  : PLATFORM_AI_PROVIDER_RAW === 'gemini' ? 'gemini'
  : ['openai', 'openai-compatible'].includes(PLATFORM_AI_PROVIDER_RAW) ? 'openai-compatible'
  : (ANTHROPIC_API_KEY || process.env.PLATFORM_AI_API_KEY) ? 'anthropic'
  : GEMINI_API_KEY ? 'gemini' : 'anthropic';
const PLATFORM_AI_API_KEY = process.env.PLATFORM_AI_API_KEY
  || (PLATFORM_AI_PROVIDER === 'anthropic' ? ANTHROPIC_API_KEY
    : PLATFORM_AI_PROVIDER === 'gemini' ? GEMINI_API_KEY : '');
const PLATFORM_AI_MODEL = process.env.PLATFORM_AI_MODEL
  || (PLATFORM_AI_PROVIDER === 'anthropic' ? (process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5')
    : PLATFORM_AI_PROVIDER === 'gemini' ? GEMINI_MODEL : 'gpt-4o-mini');
const PLATFORM_AI_VISION_MODEL = process.env.PLATFORM_AI_VISION_MODEL
  || (PLATFORM_AI_PROVIDER === 'anthropic' ? (process.env.ANTHROPIC_VISION_MODEL || PLATFORM_AI_MODEL)
    : PLATFORM_AI_PROVIDER === 'gemini' ? GEMINI_VISION_MODEL : PLATFORM_AI_MODEL);
const PLATFORM_AI_BASE_URL = (process.env.PLATFORM_AI_BASE_URL
  || (PLATFORM_AI_PROVIDER === 'anthropic' ? (process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com/v1')
    : PLATFORM_AI_PROVIDER === 'gemini' ? GEMINI_BASE_URL : 'https://api.openai.com/v1')).replace(/\/$/, '');
function platformAiConfigured() { return !!PLATFORM_AI_API_KEY; }
function platformVideoConfigured() { return !!GEMINI_API_KEY; }
function platformAiLabel() {
  return PLATFORM_AI_PROVIDER === 'anthropic' ? 'Claude (Anthropic)'
    : PLATFORM_AI_PROVIDER === 'gemini' ? 'Gemini' : 'OpenAI-compatível';
}
// E-mail transacional (recuperação de senha e convite de afiliado).
// Sem SMTP configurado, nenhum e-mail é fingido: a rota responde erro
// honesto e o seam fica pronto para quando as variáveis entrarem no .env.
const SMTP_HOST = process.env.SMTP_HOST || '';
const SMTP_PORT = Number(process.env.SMTP_PORT || 587) || 587;
const SMTP_USER = process.env.SMTP_USER || '';
const SMTP_PASS = process.env.SMTP_PASS || '';
const SMTP_FROM = process.env.SMTP_FROM || SMTP_USER;
const SMTP_SECURE = process.env.SMTP_SECURE === 'true' || SMTP_PORT === 465;
function smtpConfigured() { return !!(SMTP_HOST && SMTP_FROM); }
function googleConfigured() { return !!(GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET); }
// Preços USD mensais PROVISÓRIOS (aprovação do Rodrigo pendente; espelho em
// public/i18n.js). Sem conversão automática de câmbio.
const PLAN_PRICES_USD = { free: 0, ini: 12, pro: 19, cre: 29, emp: 59 };
const PLAN_NAMES_I18N = {
  en: { free: 'Free', ini: 'Starter', pro: 'Pro', cre: 'Creators', emp: 'Business' },
  es: { free: 'Gratis', ini: 'Inicial', pro: 'Pro', cre: 'Creators', emp: 'Empresarial' },
};
// Regra única de marca/região (espelho em public/i18n.js): o domínio dos EUA
// ainda pode não resolver; a regra fica pronta para quando o DNS apontar.
function regionOf(req, lang) {
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(':')[0].toLowerCase();
  if (host === 'multipromoter.com' || host === 'www.multipromoter.com') {
    return { brand: 'Multi Promoter', lang: lang || 'en', currency: 'USD', provider: 'stripe' };
  }
  const l = ['pt', 'en', 'es'].includes(lang) ? lang : 'pt';
  return { brand: l === 'en' ? 'Multi Promoter' : 'Multi Divulgadora', lang: l, currency: l === 'pt' ? 'BRL' : 'USD', provider: null };
}
const FEATURES_I18N = {
  en: {
    'Post sob demanda': 'On-demand posts', 'Links de afiliado automáticos': 'Automatic affiliate links',
    'Vitrine básica': 'Basic storefront', 'Link de pagamento IA': 'AI payment link',
    'Gerador de ofertas sem limite': 'Unlimited offer generator', 'Imagens para Instagram': 'Instagram images',
    'Vitrine personalizada': 'Custom storefront', 'Promoções no WhatsApp': 'WhatsApp promotions',
    'Tudo do Iniciante': 'Everything in Starter', 'Gestão de leads': 'Lead management',
    'Espelhamento e modo clone': 'Mirroring and clone mode', 'Link preview': 'Link preview',
    'Filas e agendamento': 'Queues and scheduling', 'Fura fila e marcar todos': 'Queue jump and tag everyone',
    'Segmentação por nicho': 'Niche segmentation', 'SubID por marketplace': 'SubID per marketplace',
    'Respostas no Instagram': 'Instagram replies', 'Tudo do Pro': 'Everything in Pro',
    'Conexão extra por R$ 29,90': 'Extra connection available', 'Tudo do Creators': 'Everything in Creators',
    '2 números conectados': '2 connected numbers', 'Infraestrutura dedicada': 'Dedicated infrastructure',
    'Criação manual de anúncios e agendamento': 'Manual ad creation and scheduling',
    'Taxa Pix de 10% por venda — a maior entre os planos': '10% Pix fee per sale — the highest of all plans',
    'IA dos grupos nos planos pagos': 'Group AI on paid plans',
    'IA dos grupos: respostas, moderação e posts': 'Group AI: replies, moderation and posts',
    'Taxa Pix de 7% por venda': '7% Pix fee per sale', 'Taxa Pix de 5% por venda': '5% Pix fee per sale',
    'Taxa Pix de 3% por venda': '3% Pix fee per sale', 'Taxa Pix de 2% por venda': '2% Pix fee per sale',
    'Link de pagamento Pix': 'Pix payment link',
    'Consultoria de configuração': 'Setup consulting',
  },
  es: {
    'Post sob demanda': 'Publicaciones bajo demanda', 'Links de afiliado automáticos': 'Links de afiliado automáticos',
    'Vitrine básica': 'Vitrina básica', 'Link de pagamento IA': 'Link de pago con IA',
    'Gerador de ofertas sem limite': 'Generador de ofertas sin límite', 'Imagens para Instagram': 'Imágenes para Instagram',
    'Vitrine personalizada': 'Vitrina personalizada', 'Promoções no WhatsApp': 'Promociones en WhatsApp',
    'Tudo do Iniciante': 'Todo lo del Inicial', 'Gestão de leads': 'Gestión de leads',
    'Espelhamento e modo clone': 'Espejo y modo clon', 'Link preview': 'Vista previa de links',
    'Filas e agendamento': 'Colas y programación', 'Fura fila e marcar todos': 'Saltar la cola y etiquetar a todos',
    'Segmentação por nicho': 'Segmentación por nicho', 'SubID por marketplace': 'SubID por marketplace',
    'Respostas no Instagram': 'Respuestas en Instagram', 'Tudo do Pro': 'Todo lo del Pro',
    'Conexão extra por R$ 29,90': 'Conexión extra disponible', 'Tudo do Creators': 'Todo lo de Creators',
    '2 números conectados': '2 números conectados', 'Infraestructura dedicada': 'Infraestructura dedicada',
    'Criação manual de anúncios e agendamento': 'Creación manual de anuncios y programación',
    'Taxa Pix de 10% por venda — a maior entre os planos': 'Tarifa Pix del 10% por venta — la mayor de todos los planes',
    'IA dos grupos nos planos pagos': 'IA de grupos en los planes pagos',
    'IA dos grupos: respostas, moderação e posts': 'IA de grupos: respuestas, moderación y publicaciones',
    'Taxa Pix de 7% por venda': 'Tarifa Pix del 7% por venta', 'Taxa Pix de 5% por venda': 'Tarifa Pix del 5% por venta',
    'Taxa Pix de 3% por venda': 'Tarifa Pix del 3% por venta', 'Taxa Pix de 2% por venda': 'Tarifa Pix del 2% por venta',
    'Link de pagamento Pix': 'Link de pago Pix',
    'Consultoria de configuração': 'Consultoría de configuración',
  },
};
function checkoutConfigured() { return !!(STRIPE_SECRET_KEY || OPENPIX_APP_ID); }
function publicBaseUrl(req) {
  if (PUBLIC_BASE_URL) return PUBLIC_BASE_URL;
  const proto = req.headers['x-forwarded-proto'] || (req.socket.encrypted ? 'https' : 'http');
  return proto + '://' + (req.headers['x-forwarded-host'] || req.headers.host || 'multidivulgadora.com.br');
}
const WHATSAPP_PROVIDER_TOKEN = process.env.WHATSAPP_PROVIDER_TOKEN || '';

// Chave de criptografia das chaves de IA dos clientes (AES-256-GCM, 32 bytes em hex).
const ENCRYPTION_KEY_HEX = process.env.ENCRYPTION_KEY || '';
function encryptionKey() {
  if (!/^[0-9a-fA-F]{64}$/.test(ENCRYPTION_KEY_HEX)) return null;
  return Buffer.from(ENCRYPTION_KEY_HEX, 'hex');
}
function encryptSecret(plain) {
  const key = encryptionKey();
  if (!key) throw new Error('ENCRYPTION_KEY não configurado');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  return { enc: enc.toString('base64'), iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64') };
}
function decryptSecret(encB64, ivB64, tagB64) {
  const key = encryptionKey();
  if (!key) throw new Error('ENCRYPTION_KEY não configurado');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(encB64, 'base64')), decipher.final()]).toString('utf8');
}

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const pool = (Pool && DATABASE_URL) ? new Pool({ connectionString: DATABASE_URL, max: 10 }) : null;

// ---------- Planos (preços da home; anual = -20% no valor mensal) ----------
const PLANS = {
  free: { id: 'free', name: 'Free', price_monthly: 0, annual_discount_pct: 20, guarantee_days: 7,
    groups_limit: 1, connections_limit: 1, resellers_limit: 0,
    features: ['Post sob demanda', 'Criação manual de anúncios e agendamento', 'Taxa Pix de 10% por venda — a maior entre os planos', 'IA dos grupos nos planos pagos', 'Links de afiliado automáticos', 'Vitrine básica', 'Link de pagamento Pix'] },
  ini: { id: 'ini', name: 'Iniciante', price_monthly: 59.90, annual_discount_pct: 20, guarantee_days: 7,
    groups_limit: 1, connections_limit: 1, resellers_limit: 0,
    features: ['Gerador de ofertas sem limite', 'IA dos grupos: respostas, moderação e posts', 'Taxa Pix de 7% por venda', 'Links de afiliado automáticos', 'Imagens para Instagram', 'Vitrine personalizada', 'Promoções no WhatsApp', 'Link de pagamento Pix'] },
  pro: { id: 'pro', name: 'Pro', price_monthly: 89.90, annual_discount_pct: 20, guarantee_days: 7,
    groups_limit: 5, connections_limit: 2, resellers_limit: 5,
    features: ['Tudo do Iniciante', 'Gestão de leads', 'Espelhamento e modo clone', 'Link preview', 'Filas e agendamento', 'Fura fila e marcar todos', 'Segmentação por nicho', 'SubID por marketplace', 'Respostas no Instagram', 'Taxa Pix de 5% por venda', 'Link de pagamento Pix'] },
  cre: { id: 'cre', name: 'Creators', price_monthly: 149, annual_discount_pct: 20, guarantee_days: 7, popular: true,
    groups_limit: 15, connections_limit: 3, resellers_limit: 20,
    features: ['Tudo do Pro', 'Conexão extra por R$ 29,90', 'Taxa Pix de 3% por venda', 'Link de pagamento Pix'] },
  emp: { id: 'emp', name: 'Empresarial', price_monthly: 300, from_price: true, annual_discount_pct: 20, guarantee_days: 7,
    groups_limit: 300, connections_limit: 5, resellers_limit: 100,
    features: ['Tudo do Creators', '2 números conectados', 'Infraestrutura dedicada', 'Consultoria de configuração', 'Taxa Pix de 2% por venda', 'Link de pagamento Pix'] },
};
function planOf(id) { return PLANS[id] || PLANS.free; }
// Taxa da plataforma sobre a venda do produto, por plano (o restante do
// split fica na conta principal). Decisão do Rodrigo (22/12/2026): o plano
// Grátis tem a MAIOR taxa Pix e ela cai nos planos pagos — manter esta
// ordem em qualquer tela/cálculo. Sobrescrevível por tenant pela área do
// administrador (tenant_payment_accounts.platform_fee_pct).
const PLAN_PLATFORM_FEE_PCT = { free: 10, ini: 7, pro: 5, cre: 3, emp: 2 };
// Trava PREPARADA, ainda desligada: se o Rodrigo decidir que a criação de
// anúncio com IA/criativo (foto→anúncio, criativo, vídeo) também não entra
// no Grátis, basta virar para true. Hoje o Grátis cria anúncio manual e
// agenda normalmente, e a criação com IA segue liberada (créditos/chave).
const FREE_PLAN_AI_AD_CREATION_BLOCKED = true;
function planPrice(p, period) {
  if (!p.price_monthly) return 0;
  const v = period === 'annual' ? p.price_monthly * 0.8 : p.price_monthly;
  return Math.round(v * 100) / 100;
}
const MARKETPLACES = ['shopee', 'amazon', 'magalu', 'mercado_livre', 'tiktok_shop', 'shein', 'natura', 'avon'];

// ---------- Helpers ----------
function send(res, code, obj, type) {
  const body = type === 'text' ? String(obj) : JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': type === 'text' ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8' });
  res.end(body);
}
function serverError(res, e) {
  try { console.error('[erro]', e && e.stack ? e.stack : e); } catch (_) {}
  return send(res, 500, { error: 'Erro interno — tente novamente' });
}
const RATE_LIMITS = new Map();
function rateLimited(req, res, key, limit, windowMs) {
  const now = Date.now();
  const arr = (RATE_LIMITS.get(key) || []).filter((t) => now - t < windowMs);
  if (arr.length >= limit) {
    RATE_LIMITS.set(key, arr);
    const retryAfter = Math.ceil((arr[0] + windowMs - now) / 1000);
    res.writeHead(429, { 'Content-Type': 'application/json; charset=utf-8', 'Retry-After': String(Math.max(retryAfter, 1)) });
    res.end(JSON.stringify({ error: 'Muitas requisições — aguarde um momento e tente novamente' }));
    return true;
  }
  arr.push(now); RATE_LIMITS.set(key, arr);
  return false;
}
function clientIp(req) {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || (req.socket && req.socket.remoteAddress) || 'desconhecido';
}
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new Error('body too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
async function readJson(req, limit) {
  const buf = await readBody(req, limit || 1024 * 1024);
  const text = buf.toString('utf8').trim();
  if (!text) return {};
  return JSON.parse(text);
}
async function query(text, params) {
  if (!pool) throw new Error('DATABASE_URL não configurado');
  return pool.query(text, params);
}
function pick(body, cols) {
  const out = {};
  for (const c of cols) if (body && Object.prototype.hasOwnProperty.call(body, c)) out[c] = body[c];
  return out;
}
function isInt(v) { return /^\d+$/.test(String(v)); }
function isHttpUrl(u) { return typeof u === 'string' && /^https?:\/\//i.test(u.trim()); }
function requireDb(res) {
  if (!pool) { send(res, 503, { error: 'Banco de dados não configurado (DATABASE_URL)' }); return false; }
  return true;
}
function validEmail(e) { return typeof e === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e.trim()); }
function digits(s) { return String(s || '').replace(/\D/g, ''); }

// ---------- Auth (Google OAuth + sessão por tenant) ----------
function parseCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i > 0) {
      const k = part.slice(0, i).trim();
      const v = part.slice(i + 1).trim();
      try { out[k] = decodeURIComponent(v); } catch (e) { out[k] = v; }
    }
  });
  return out;
}
function csrfTokenFor(sessionToken) {
  return crypto.createHmac('sha256', SESSION_SECRET).update(String(sessionToken || '')).digest('hex');
}
function csrfValid(req, session) {
  const given = String(req.headers['x-csrf-token'] || '');
  const want = String(session.csrf || '');
  if (!given || given.length !== want.length) return false;
  try { return crypto.timingSafeEqual(Buffer.from(given), Buffer.from(want)); } catch (e) { return false; }
}
function isSecureReq(req) {
  return req.headers['x-forwarded-proto'] === 'https' || !!req.socket.encrypted || GOOGLE_REDIRECT_URI.startsWith('https://');
}
function cookieHeader(name, value, req, maxAge, path) {
  let c = name + '=' + encodeURIComponent(value) + '; HttpOnly; Path=' + (path || '/') + '; Max-Age=' + maxAge + '; SameSite=Lax';
  if (isSecureReq(req)) c += '; Secure';
  return c;
}
function signState() {
  const rand = crypto.randomBytes(16).toString('hex');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(rand).digest('hex').slice(0, 16);
  return rand + '.' + sig;
}
function verifyState(state) {
  if (!state || typeof state !== 'string') return false;
  const parts = state.split('.');
  if (parts.length !== 2 || parts[1].length !== 16) return false;
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(parts[0]).digest('hex').slice(0, 16);
  try { return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(parts[1])); } catch (e) { return false; }
}
function httpsJson(url, opts) {
  return new Promise((resolve, reject) => {
    const req = https.request(url, opts || {}, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        let data;
        try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch (e) { return reject(new Error('Resposta inválida do Google (HTTP ' + res.statusCode + ')')); }
        if (res.statusCode >= 400) return reject(new Error((data && (data.error_description || data.error)) || ('Google retornou HTTP ' + res.statusCode)));
        resolve(data);
      });
    });
    req.on('error', reject);
    if (opts && opts.body) req.write(opts.body);
    req.end();
  });
}
let authCache = { ready: null, at: 0 };
async function authReady() {
  if (!pool) return false;
  const now = Date.now();
  if (authCache.ready !== null && now - authCache.at < 60000) return authCache.ready;
  try {
    const r = await pool.query("SELECT to_regclass('public.tenants') AS t, to_regclass('public.users') AS u, to_regclass('public.sessions') AS s");
    const cp = await pool.query("SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='tenants' AND column_name='plan'");
    const ready = !!(r.rows[0].t && r.rows[0].u && r.rows[0].s) && cp.rows.length > 0;
    authCache = { ready, at: now };
    return ready;
  } catch (e) { authCache = { ready: false, at: now }; return false; }
}
async function getSession(req) {
  const token = parseCookies(req).session;
  if (!token) return null;
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  const r = await query('SELECT s.user_id, s.tenant_id, u.name, u.email, u.picture, u.phone, u.role, t.name AS tenant_name, t.plan AS tenant_plan, t.billing_period FROM sessions s JOIN users u ON u.id=s.user_id JOIN tenants t ON t.id=s.tenant_id WHERE s.token_hash=$1 AND s.expires_at > now()', [hash]);
  if (!r.rows.length) return null;
  const row = r.rows[0];
  return {
    userId: row.user_id, tenantId: row.tenant_id, role: row.role,
    user: { name: row.name, email: row.email, picture: row.picture },
    tenant: { id: row.tenant_id, name: row.tenant_name, plan: isAdminEmail(row.email) ? 'emp' : (row.tenant_plan || 'free'), billing_period: row.billing_period || 'monthly' },
    is_admin: isAdminEmail(row.email),
    needs_profile_completion: !(row.phone && String(row.phone).trim()),
    csrf: csrfTokenFor(token),
  };
}
async function requireAuth(req, res) {
  if (!parseCookies(req).session) { send(res, 401, { error: 'Não autenticado — entre com e-mail e senha ou com o Google' }); return null; }
  if (!pool) { send(res, 503, { error: 'Banco de dados não configurado (DATABASE_URL)' }); return null; }
  if (!(await authReady())) { send(res, 503, { error: 'Auth/multi-tenant não instalado no banco — rode db/init.sql' }); return null; }
  const s = await getSession(req);
  if (!s) { send(res, 401, { error: 'Não autenticado — entre com e-mail e senha ou com o Google' }); return null; }
  return s;
}
async function requireAdmin(req, res) {
  const s = await requireAuth(req, res);
  if (!s) return null;
  if (!s.is_admin) { send(res, 403, { error: 'Acesso restrito — área do administrador' }); return null; }
  return s;
}
async function createSession(client, userId, tenantId) {
  const token = crypto.randomBytes(32).toString('hex');
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  const expires = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  await client.query('INSERT INTO sessions (token_hash, user_id, tenant_id, expires_at) VALUES ($1,$2,$3,$4)', [hash, userId, tenantId, expires]);
  return { token, expires };
}
function slugify(name) {
  const s = String(name || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return s || 'conta';
}

// ---------- Auth por formulário (e-mail + senha) ----------
// Cadastro principal é pelo formulário; Google é só uma opção de login.
// Hash com scrypt nativo, salt por usuário, formato versionado:
// scrypt$N$r$p$salt$hash (salt e hash em base64).
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };
function scryptAsync(password, salt, keylen, opts) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, keylen, opts, (err, key) => (err ? reject(err) : resolve(key)));
  });
}
async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scryptAsync(String(password), salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), hash.toString('base64')].join('$');
}
async function verifyPassword(password, stored) {
  try {
    const parts = String(stored || '').split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const N = Number(parts[1]); const r = Number(parts[2]); const p = Number(parts[3]);
    if (!Number.isInteger(N) || !Number.isInteger(r) || !Number.isInteger(p) || N < 1024 || N > 1048576) return false;
    const salt = Buffer.from(parts[4], 'base64');
    const expected = Buffer.from(parts[5], 'base64');
    if (!salt.length || !expected.length) return false;
    const hash = await scryptAsync(String(password), salt, expected.length, { N, r, p });
    return hash.length === expected.length && crypto.timingSafeEqual(hash, expected);
  } catch (e) { return false; }
}
// O banco da VPS já existe e db/init.sql não roda de novo: garante a coluna
// de forma idempotente antes de usar auth por senha (cache após sucesso).
let passwordColumnReady = false;
async function ensurePasswordColumn() {
  if (passwordColumnReady) return true;
  if (!pool) return false;
  await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS password_hash TEXT');
  passwordColumnReady = true;
  return true;
}
// --- Solução de afiliados (base sem credencial de marketplace) ---
// Banco da VPS já existe e init.sql não roda de novo: garante o schema de
// forma idempotente antes do primeiro uso (cache após sucesso), igual à
// coluna de senha. DDL idêntico a db/migrate-affiliates.sql.
let affiliateSchemaReady = false;
async function ensureAffiliateSchema() {
  if (affiliateSchemaReady) return true;
  if (!pool) return false;
  await pool.query("-- --- Solu\u00e7\u00e3o de afiliados (base, sem credencial de marketplace) ---\n-- O lojista cadastra afiliados (cada um com seu grupo, ex. grupo 17, e sua\n-- comiss\u00e3o individual), um banco de an\u00fancios para divulgar e registra as\n-- vendas (manual hoje; importa\u00e7\u00e3o de marketplace depois, sem duplicar pelo\n-- external_order_id). Pagamento ao afiliado \u00e9 manual/Zoop depois\n-- (affiliate_payouts \u00e9 s\u00f3 o registro). Sem limite de plano nesta base.\nALTER TABLE tenants ADD COLUMN IF NOT EXISTS affiliate_enabled BOOLEAN NOT NULL DEFAULT true;\nALTER TABLE tenants ADD COLUMN IF NOT EXISTS affiliate_entry_fee_enabled BOOLEAN NOT NULL DEFAULT false;\nALTER TABLE tenants ADD COLUMN IF NOT EXISTS affiliate_entry_fee_cents INTEGER NOT NULL DEFAULT 0 CHECK (affiliate_entry_fee_cents >= 0);\n\nCREATE TABLE IF NOT EXISTS affiliates (\n  id SERIAL PRIMARY KEY,\n  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,\n  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,\n  name TEXT NOT NULL,\n  email TEXT,\n  whatsapp TEXT,\n  commission_pct NUMERIC(6,2) NOT NULL DEFAULT 0 CHECK (commission_pct >= 0 AND commission_pct <= 100),\n  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused')),\n  group_number INTEGER CHECK (group_number > 0),\n  group_label TEXT,\n  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),\n  UNIQUE (tenant_id, group_number)\n);\nCREATE UNIQUE INDEX IF NOT EXISTS idx_affiliates_tenant_email ON affiliates(tenant_id, lower(email)) WHERE email IS NOT NULL AND email <> '';\nCREATE INDEX IF NOT EXISTS idx_affiliates_tenant ON affiliates(tenant_id);\n\n-- Banco de an\u00fancios: ofertas de marketplace para o afiliado divulgar.\n-- Separado de products (produto pr\u00f3prio do lojista, com tipo/vitrine):\n-- aqui o essencial \u00e9 t\u00edtulo, imagem, link do marketplace e pre\u00e7o.\nCREATE TABLE IF NOT EXISTS ad_catalog (\n  id SERIAL PRIMARY KEY,\n  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,\n  title TEXT NOT NULL,\n  description TEXT,\n  image_url TEXT,\n  product_url TEXT,\n  marketplace TEXT NOT NULL DEFAULT 'outro' CHECK (marketplace IN ('shopee','tiktok','mercado_livre','outro')),\n  price_cents INTEGER NOT NULL DEFAULT 0 CHECK (price_cents >= 0),\n  commission_base_cents INTEGER CHECK (commission_base_cents IS NULL OR commission_base_cents >= 0),\n  active BOOLEAN NOT NULL DEFAULT true,\n  created_at TIMESTAMPTZ NOT NULL DEFAULT now()\n);\nCREATE INDEX IF NOT EXISTS idx_ad_catalog_tenant ON ad_catalog(tenant_id);\n\nCREATE TABLE IF NOT EXISTS affiliate_sales (\n  id SERIAL PRIMARY KEY,\n  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,\n  affiliate_id INTEGER NOT NULL REFERENCES affiliates(id) ON DELETE CASCADE,\n  ad_id INTEGER REFERENCES ad_catalog(id) ON DELETE SET NULL,\n  marketplace TEXT NOT NULL DEFAULT 'outro' CHECK (marketplace IN ('shopee','tiktok','mercado_livre','outro')),\n  external_order_id TEXT,\n  product_title TEXT NOT NULL,\n  sale_amount_cents INTEGER NOT NULL CHECK (sale_amount_cents >= 0),\n  commission_pct NUMERIC(6,2) NOT NULL CHECK (commission_pct >= 0 AND commission_pct <= 100),\n  commission_cents INTEGER NOT NULL DEFAULT 0 CHECK (commission_cents >= 0),\n  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','paid','cancelled')),\n  sold_at TIMESTAMPTZ NOT NULL DEFAULT now(),\n  created_at TIMESTAMPTZ NOT NULL DEFAULT now()\n);\nCREATE UNIQUE INDEX IF NOT EXISTS idx_affiliate_sales_external ON affiliate_sales(tenant_id, external_order_id) WHERE external_order_id IS NOT NULL AND external_order_id <> '';\nCREATE INDEX IF NOT EXISTS idx_affiliate_sales_tenant ON affiliate_sales(tenant_id, sold_at DESC);\nCREATE INDEX IF NOT EXISTS idx_affiliate_sales_affiliate ON affiliate_sales(affiliate_id, status);\n\n-- Pagamento manual ao afiliado (Zoop/manual): s\u00f3 registro, sem transfer\u00eancia.\nCREATE TABLE IF NOT EXISTS affiliate_payouts (\n  id SERIAL PRIMARY KEY,\n  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,\n  affiliate_id INTEGER NOT NULL REFERENCES affiliates(id) ON DELETE CASCADE,\n  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),\n  method TEXT NOT NULL DEFAULT 'manual' CHECK (method IN ('zoop','manual','pix','outro')),\n  note TEXT,\n  paid_at TIMESTAMPTZ NOT NULL DEFAULT now(),\n  created_at TIMESTAMPTZ NOT NULL DEFAULT now()\n);\nCREATE INDEX IF NOT EXISTS idx_affiliate_payouts_affiliate ON affiliate_payouts(affiliate_id);");
  affiliateSchemaReady = true;
  return true;
}
// Tabela payments: idempotente (init.sql + db/migrate-payments.sql + runtime).
let paymentsSchemaReady = false;
async function ensurePaymentsSchema() {
  if (paymentsSchemaReady) return true;
  if (!pool) return false;
  await pool.query(`CREATE TABLE IF NOT EXISTS payments (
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
  -- avulso de plano): troca o CHECK antigo pelo novo, idempotente.
  ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_status_check;
  ALTER TABLE payments ADD CONSTRAINT payments_status_check
    CHECK (status IN ('pending','paid','failed','cancelled','refunded','expired'));`);
  paymentsSchemaReady = true;
  return true;
}
// Só o webhook confirmado ativa o plano. Idempotente por (provider, external_id):
// reentrega do mesmo evento não duplica nem rebaixa um pagamento já pago.
async function confirmPayment({ provider, externalId, tenantId, plan, period, currency, amountCents }) {
  await ensurePaymentsSchema();
  const r = await query(
    `INSERT INTO payments (tenant_id, provider, external_id, plan, billing_period, currency, amount_cents, status, paid_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'paid',now())
     ON CONFLICT (provider, external_id) DO UPDATE
       SET status='paid', paid_at=COALESCE(payments.paid_at, now()), updated_at=now()
     RETURNING id, tenant_id, plan, billing_period`,
    [tenantId, provider, externalId, plan, period, currency, amountCents]);
  const row = r.rows[0];
  await query('UPDATE tenants SET plan=$1, billing_period=$2 WHERE id=$3', [row.plan, row.billing_period, row.tenant_id]);
  return row;
}
async function recordPendingPayment({ provider, externalId, tenantId, plan, period, currency, amountCents }) {
  await ensurePaymentsSchema();
  await query(
    `INSERT INTO payments (tenant_id, provider, external_id, plan, billing_period, currency, amount_cents, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'pending') ON CONFLICT (provider, external_id) DO NOTHING`,
    [tenantId, provider, externalId, plan, period, currency, amountCents]);
}
function planAmountCents(planId, period, currency) {
  const monthly = currency === 'USD' ? (PLAN_PRICES_USD[planId] || 0) : planOf(planId).price_monthly;
  const total = period === 'annual' ? monthly * 0.8 * 12 : monthly;
  return Math.round(total * 100);
}

// Assinaturas recorrentes (Pix Automático OpenPix/Woovi): idempotente nos
// 3 lugares (init.sql + db/migrate-subscriptions.sql + runtime). Não grava
// CPF/CNPJ nem endereço do cliente: esses dados vão só para a Woovi na
// criação; aqui fica só o mínimo operacional da assinatura.
let subscriptionsSchemaReady = false;
async function ensureSubscriptionsSchema() {
  if (subscriptionsSchemaReady) return true;
  if (!pool) return false;
  await pool.query(`CREATE TABLE IF NOT EXISTS subscriptions (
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
  CREATE INDEX IF NOT EXISTS idx_subscriptions_tenant ON subscriptions(tenant_id, created_at DESC);`);
  subscriptionsSchemaReady = true;
  return true;
}
// ---------- WhatsApp via Evolution API (self-hosted, v2) ----------
// Cada whatsapp_connection vira uma instância Evolution (WHATSAPP-BAILEYS,
// conexão por QR Code, envio para grupos ...@g.us). A chave global
// (AUTHENTICATION_API_KEY do container) vive SÓ no .env da VPS como
// EVOLUTION_API_KEY e nunca é devolvida/logada. Sem chave: comportamento
// honesto antigo (status "aguardando provedor", fila em queued).
const EVOLUTION_API_URL = (process.env.EVOLUTION_API_URL || 'http://evolution-api:8080').replace(/\/$/, '');
const EVOLUTION_API_KEY = process.env.EVOLUTION_API_KEY || '';
const EVOLUTION_WEBHOOK_SECRET = process.env.EVOLUTION_WEBHOOK_SECRET || '';
function evolutionConfigured() { return !!EVOLUTION_API_KEY; }

let whatsappSchemaReady = false;
async function ensureWhatsappSchema() {
  if (whatsappSchemaReady) return true;
  if (!pool) return false;
  await pool.query(`
    ALTER TABLE whatsapp_connections ADD COLUMN IF NOT EXISTS instance_name TEXT;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_wa_connections_instance
      ON whatsapp_connections(instance_name) WHERE instance_name IS NOT NULL AND instance_name <> '';
    ALTER TABLE whatsapp_connections DROP CONSTRAINT IF EXISTS whatsapp_connections_status_check;
    ALTER TABLE whatsapp_connections ADD CONSTRAINT whatsapp_connections_status_check
      CHECK (status IN ('disconnected','connecting','connected','error'));`);
  await pool.query(`-- IA de gerenciamento de grupos (17/12/2026): tudo DESLIGADO por padrão.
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
`);
  whatsappSchemaReady = true;
  return true;
}

// Anúncio a partir de foto: schema idempotente (init.sql +
// db/migrate-photo-ads.sql + runtime). Mídia em BYTEA no Postgres.
let photoAdSchemaReady = false;
async function ensurePhotoAdSchema() {
  if (photoAdSchemaReady) return true;
  if (!pool) return false;
  await pool.query("-- An\u00fancio a partir de foto (17/12/2026): vis\u00e3o BYOK, criativo com m\u00e1scara,\n-- v\u00eddeo BYOK ass\u00edncrono e link de pagamento Woovi do produto com SPLIT.\n-- Idempotente nos 3 lugares: db/init.sql, db/migrate-photo-ads.sql e\n-- ensurePhotoAdSchema() em server/index.js.\n-- M\u00eddia (foto, criativos e v\u00eddeo) fica em BYTEA no Postgres: o deploy atual\n-- n\u00e3o tem volume para o app, e assim a m\u00eddia entra no backup do banco e o\n-- envio ao WhatsApp usa base64 direto, sem URL p\u00fablica.\n-- Contas (decis\u00e3o do Rodrigo, 17/12/2026): o lojista N\u00c3O usa conta Woovi\n-- pr\u00f3pria. Toda cobran\u00e7a de produto sai pela conta da Multi\n-- (OPENPIX_APP_ID do .env) com split para a subconta do lojista\n-- (identificada pela chave Pix dele); o restante fica na conta principal\n-- como taxa da plataforma. Sem campo de AppID do lojista.\nALTER TABLE ai_connections ADD COLUMN IF NOT EXISTS vision_model TEXT;\nALTER TABLE ai_connections ADD COLUMN IF NOT EXISTS video_provider TEXT;\nALTER TABLE ai_connections ADD COLUMN IF NOT EXISTS video_model TEXT;\nALTER TABLE ai_connections ADD COLUMN IF NOT EXISTS video_base_url TEXT;\nALTER TABLE ai_connections ADD COLUMN IF NOT EXISTS video_api_key_encrypted TEXT;\nALTER TABLE ai_connections ADD COLUMN IF NOT EXISTS video_api_key_iv TEXT;\nALTER TABLE ai_connections ADD COLUMN IF NOT EXISTS video_api_key_tag TEXT;\n\nALTER TABLE ad_catalog ADD COLUMN IF NOT EXISTS category TEXT;\nALTER TABLE ad_catalog ADD COLUMN IF NOT EXISTS post_text TEXT;\nALTER TABLE ad_catalog ADD COLUMN IF NOT EXISTS payment_link_url TEXT;\nALTER TABLE ad_catalog ADD COLUMN IF NOT EXISTS payment_correlation_id TEXT;\nALTER TABLE products ADD COLUMN IF NOT EXISTS category TEXT;\nALTER TABLE products ADD COLUMN IF NOT EXISTS post_text TEXT;\nALTER TABLE products ADD COLUMN IF NOT EXISTS payment_link_url TEXT;\nALTER TABLE products ADD COLUMN IF NOT EXISTS payment_correlation_id TEXT;\n\nCREATE TABLE IF NOT EXISTS ad_media (\n  id SERIAL PRIMARY KEY,\n  public_id TEXT NOT NULL UNIQUE,\n  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,\n  ad_id INTEGER REFERENCES ad_catalog(id) ON DELETE CASCADE,\n  product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,\n  kind TEXT NOT NULL CHECK (kind IN ('photo','creative_square','creative_story','video')),\n  mime_type TEXT NOT NULL,\n  size_bytes INTEGER NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),\n  width INTEGER,\n  height INTEGER,\n  duration_seconds INTEGER,\n  aspect TEXT,\n  style TEXT,\n  status TEXT NOT NULL DEFAULT 'ready' CHECK (status IN ('generating','ready','error')),\n  provider TEXT,\n  provider_job_id TEXT,\n  prompt TEXT,\n  error TEXT,\n  data BYTEA,\n  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),\n  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()\n);\nCREATE INDEX IF NOT EXISTS idx_ad_media_tenant ON ad_media(tenant_id, created_at DESC);\nCREATE INDEX IF NOT EXISTS idx_ad_media_ad ON ad_media(ad_id, kind, created_at DESC);\nCREATE INDEX IF NOT EXISTS idx_ad_media_generating ON ad_media(status) WHERE status='generating';\n\nALTER TABLE queue_items ADD COLUMN IF NOT EXISTS media_id INTEGER REFERENCES ad_media(id) ON DELETE SET NULL;\n\n-- Subconta Woovi do lojista dentro da conta da Multi. Na Woovi a subconta \u00e9\n-- identificada pela chave Pix do recebedor (\u00e9 tamb\u00e9m o destino do saque).\n-- platform_fee_pct NULL = padr\u00e3o do plano; withdrawal_fee_cents NULL =\n-- padr\u00e3o da plataforma (markup sobre o custo Woovi de saque).\nCREATE TABLE IF NOT EXISTS tenant_payment_accounts (\n  tenant_id INTEGER PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,\n  pix_key TEXT,\n  pix_key_type TEXT,\n  subaccount_name TEXT,\n  woovi_subaccount_id TEXT,\n  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','error')),\n  status_detail TEXT,\n  platform_fee_pct NUMERIC(6,2) CHECK (platform_fee_pct IS NULL OR (platform_fee_pct >= 0 AND platform_fee_pct <= 100)),\n  withdrawal_fee_cents INTEGER CHECK (withdrawal_fee_cents IS NULL OR withdrawal_fee_cents >= 0),\n  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),\n  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()\n);\n\n-- Cobran\u00e7as Pix de produto/an\u00fancio (link divulgado nos grupos), sempre na\n-- conta da Multi com split: seller_amount_cents vai para a subconta do\n-- lojista, platform_fee_cents fica na conta principal.\nCREATE TABLE IF NOT EXISTS product_payment_charges (\n  id SERIAL PRIMARY KEY,\n  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,\n  ad_id INTEGER REFERENCES ad_catalog(id) ON DELETE SET NULL,\n  product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,\n  correlation_id TEXT NOT NULL UNIQUE,\n  payment_link_url TEXT,\n  br_code TEXT,\n  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),\n  platform_fee_pct NUMERIC(6,2),\n  platform_fee_cents INTEGER NOT NULL DEFAULT 0 CHECK (platform_fee_cents >= 0),\n  seller_amount_cents INTEGER NOT NULL DEFAULT 0 CHECK (seller_amount_cents >= 0),\n  subaccount_pix_key TEXT,\n  group_number INTEGER CHECK (group_number IS NULL OR group_number > 0),\n  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','cancelled','expired')),\n  paid_at TIMESTAMPTZ,\n  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),\n  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()\n);\nCREATE INDEX IF NOT EXISTS idx_product_charges_tenant ON product_payment_charges(tenant_id, created_at DESC);\n\n-- Venda de produto confirmada pelo webhook (idempotente por correlation_id).\n-- Com group_number de afiliado, tamb\u00e9m entra em affiliate_sales/comiss\u00e3o.\nCREATE TABLE IF NOT EXISTS product_sales (\n  id SERIAL PRIMARY KEY,\n  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,\n  ad_id INTEGER REFERENCES ad_catalog(id) ON DELETE SET NULL,\n  product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,\n  affiliate_id INTEGER REFERENCES affiliates(id) ON DELETE SET NULL,\n  group_number INTEGER,\n  correlation_id TEXT NOT NULL UNIQUE,\n  product_title TEXT NOT NULL,\n  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),\n  platform_fee_cents INTEGER NOT NULL DEFAULT 0,\n  seller_amount_cents INTEGER NOT NULL DEFAULT 0,\n  sold_at TIMESTAMPTZ NOT NULL DEFAULT now(),\n  created_at TIMESTAMPTZ NOT NULL DEFAULT now()\n);\nCREATE INDEX IF NOT EXISTS idx_product_sales_tenant ON product_sales(tenant_id, sold_at DESC);\n\n-- Saques da subconta para a chave Pix do lojista. A taxa de saque cobrada\n-- (markup) \u00e9 debitada da subconta para a conta principal via\n-- POST /subaccount/{pixKey}/debit antes do saque do l\u00edquido; se o saque\n-- falhar depois do d\u00e9bito, o status fica 'fee_debited' e o retry retoma s\u00f3\n-- o saque, sem debitar a taxa de novo.\nCREATE TABLE IF NOT EXISTS tenant_withdrawals (\n  id SERIAL PRIMARY KEY,\n  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,\n  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),\n  fee_cents INTEGER NOT NULL DEFAULT 0 CHECK (fee_cents >= 0),\n  net_cents INTEGER NOT NULL CHECK (net_cents > 0),\n  pix_key TEXT NOT NULL,\n  status TEXT NOT NULL DEFAULT 'requested'\n    CHECK (status IN ('requested','fee_debited','sent','failed')),\n  detail TEXT,\n  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),\n  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()\n);\nCREATE INDEX IF NOT EXISTS idx_tenant_withdrawals_tenant ON tenant_withdrawals(tenant_id, created_at DESC);\n");
  photoAdSchemaReady = true;
  return true;
}

// Pacote Produto: DDL idêntico a db/migrate-product.sql (idempotente).
let productSchemaReady = false;
async function ensureProductSchema() {
  if (productSchemaReady) return true;
  if (!pool) return false;
  await ensureAffiliateSchema();
  await ensurePhotoAdSchema();
  await pool.query("-- Pacote Produto (17/12/2026): login do afiliado, taxa de entrada com\n-- split, cr\u00e9ditos de IA por plano e recupera\u00e7\u00e3o de senha.\n-- Idempotente nos 3 lugares: db/init.sql, db/migrate-product.sql e\n-- ensureProductSchema() em server/index.js.\n\n-- Afiliado ganha senha pr\u00f3pria e status de taxa de entrada pendente.\nALTER TABLE affiliates ADD COLUMN IF NOT EXISTS password_hash TEXT;\nALTER TABLE affiliates ADD COLUMN IF NOT EXISTS entry_fee_amount_cents INTEGER\n  CHECK (entry_fee_amount_cents IS NULL OR entry_fee_amount_cents >= 0);\nALTER TABLE affiliates ADD COLUMN IF NOT EXISTS entry_fee_paid_at TIMESTAMPTZ;\nALTER TABLE affiliates DROP CONSTRAINT IF EXISTS affiliates_status_check;\nALTER TABLE affiliates ADD CONSTRAINT affiliates_status_check\n  CHECK (status IN ('active','paused','pending_payment'));\n\n-- Tokens de uso \u00fanico (convite do afiliado e recupera\u00e7\u00e3o de senha).\n-- S\u00f3 o hash SHA-256 do token fica no banco; o token puro nunca \u00e9 logado.\nCREATE TABLE IF NOT EXISTS auth_tokens (\n  id SERIAL PRIMARY KEY,\n  purpose TEXT NOT NULL CHECK (purpose IN ('affiliate_invite','password_reset')),\n  tenant_id INTEGER REFERENCES tenants(id) ON DELETE CASCADE,\n  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,\n  affiliate_id INTEGER REFERENCES affiliates(id) ON DELETE CASCADE,\n  token_hash TEXT NOT NULL UNIQUE,\n  expires_at TIMESTAMPTZ NOT NULL,\n  used_at TIMESTAMPTZ,\n  created_at TIMESTAMPTZ NOT NULL DEFAULT now()\n);\nCREATE INDEX IF NOT EXISTS idx_auth_tokens_lookup\n  ON auth_tokens(purpose, token_hash);\n\n-- Sess\u00e3o do afiliado: separada da sess\u00e3o do lojista (cookie pr\u00f3prio).\nCREATE TABLE IF NOT EXISTS affiliate_sessions (\n  id SERIAL PRIMARY KEY,\n  token_hash TEXT NOT NULL UNIQUE,\n  affiliate_id INTEGER NOT NULL REFERENCES affiliates(id) ON DELETE CASCADE,\n  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,\n  expires_at TIMESTAMPTZ NOT NULL,\n  created_at TIMESTAMPTZ NOT NULL DEFAULT now()\n);\nCREATE INDEX IF NOT EXISTS idx_affiliate_sessions_token\n  ON affiliate_sessions(token_hash);\n\n-- Cobran\u00e7a da taxa de entrada do afiliado: conta Woovi da Multi com split\n-- para a subconta do lojista (mesmo desenho dos produtos).\nCREATE TABLE IF NOT EXISTS affiliate_entry_charges (\n  id SERIAL PRIMARY KEY,\n  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,\n  affiliate_id INTEGER NOT NULL REFERENCES affiliates(id) ON DELETE CASCADE,\n  correlation_id TEXT NOT NULL UNIQUE,\n  payment_link_url TEXT,\n  br_code TEXT,\n  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),\n  platform_fee_pct NUMERIC(6,2),\n  platform_fee_cents INTEGER NOT NULL DEFAULT 0 CHECK (platform_fee_cents >= 0),\n  seller_amount_cents INTEGER NOT NULL DEFAULT 0 CHECK (seller_amount_cents >= 0),\n  subaccount_pix_key TEXT,\n  status TEXT NOT NULL DEFAULT 'pending'\n    CHECK (status IN ('pending','paid','cancelled','expired')),\n  paid_at TIMESTAMPTZ,\n  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),\n  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()\n);\nCREATE INDEX IF NOT EXISTS idx_aff_entry_charges_affiliate\n  ON affiliate_entry_charges(affiliate_id, created_at DESC);\n\n-- Cr\u00e9ditos de IA por plano (desenho aprovado em 13/12/2026).\n-- Saldo em lotes: inclu\u00eddos do plano (n\u00e3o acumulam, renovam por m\u00eas;\n-- Free = 25 uma \u00fanica vez) e pacotes comprados (validade de 90 dias).\nCREATE TABLE IF NOT EXISTS ai_credit_accounts (\n  tenant_id INTEGER PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,\n  included_period TEXT,\n  included_granted INTEGER NOT NULL DEFAULT 0 CHECK (included_granted >= 0),\n  free_granted BOOLEAN NOT NULL DEFAULT false,\n  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()\n);\nCREATE TABLE IF NOT EXISTS ai_credit_lots (\n  id SERIAL PRIMARY KEY,\n  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,\n  source TEXT NOT NULL CHECK (source IN ('included','purchased')),\n  amount INTEGER NOT NULL CHECK (amount > 0),\n  remaining INTEGER NOT NULL CHECK (remaining >= 0),\n  period TEXT,\n  reference TEXT UNIQUE,\n  expires_at TIMESTAMPTZ,\n  created_at TIMESTAMPTZ NOT NULL DEFAULT now()\n);\nCREATE INDEX IF NOT EXISTS idx_ai_credit_lots_tenant\n  ON ai_credit_lots(tenant_id, source, expires_at);\nCREATE TABLE IF NOT EXISTS ai_credit_ledger (\n  id SERIAL PRIMARY KEY,\n  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,\n  kind TEXT NOT NULL CHECK (kind IN\n    ('included_grant','purchase','debit','expire','adjustment')),\n  credits INTEGER NOT NULL,\n  balance_after INTEGER NOT NULL,\n  description TEXT,\n  reference TEXT UNIQUE,\n  created_at TIMESTAMPTZ NOT NULL DEFAULT now()\n);\nCREATE INDEX IF NOT EXISTS idx_ai_credit_ledger_tenant\n  ON ai_credit_ledger(tenant_id, created_at DESC);\n-- Reserva antes de gerar; d\u00e9bito s\u00f3 no sucesso (commit), falha libera.\nCREATE TABLE IF NOT EXISTS ai_credit_reservations (\n  id SERIAL PRIMARY KEY,\n  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,\n  credits INTEGER NOT NULL CHECK (credits > 0),\n  kind TEXT NOT NULL,\n  status TEXT NOT NULL DEFAULT 'reserved'\n    CHECK (status IN ('reserved','committed','released')),\n  reference TEXT NOT NULL UNIQUE,\n  expires_at TIMESTAMPTZ NOT NULL,\n  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),\n  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()\n);\nCREATE INDEX IF NOT EXISTS idx_ai_credit_reservations_tenant\n  ON ai_credit_reservations(tenant_id, status);\n-- Compra de pacote de cr\u00e9ditos (Pix OpenPix ou cart\u00e3o Stripe); o webhook\n-- confirmado credita o lote, idempotente por (provider, external_id).\nCREATE TABLE IF NOT EXISTS ai_credit_purchases (\n  id SERIAL PRIMARY KEY,\n  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,\n  provider TEXT NOT NULL CHECK (provider IN ('stripe','openpix')),\n  external_id TEXT NOT NULL,\n  pack TEXT NOT NULL,\n  credits INTEGER NOT NULL CHECK (credits > 0),\n  currency TEXT NOT NULL,\n  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),\n  status TEXT NOT NULL DEFAULT 'pending'\n    CHECK (status IN ('pending','paid','failed','cancelled','expired')),\n  paid_at TIMESTAMPTZ,\n  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),\n  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),\n  UNIQUE (provider, external_id)\n);\nCREATE INDEX IF NOT EXISTS idx_ai_credit_purchases_tenant\n  ON ai_credit_purchases(tenant_id, created_at DESC);\n\n-- V\u00eddeo gerado com cr\u00e9ditos da plataforma: reserva ligada \u00e0 m\u00eddia para\n-- debitar s\u00f3 quando o v\u00eddeo fica pronto (falha libera a reserva).\nALTER TABLE ad_media ADD COLUMN IF NOT EXISTS credit_reservation_id INTEGER\n  REFERENCES ai_credit_reservations(id) ON DELETE SET NULL;\nALTER TABLE ad_media ADD COLUMN IF NOT EXISTS credit_cost INTEGER\n  CHECK (credit_cost IS NULL OR credit_cost >= 0);\nALTER TABLE ad_media ADD COLUMN IF NOT EXISTS funding TEXT\n  CHECK (funding IS NULL OR funding IN ('byok','credits'));\n");
  await ensureAffiliatePaymentSchema();
  productSchemaReady = true;
  return true;
}

// Afiliados nos recebimentos: DDL idêntico a db/migrate-affiliate-payments.sql.
let affiliatePaymentSchemaReady = false;
async function ensureAffiliatePaymentSchema() {
  if (affiliatePaymentSchemaReady) return true;
  if (!pool) return false;
  await ensureAffiliateSchema();
  await ensurePhotoAdSchema();
  await pool.query(`-- Afiliados nos recebimentos (22/12/2026): o afiliado cadastra a própria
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
`);
  affiliatePaymentSchemaReady = true;
  return true;
}


// Histórico local de conversas (webhook + envios pela plataforma).
async function storeWhatsappMessage(instanceName, m) {
  if (!pool || !m || !m.remoteJid) return;
  await ensureWhatsappSchema();
  const cr = await query('SELECT id, tenant_id FROM whatsapp_connections WHERE instance_name=$1', [instanceName]);
  if (!cr.rows.length) return;
  await query(
    `INSERT INTO whatsapp_messages (tenant_id, connection_id, chat_jid, participant_jid, participant_name, wa_message_id, direction, body, media_type)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING`,
    [cr.rows[0].tenant_id, cr.rows[0].id, m.remoteJid, m.participant || null, m.pushName || null,
     m.id || null, m.fromMe ? 'out' : 'in', m.text || null, m.mediaType || null]);
}
function waTextOf(msg) {
  const mm = (msg && msg.message) || {};
  return mm.conversation || (mm.extendedTextMessage && mm.extendedTextMessage.text)
    || (mm.imageMessage && mm.imageMessage.caption) || (mm.videoMessage && mm.videoMessage.caption)
    || (msg && (msg.text || msg.body)) || '';
}
function waMediaTypeOf(msg) {
  const mm = (msg && msg.message) || {};
  if (mm.imageMessage) return 'image';
  if (mm.videoMessage) return 'video';
  if (mm.audioMessage) return 'audio';
  if (mm.documentMessage) return 'document';
  if (mm.stickerMessage) return 'sticker';
  return null;
}
function normalizeWaMessage(msg) {
  const key = (msg && msg.key) || {};
  return {
    id: key.id || msg.id || null,
    remoteJid: key.remoteJid || msg.remoteJid || null,
    participant: key.participant || msg.participant || null,
    fromMe: !!(key.fromMe || msg.fromMe),
    pushName: msg.pushName || null,
    text: waTextOf(msg),
    mediaType: waMediaTypeOf(msg),
    timestamp: msg.messageTimestamp || msg.timestamp || null,
  };
}
function validWaJid(jid) {
  return typeof jid === 'string' && /^[0-9]{5,20}(@s\.whatsapp\.net|@g\.us)$/.test(jid.trim());
}
function waNumberToJid(v) {
  const d = String(v || '').replace(/\D/g, '');
  return d.length >= 10 && d.length <= 15 ? d + '@s.whatsapp.net' : null;
}

// Chamada à Evolution com timeout. Erros carregam .status (HTTP) ou
// .unreachable (rede/timeout) para o chamador decidir fila vs falha.
// A mensagem é resumida e NUNCA inclui a chave.
async function evolutionRequest(method, pathName, body, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs || 15000);
  let r;
  try {
    r = await fetch(EVOLUTION_API_URL + pathName, {
      method,
      headers: { 'Content-Type': 'application/json', apikey: EVOLUTION_API_KEY },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: ctrl.signal,
    });
  } catch (e) {
    const err = new Error('Evolution API inalcançável');
    err.unreachable = true;
    throw err;
  } finally { clearTimeout(timer); }
  const text = await r.text().catch(() => '');
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
  if (!r.ok) {
    let detail = '';
    if (data) {
      const m = (data.response && data.response.message) || data.message || data.error;
      detail = Array.isArray(m) ? m.join('; ') : String(m || '');
    }
    const err = new Error(('Evolution API HTTP ' + r.status + (detail ? ': ' + detail : '')).slice(0, 300));
    err.status = r.status;
    err.evolution = true;
    throw err;
  }
  return data;
}
// Estado da Evolution -> status local. Formato esperado de
// GET /instance/connectionState/{name}: { instance: { state: 'open' } };
// parse defensivo para variações entre versões 2.x.
function mapEvolutionState(data) {
  const raw = String((data && data.instance && data.instance.state) || (data && data.state) || (data && data.connectionStatus) || '').toLowerCase();
  if (raw === 'open' || raw === 'connected') return 'connected';
  if (raw === 'connecting') return 'connecting';
  if (raw === 'close' || raw === 'closed' || raw === 'disconnected') return 'disconnected';
  return null;
}
function extractQrBase64(data) {
  const b64 = (data && data.qrcode && data.qrcode.base64) || (data && data.base64) || null;
  if (!b64 || typeof b64 !== 'string') return null;
  return b64.startsWith('data:') ? b64 : 'data:image/png;base64,' + b64;
}
function evolutionWebhookUrl() {
  return (PUBLIC_BASE_URL || 'https://multidivulgadora.com.br') + '/api/webhooks/evolution';
}
// Webhook de CONNECTION_UPDATE: melhor esforço — se falhar, a tela faz
// polling de status do mesmo jeito. Segredo vai em header próprio.
async function setEvolutionWebhook(instanceName) {
  if (!EVOLUTION_WEBHOOK_SECRET) return;
  try {
    await evolutionRequest('POST', '/webhook/set/' + encodeURIComponent(instanceName), {
      webhook: {
        enabled: true, url: evolutionWebhookUrl(), webhookByEvents: false, webhookBase64: false,
        events: ['CONNECTION_UPDATE', 'MESSAGES_UPSERT'], headers: { 'x-md-webhook-secret': EVOLUTION_WEBHOOK_SECRET },
      },
    });
  } catch (e) { console.warn('[whatsapp] webhook não configurado para', instanceName, '-', e.message); }
}
// Garante instance_name gravado e a instância criada na Evolution.
// Devolve { instanceName, qr } (qr do create, quando vem).
async function ensureEvolutionInstance(conn) {
  await ensureWhatsappSchema();
  let instanceName = conn.instance_name;
  if (!instanceName) {
    instanceName = 'md-t' + conn.tenant_id + '-c' + conn.id;
    await query('UPDATE whatsapp_connections SET instance_name=$1 WHERE id=$2', [instanceName, conn.id]);
  }
  try {
    const created = await evolutionRequest('POST', '/instance/create', {
      instanceName, integration: 'WHATSAPP-BAILEYS', qrcode: true,
    });
    await setEvolutionWebhook(instanceName);
    return { instanceName, qr: extractQrBase64(created) };
  } catch (e) {
    // Já existe (403/409 nas versões 2.x): segue para connect/status.
    if (e.status === 403 || e.status === 409) return { instanceName, qr: null };
    throw e;
  }
}
// Consulta o estado real e grava o status local. Instância inexistente
// (404) = desconectado. Evolution fora do ar propaga .unreachable.
async function refreshConnectionStatus(conn) {
  if (!conn.instance_name) return 'disconnected';
  let data;
  try {
    data = await evolutionRequest('GET', '/instance/connectionState/' + encodeURIComponent(conn.instance_name));
  } catch (e) {
    if (e.status === 404) {
      await query("UPDATE whatsapp_connections SET status='disconnected' WHERE id=$1", [conn.id]);
      return 'disconnected';
    }
    throw e;
  }
  const status = mapEvolutionState(data) || 'disconnected';
  await query('UPDATE whatsapp_connections SET status=$1 WHERE id=$2', [status, conn.id]);
  return status;
}

function validTaxId(v) {
  const d = digits(v);
  if (/^(\d)\1+$/.test(d)) return false;
  const check = (len, weights) => {
    let sum = 0;
    for (let i = 0; i < len; i++) sum += Number(d[i]) * weights(i);
    const rest = sum % 11;
    return (rest < 2 ? 0 : 11 - rest) === Number(d[len]);
  };
  if (d.length === 11) return check(9, (i) => 10 - i) && check(10, (i) => 11 - i);
  if (d.length === 14) {
    return check(12, (i) => (i < 4 ? 5 - i : 13 - i)) && check(13, (i) => (i < 5 ? 6 - i : 14 - i));
  }
  return false;
}
const BR_UFS = new Set(['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO']);
// Valida e normaliza o cliente do Pix Automático. Retorna {customer} ou
// {error}. CPF/CNPJ e endereço NÃO são persistidos por nós.
function recurringCustomer(body, fallback) {
  const c = (body && body.customer) || {};
  const a = c.address || {};
  const str = (v, max) => typeof v === 'string' ? v.trim().slice(0, max) : '';
  const name = str(c.name, 120) || fallback.name || '';
  const email = (str(c.email, 160) || fallback.email || '').toLowerCase();
  let phone = digits(c.phone || fallback.phone || '');
  if (phone.length === 10 || phone.length === 11) phone = '55' + phone;
  const taxID = digits(c.taxID || c.tax_id || '');
  const address = {
    zipcode: digits(a.zipcode || a.zip_code || a.cep || ''),
    street: str(a.street, 160), number: str(String(a.number || ''), 20),
    neighborhood: str(a.neighborhood, 100), city: str(a.city, 100),
    state: str(a.state, 2).toUpperCase(), complement: str(a.complement, 100),
  };
  if (name.length < 2) return { error: 'Informe o nome completo do pagador' };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { error: 'Informe um e-mail válido do pagador' };
  if (!/^55\d{10,11}$/.test(phone)) return { error: 'Informe o telefone/WhatsApp do pagador com DDD' };
  if (!validTaxId(taxID)) return { error: 'CPF/CNPJ inválido — confira os dígitos' };
  if (!/^\d{8}$/.test(address.zipcode)) return { error: 'CEP inválido — informe os 8 dígitos' };
  if (!address.street || !address.number || !address.neighborhood || !address.city) {
    return { error: 'Endereço incompleto — rua, número, bairro e cidade são obrigatórios no Pix recorrente' };
  }
  if (!BR_UFS.has(address.state)) return { error: 'UF inválida' };
  if (!address.complement) delete address.complement;
  return { customer: { name, taxID, email, phone, address } };
}
async function findSubscription({ correlationId, externalId, recurrencyId }) {
  await ensureSubscriptionsSchema();
  const r = await query(
    `SELECT * FROM subscriptions WHERE provider='openpix' AND (
       ($1::text IS NOT NULL AND correlation_id=$1) OR
       ($2::text IS NOT NULL AND external_id=$2) OR
       ($3::text IS NOT NULL AND recurrency_id=$3))
     ORDER BY created_at DESC LIMIT 1`,
    [correlationId || null, externalId || null, recurrencyId || null]);
  return r.rows[0] || null;
}
function nextChargeDate(period, from) {
  const d = new Date(from || Date.now());
  if (period === 'annual') d.setFullYear(d.getFullYear() + 1);
  else d.setMonth(d.getMonth() + 1);
  return d;
}
function stripeSignatureValid(rawBody, header) {
  if (!STRIPE_WEBHOOK_SECRET || !header) return false;
  const parts = Object.fromEntries(String(header).split(',').map((kv) => {
    const i = kv.indexOf('='); return [kv.slice(0, i).trim(), kv.slice(i + 1).trim()];
  }));
  const ts = Number(parts.t);
  if (!ts || Math.abs(Date.now() / 1000 - ts) > 300) return false;
  const expected = crypto.createHmac('sha256', STRIPE_WEBHOOK_SECRET)
    .update(parts.t + '.' + rawBody.toString('utf8')).digest('hex');
  const given = String(parts.v1 || '');
  return given.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}
let wooviPublicKeysCache = { keys: [], fetchedAt: 0 };
async function wooviPublicKeys() {
  // A chave pública da Woovi é publicada em endpoint aberto
  // (GET /api/v1/webhook/public-keys, sem autenticação), com cache de 1h.
  // OPENPIX_WEBHOOK_PUBLIC_KEY no .env, se definida, entra como extra.
  const keys = [];
  if (OPENPIX_WEBHOOK_PUBLIC_KEY) {
    let pem = OPENPIX_WEBHOOK_PUBLIC_KEY.trim();
    if (!pem.includes('BEGIN')) pem = Buffer.from(pem, 'base64').toString('utf8');
    keys.push(pem);
  }
  if (Date.now() - wooviPublicKeysCache.fetchedAt < 3600 * 1000 && wooviPublicKeysCache.keys.length) {
    return keys.concat(wooviPublicKeysCache.keys);
  }
  try {
    const r = await fetch(OPENPIX_API_BASE + '/api/v1/webhook/public-keys');
    if (r.ok) {
      const data = await r.json();
      const list = Array.isArray(data) ? data : (data.public_keys || data.keys || data.publicKeys || []);
      const fetched = list.map((k) => (typeof k === 'string' ? k : k.key)).filter(Boolean);
      if (fetched.length) wooviPublicKeysCache = { keys: fetched, fetchedAt: Date.now() };
    }
  } catch (e) { /* mantém cache anterior */ }
  return keys.concat(wooviPublicKeysCache.keys);
}
async function openpixSignatureValid(rawBody, req) {
  // Esquema recomendado da Woovi: RSA-SHA256 em x-webhook-signature,
  // verificado com a chave pública publicada pela Woovi (aceita qualquer
  // chave da lista, para rotação). Fallback legado: HMAC-SHA1 base64 em
  // x-openpix-signature com OPENPIX_WEBHOOK_SECRET.
  const rsaSig = req.headers['x-webhook-signature'];
  if (rsaSig) {
    for (const pem of await wooviPublicKeys()) {
      try {
        const verify = crypto.createVerify('RSA-SHA256');
        verify.update(rawBody); verify.end();
        if (verify.verify(pem, Buffer.from(String(rsaSig), 'base64'))) return true;
      } catch (e) { /* tenta a próxima chave */ }
    }
    return false;
  }
  const hmacSig = req.headers['x-openpix-signature'];
  if (OPENPIX_WEBHOOK_SECRET && hmacSig) {
    const expected = crypto.createHmac('sha1', OPENPIX_WEBHOOK_SECRET).update(rawBody).digest('base64');
    const given = String(hmacSig);
    return given.length === expected.length &&
      crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected));
  }
  return false;
}
async function qrFromBrCode(brCode) {
  // Gera o QR no nosso servidor a partir do copia-e-cola: não depende da
  // URL de imagem da Woovi, que não carrega no navegador.
  if (!brCode) return null;
  try {
    const QRCode = require('qrcode');
    return await QRCode.toDataURL(brCode, { width: 440, margin: 1 });
  } catch (e) { return null; }
}
async function qrImageDataUri(url) {
  // A URL da imagem do QR da Woovi nem sempre carrega direto no navegador
  // (host de sandbox/produção). Buscamos no servidor e embutimos em base64.
  if (!url || typeof url !== 'string') return null;
  if (url.startsWith('data:')) return url;
  try {
    const r = await fetch(url, { headers: { Authorization: OPENPIX_APP_ID } });
    if (!r.ok) return url;
    const type = r.headers.get('content-type') || 'image/png';
    if (!type.startsWith('image/')) return url;
    const buf = Buffer.from(await r.arrayBuffer());
    return 'data:' + type + ';base64,' + buf.toString('base64');
  } catch (e) { return url; }
}
const syncingConnections = new Set();
const AFFILIATE_MARKETPLACES = ['shopee', 'tiktok', 'mercado_livre', 'outro'];
function validCommissionPct(v) {
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : Number(v);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n * 100) / 100 : null;
}
// Acumulado por afiliado: venda cancelada sai de tudo. Já pago = payouts
// manuais + comissão que caiu no saldo do afiliado na divisão do pagamento
// (commission_paid_via='balance'); payout method='balance' é só o registro
// de conciliação da marcação manual e não conta duas vezes. A receber é o
// que o lojista ainda deve por fora do saldo.
const AFFILIATE_TOTALS_SQL = `
  (SELECT count(*)::int FROM affiliate_sales s WHERE s.affiliate_id=a.id AND s.status<>'cancelled') AS sales_count,
  (SELECT COALESCE(sum(s.sale_amount_cents),0)::bigint FROM affiliate_sales s WHERE s.affiliate_id=a.id AND s.status<>'cancelled') AS total_sold_cents,
  (SELECT COALESCE(sum(s.commission_cents),0)::bigint FROM affiliate_sales s WHERE s.affiliate_id=a.id AND s.status<>'cancelled') AS commission_accumulated_cents,
  (SELECT COALESCE(sum(s.commission_cents),0)::bigint FROM affiliate_sales s WHERE s.affiliate_id=a.id AND s.status='pending') AS commission_pending_cents,
  (SELECT COALESCE(sum(s.commission_cents),0)::bigint FROM affiliate_sales s WHERE s.affiliate_id=a.id AND s.status='paid' AND s.commission_paid_via='balance') AS commission_balance_cents,
  ((SELECT COALESCE(sum(p.amount_cents),0)::bigint FROM affiliate_payouts p WHERE p.affiliate_id=a.id AND p.method<>'balance')
   + (SELECT COALESCE(sum(s.commission_cents),0)::bigint FROM affiliate_sales s WHERE s.affiliate_id=a.id AND s.status='paid' AND s.commission_paid_via='balance')) AS paid_total_cents`;
function affiliateRow(row) {
  const accumulated = Number(row.commission_accumulated_cents || 0);
  const hasAccess = !!row.password_hash;
  delete row.password_hash;
  const paid = Number(row.paid_total_cents || 0);
  return Object.assign({}, row, {
    commission_pct: Number(row.commission_pct),
    sales_count: Number(row.sales_count || 0),
    total_sold_cents: Number(row.total_sold_cents || 0),
    commission_accumulated_cents: accumulated,
    commission_pending_cents: Number(row.commission_pending_cents || 0),
    commission_balance_cents: Number(row.commission_balance_cents || 0),
    paid_total_cents: paid,
    receivable_cents: Math.max(accumulated - paid, 0),
    has_access: hasAccess,
  });
}
async function uniqueSlug(client, name) {
  const base = slugify(name);
  let slug = base; let n = 0;
  for (;;) {
    const chk = await client.query('SELECT 1 FROM tenants WHERE slug=$1', [slug]);
    if (!chk.rows.length) return slug;
    n += 1; slug = base + '-' + n;
  }
}

async function findOrCreateGoogleUser(client, profile) {
  const sub = String(profile.sub || '');
  const email = String(profile.email || '').toLowerCase();
  const name = String(profile.name || email.split('@')[0] || 'Minha conta');
  const picture = profile.picture || null;
  const existing = await client.query('SELECT u.id, u.tenant_id, t.name AS tenant_name FROM users u JOIN tenants t ON t.id=u.tenant_id WHERE u.google_sub=$1', [sub]);
  if (existing.rows.length) {
    await client.query('UPDATE users SET name=$1, picture=$2, email=$3 WHERE id=$4', [name, picture, email, existing.rows[0].id]);
    return { userId: existing.rows[0].id, tenantId: existing.rows[0].tenant_id, tenantName: existing.rows[0].tenant_name };
  }
  // Conta criada pelo formulário com o mesmo e-mail: vincula o Google a ela
  // (mesmo tenant), em vez de criar outra e quebrar no UNIQUE de email.
  const byEmail = await client.query('SELECT u.id, u.tenant_id, u.google_sub, t.name AS tenant_name FROM users u JOIN tenants t ON t.id=u.tenant_id WHERE lower(u.email)=$1', [email]);
  if (byEmail.rows.length) {
    if (byEmail.rows[0].google_sub) throw new Error('Este e-mail já está vinculado a outra conta Google');
    await client.query('UPDATE users SET google_sub=$1, picture=COALESCE($2, picture) WHERE id=$3', [sub, picture, byEmail.rows[0].id]);
    return { userId: byEmail.rows[0].id, tenantId: byEmail.rows[0].tenant_id, tenantName: byEmail.rows[0].tenant_name };
  }
  const slug = await uniqueSlug(client, name);
  const tr = await client.query('INSERT INTO tenants (name, slug) VALUES ($1,$2) RETURNING id', [name, slug]);
  const tenantId = tr.rows[0].id;
  const u = await client.query("INSERT INTO users (tenant_id, google_sub, email, name, picture, role) VALUES ($1,$2,$3,$4,$5,'owner') RETURNING id", [tenantId, sub, email, name, picture]);
  await client.query('UPDATE tenants SET owner_user_id=$1 WHERE id=$2', [u.rows[0].id, tenantId]);
  return { userId: u.rows[0].id, tenantId, tenantName: name };
}
async function refBelongs(table, id, tid) {
  if (id === null || id === undefined || id === '') return true;
  if (!isInt(id)) return false;
  const r = await query(`SELECT 1 FROM ${table} WHERE id=$1 AND tenant_id=$2`, [id, tid]);
  return r.rows.length > 0;
}
// Limite do plano (servidor, não só front). Admin não é limitado.
async function checkPlanLimit(session, kind) {
  if (session.is_admin) return null;
  const plan = planOf(session.tenant.plan);
  const map = { groups: ['whatsapp_groups', plan.groups_limit, 'grupos'], connections: ['whatsapp_connections', plan.connections_limit, 'conexões de WhatsApp'], resellers: ['resellers', plan.resellers_limit, 'revendedores'] };
  const [table, limit, label] = map[kind];
  const r = await query(`SELECT count(*)::int AS n FROM ${table} WHERE tenant_id=$1`, [session.tenantId]);
  if (r.rows[0].n >= limit) {
    if (kind === 'groups' && plan.id === 'free') return 'O plano Grátis permite somente 1 grupo. Assine um plano pago para adicionar mais grupos.';
    return `Limite do plano ${plan.name} atingido: no máximo ${limit} ${label}. Faça upgrade de plano para adicionar mais.`;
  }
  return null;
}
// Regra do plano Grátis (Rodrigo, 22/12/2026): taxa Pix maior (acima),
// somente 1 grupo e sem acesso a controlar a IA dos grupos (respostas
// automáticas, moderação e posts gerados por IA). Criar anúncio manual e
// agendar continuam liberados. Master/admin nunca é travado (a sessão do
// admin já entra como plano Empresarial, e is_admin é conferido à parte).
function isFreePlanSession(session) {
  if (!session || session.is_admin) return false;
  const plan = session.tenant && session.tenant.plan;
  return !plan || plan === 'free' || !PLANS[plan];
}
const AI_GROUPS_UPGRADE_ERROR = 'A IA dos grupos — respostas automáticas, moderação e posts gerados por IA — está disponível nos planos pagos. Assine um plano para ativar.';
function sendPlanUpgrade(res, error, feature) {
  return send(res, 403, { error, code: 'plan_upgrade_required', feature });
}
function freePlanAiAdCreationBlocked(session) {
  return FREE_PLAN_AI_AD_CREATION_BLOCKED && isFreePlanSession(session);
}
// O grupo está dentro do limite do plano? Vale para agendar: quem já tem
// grupos além do limite (ex.: downgrade para o Grátis) só agenda nos
// primeiros grupos até o limite; o restante pede upgrade.
async function groupWithinPlanLimit(session, groupId) {
  if (session.is_admin) return true;
  const limit = planOf(session.tenant && session.tenant.plan).groups_limit;
  const r = await query('SELECT id FROM whatsapp_groups WHERE tenant_id=$1 ORDER BY id ASC LIMIT $2',
    [session.tenantId, limit]);
  return r.rows.some((g) => Number(g.id) === Number(groupId));
}
function groupLimitUpgradeError(session) {
  const plan = planOf(session.tenant && session.tenant.plan);
  if (plan.id === 'free') return 'O plano Grátis permite somente 1 grupo. Assine um plano pago para agendar nos demais grupos.';
  return `Seu plano ${plan.name} permite ${plan.groups_limit} grupos. Faça upgrade de plano para agendar nos demais grupos.`;
}
// Webhook não tem sessão: o plano vem do tenant dono da conexão. Tenant do
// master/admin (usuário com e-mail admin) nunca é travado.
async function tenantAiGroupsAllowed(tenantId) {
  const r = await query(
    'SELECT t.plan, EXISTS (SELECT 1 FROM users u WHERE u.tenant_id=t.id AND lower(u.email) = ANY($2::text[])) AS has_admin'
    + ' FROM tenants t WHERE t.id=$1',
    [tenantId, Array.from(ADMIN_EMAILS)]);
  if (!r.rows.length) return false;
  if (r.rows[0].has_admin) return true;
  return !!PLANS[r.rows[0].plan] && r.rows[0].plan !== 'free';
}

// ---------- IA: chamada ao provedor do cliente (BYOK) ----------
// Claude/Anthropic é o padrão (Messages API). Gemini e OpenAI-compatível
// continuam como opções pelo formato chat/completions. A chave nunca é
// logada nem incluída nas mensagens de erro.
const AI_PROVIDER_DEFAULTS = {
  anthropic: { provider: 'anthropic', model: 'claude-sonnet-5-5', base_url: 'https://api.anthropic.com/v1', label: 'Claude (Anthropic)' },
  gemini: { provider: 'gemini', model: 'gemini-2.5-flash', base_url: 'https://generativelanguage.googleapis.com/v1beta/openai', label: 'Gemini' },
  'openai-compatible': { provider: 'openai-compatible', model: 'gpt-4o-mini', base_url: 'https://api.openai.com/v1', label: 'OpenAI-compatível' },
};
function normalizeAiProvider(provider) {
  const raw = String(provider || '').trim().toLowerCase();
  if (!raw || raw === 'anthropic' || raw === 'claude') return 'anthropic';
  if (raw === 'gemini' || raw === 'google' || raw === 'google-gemini') return 'gemini';
  return 'openai-compatible'; // openai e provedores legados/customizados
}
function aiProviderDefaults(provider) {
  return AI_PROVIDER_DEFAULTS[normalizeAiProvider(provider)];
}
function normalizeAiConnection(conn) {
  const c = Object.assign({}, conn || {});
  const provider = normalizeAiProvider(c.provider);
  const defaults = AI_PROVIDER_DEFAULTS[provider];
  const model = String(c.model || '').trim();
  const baseUrl = String(c.base_url || '').trim().replace(/\/$/, '');
  const knownModels = Object.values(AI_PROVIDER_DEFAULTS).map((d) => d.model);
  const knownBases = Object.values(AI_PROVIDER_DEFAULTS).map((d) => d.base_url);
  c.provider = provider;
  // Registros antigos podem ter modelo/base padrão de outro provedor (ex.:
  // provedor trocado sem ajustar os campos). Nesse caso usa o padrão do
  // provedor escolhido; modelo/base customizados são preservados.
  c.model = !model || (model !== defaults.model && knownModels.includes(model)) ? defaults.model : model;
  c.base_url = !baseUrl || (baseUrl !== defaults.base_url && knownBases.includes(baseUrl)) ? defaults.base_url : baseUrl;
  if (c.vision_model && knownModels.includes(String(c.vision_model).trim())
      && String(c.vision_model).trim() !== defaults.model) c.vision_model = null;
  return c;
}
function aiProviderLabel(provider) {
  return aiProviderDefaults(provider).label;
}
function sanitizeProviderDetail(detail, apiKey) {
  let out = String(detail || '');
  if (apiKey) out = out.split(String(apiKey)).join('[chave ocultada]');
  return out.replace(/\s+/g, ' ').trim().slice(0, 240);
}
function aiProviderHttpError(provider, status, data, rawText, apiKey, model) {
  const label = aiProviderLabel(provider);
  const errObj = data && typeof data === 'object' ? data.error : null;
  const detailRaw = (errObj && typeof errObj === 'object' && (errObj.message || errObj.type || errObj.code))
    || (typeof errObj === 'string' ? errObj : '')
    || (data && data.message) || rawText || '';
  const detail = sanitizeProviderDetail(detailRaw, apiKey);
  const haystack = (detail + ' ' + JSON.stringify(errObj || {})).toLowerCase();
  let friendly;
  if (status === 401 || status === 403 || /invalid.*(api )?key|authentication|unauthorized|permission/.test(haystack)) {
    friendly = 'chave de API inválida ou sem permissão para este provedor';
  } else if (status === 404 || /model.*(not found|does not exist|invalid|unknown)|not_found.*model/.test(haystack)) {
    friendly = 'modelo "' + model + '" não encontrado ou indisponível nesta conta';
  } else if (status === 429) {
    friendly = 'limite de uso/cota do provedor atingido';
  } else if (status === 400) {
    friendly = 'requisição recusada pelo provedor (confira modelo e formato)';
  } else {
    friendly = 'falha no provedor';
  }
  const err = new Error(label + ': ' + friendly + ' (HTTP ' + status + ')'
    + (detail ? ' — ' + detail : ''));
  err.provider = normalizeAiProvider(provider);
  err.status = status;
  err.code = status === 401 || status === 403 ? 'ai_invalid_key'
    : status === 404 ? 'ai_model_not_found' : 'ai_provider_error';
  return err;
}
function anthropicUserContent(userText, userContent) {
  if (userContent === undefined) return String(userText || '');
  if (typeof userContent === 'string') return userContent;
  if (!Array.isArray(userContent)) return String(userText || '');
  return userContent.map((part) => {
    if (!part || typeof part !== 'object') return { type: 'text', text: String(part || '') };
    if (part.type === 'text') return { type: 'text', text: String(part.text || '') };
    if (part.type === 'image' && part.source) return part; // já no formato Anthropic
    const imageUrl = part.type === 'image_url'
      ? (typeof part.image_url === 'string' ? part.image_url : part.image_url && part.image_url.url)
      : part.url;
    if (imageUrl) {
      const dataUri = String(imageUrl).match(/^data:([^;,]+);base64,(.+)$/s);
      if (dataUri) {
        return { type: 'image', source: { type: 'base64', media_type: dataUri[1], data: dataUri[2] } };
      }
      return { type: 'image', source: { type: 'url', url: String(imageUrl) } };
    }
    return { type: 'text', text: String(part.text || '') };
  }).filter((part) => part.type !== 'text' || part.text);
}
function aiEndpoint(conn) {
  const c = normalizeAiConnection(conn);
  const base = String(c.base_url || '').replace(/\/$/, '');
  let pathName;
  if (c.provider === 'anthropic') {
    pathName = base.endsWith('/messages') ? '' : base.endsWith('/v1') ? '/messages' : '/v1/messages';
  } else {
    pathName = base.endsWith('/chat/completions') ? '' : '/chat/completions';
  }
  return new URL(base + pathName);
}
function callAiProvider(conn, apiKey, systemPrompt, userText, timeoutMs, options) {
  return new Promise((resolve, reject) => {
    const c = normalizeAiConnection(conn);
    const opts = options || {};
    const model = String(opts.model || c.model || aiProviderDefaults(c.provider).model);
    let u;
    try { u = aiEndpoint(c); }
    catch (e) { return reject(new Error(aiProviderLabel(c.provider) + ': base_url da conexão de IA inválida')); }
    const lib = u.protocol === 'http:' ? http : https;
    let payloadObj;
    let headers;
    if (c.provider === 'anthropic') {
      // Messages API: system separado, max_tokens obrigatório e sem
      // temperature (modelos atuais recusam parâmetros de amostragem).
      payloadObj = {
        model,
        max_tokens: Math.max(1, Number(opts.maxTokens || opts.max_tokens || 2048) || 2048),
        system: String(systemPrompt || ''),
        messages: [{ role: 'user', content: anthropicUserContent(userText, opts.userContent) }],
      };
      headers = {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': process.env.ANTHROPIC_VERSION || '2026-10-21',
      };
    } else {
      payloadObj = {
        model,
        messages: [{ role: 'system', content: systemPrompt },
          { role: 'user', content: opts.userContent !== undefined ? opts.userContent : userText }],
        temperature: opts.temperature === undefined ? 0.7 : opts.temperature,
      };
      if (opts.maxTokens || opts.max_tokens) payloadObj.max_tokens = Number(opts.maxTokens || opts.max_tokens);
      headers = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey };
    }
    const payload = JSON.stringify(payloadObj);
    headers['Content-Length'] = Buffer.byteLength(payload);
    const req = lib.request(u, {
      method: 'POST', headers, timeout: timeoutMs || 30000,
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const rawText = Buffer.concat(chunks).toString('utf8');
        let data;
        try { data = JSON.parse(rawText); }
        catch (e) {
          if (res.statusCode >= 400) {
            return reject(aiProviderHttpError(c.provider, res.statusCode, null, rawText, apiKey, model));
          }
          return reject(new Error(aiProviderLabel(c.provider) + ': resposta inválida do provedor de IA'));
        }
        if (res.statusCode >= 400) {
          return reject(aiProviderHttpError(c.provider, res.statusCode, data, rawText, apiKey, model));
        }
        let text = '';
        if (c.provider === 'anthropic') {
          if (data.stop_reason === 'refusal') {
            return reject(new Error('Claude (Anthropic): a solicitação foi recusada pelo modelo'));
          }
          text = Array.isArray(data.content)
            ? data.content.filter((b) => b && b.type === 'text').map((b) => b.text || '').join('\n')
            : '';
          if (!text && data.stop_reason === 'max_tokens') {
            return reject(new Error('Claude (Anthropic): resposta cortada por max_tokens antes de gerar texto'));
          }
        } else {
          const content = data && data.choices && data.choices[0]
            && data.choices[0].message && data.choices[0].message.content;
          text = Array.isArray(content)
            ? content.filter((b) => b && (b.type === 'text' || b.text)).map((b) => b.text || '').join('\n')
            : content;
        }
        if (!text || !String(text).trim()) {
          return reject(new Error(aiProviderLabel(c.provider) + ': provedor de IA não retornou texto'));
        }
        resolve(String(text).trim());
      });
    });
    req.on('timeout', () => {
      req.destroy(new Error(aiProviderLabel(c.provider) + ': tempo esgotado ao chamar o provedor de IA'));
    });
    req.on('error', (e) => {
      if (e && /tempo esgotado/i.test(e.message || '')) return reject(e);
      reject(new Error(aiProviderLabel(c.provider) + ': falha de conexão com o provedor de IA'
        + (e && e.code ? ' (' + e.code + ')' : '')));
    });
    req.write(payload);
    req.end();
  });
}
function fillPrompt(template, vars) {
  let out = String(template || '');
  for (const [k, v] of Object.entries(vars || {})) out = out.split('{{' + k + '}}').join(String(v === undefined || v === null ? '' : v));
  return out;
}
// Fallback local (os tons da home). Usado quando o tenant NÃO conectou IA.
// É um modelo fixo, não IA — a resposta sempre diz fallback:true.
function templatePost(kind, v) {
  const price = v.preco || '';
  const linkLine = v.link ? '\nGaranta o seu aqui 👇\n' + v.link : '';
  if (v.tom === 'urgent') return `🔥 ${v.produto} por apenas *${price}*${v.parcelas ? ' ' + v.parcelas : ''}.\n\nAproveite agora 👇${linkLine}`;
  if (v.tom === 'professional') return `*${v.produto}*\n\nInvestimento: ${price}${v.parcelas ? ' ' + v.parcelas : ''}\nPagamento seguro e confirmação imediata.\n\nPara adquirir, acesse o link abaixo:${linkLine}`;
  return `Oi, pessoal! 💚\n\nSeparei algo especial pra vocês: *${v.produto}* por *${price}*${v.parcelas ? ' ' + v.parcelas : ''}.\n\nÉ só tocar no link para garantir 👇${linkLine}`;
}
const PROMPT_BY_KIND = { affiliate: 'post_afiliado', shop: 'post_lojista', payment: 'mensagem_pagamento' };


// ---------- IA de grupos: posts, respostas e moderação ----------
// Tudo desligado por padrão (flags por grupo). BYOK: sem IA do cliente,
// posts usam o modelo local declarado e respostas NÃO são enviadas.
const AI_CONN_COLS = 'provider, model, vision_model, base_url, api_key_encrypted, api_key_iv, api_key_tag,'
  + ' video_provider, video_model, video_base_url, video_api_key_encrypted, video_api_key_iv, video_api_key_tag';
async function tenantAiConn(tenantId) {
  await ensurePhotoAdSchema();
  const r = await query('SELECT ' + AI_CONN_COLS + ' FROM ai_connections WHERE tenant_id=$1', [tenantId]);
  return r.rows.length ? r.rows[0] : null;
}
function decryptOrNull(enc, iv, tag) {
  if (!enc) return null;
  try { return decryptSecret(enc, iv, tag); } catch (e) { return null; }
}
async function tenantAi(tenantId) {
  const conn = await tenantAiConn(tenantId);
  if (!conn || !conn.api_key_encrypted) return null;
  const apiKey = decryptOrNull(conn.api_key_encrypted, conn.api_key_iv, conn.api_key_tag);
  return apiKey ? { conn, apiKey } : null;
}
async function catalogContext(tenantId) {
  const parts = [];
  try {
    const pr = await query('SELECT name, description, price_cents FROM products WHERE tenant_id=$1 AND active=true ORDER BY created_at DESC LIMIT 15', [tenantId]);
    for (const x of pr.rows) parts.push('- ' + x.name + ' | R$ ' + (x.price_cents / 100).toFixed(2).replace('.', ',') + (x.description ? ' | ' + String(x.description).slice(0, 160) : ''));
  } catch (e) { /* catálogo opcional */ }
  try {
    const ad = await query('SELECT title, description, price_cents, product_url FROM ad_catalog WHERE tenant_id=$1 AND active=true ORDER BY created_at DESC LIMIT 15', [tenantId]);
    for (const x of ad.rows) parts.push('- ' + x.title + ' | R$ ' + (x.price_cents / 100).toFixed(2).replace('.', ',') + (x.product_url ? ' | ' + x.product_url : '') + (x.description ? ' | ' + String(x.description).slice(0, 160) : ''));
  } catch (e) { /* idem */ }
  return parts.join('\n');
}
// ---------- Anúncio a partir de foto: visão, criativo, vídeo, split ----------
// Foto (até 8 MB) vai para a IA de visão BYOK do cliente; o criativo com
// máscara é rasterizado com sharp (1080x1080 e 1080x1920); o vídeo é gerado
// de forma assíncrona pelo provedor BYOK do cliente; o link de pagamento é
// uma cobrança Pix na conta Woovi da Multi com split para a subconta do
// lojista (decisão do Rodrigo em 17/12/2026 — sem conta Woovi do cliente).
const PHOTO_MAX_BYTES = 8 * 1024 * 1024;
const VIDEO_MAX_BYTES = 32 * 1024 * 1024;
const VIDEO_POLL_MS = Math.max(200, Number(process.env.VIDEO_POLL_MS || 15000) || 15000);
const VIDEO_TIMEOUT_MS = 30 * 60 * 1000;
// Taxa de saque cobrada do lojista (markup sobre o custo Woovi de R$ 1,00
// por saque de subconta). Sobrescrevível por tenant / por env.
const DEFAULT_WITHDRAWAL_FEE_CENTS = Math.max(0,
  Number(process.env.WITHDRAWAL_FEE_CENTS || 290) || 290);
const CREATIVE_STYLES = ['classic', 'promo', 'minimal'];
const VIDEO_PROVIDERS = ['gemini-omni', 'gemini-veo', 'openai-compatible'];

function detectImageMime(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47
    && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) return 'image/png';
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}
// Aceita photo_base64 puro ou data URI. Valida tamanho e magic bytes —
// extensão/Content-Type declarado não contam. Retorna {buffer, mime} ou {error}.
function parsePhotoInput(body) {
  let raw = body && (body.photo_base64 || body.photo_data_uri || body.photo);
  if (typeof raw !== 'string' || !raw.trim()) return { error: 'Envie a foto do produto (photo_base64)' };
  raw = raw.trim();
  const m = raw.match(/^data:([^;,]+);base64,(.*)$/s);
  if (m) raw = m[2];
  raw = raw.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(raw) || raw.length % 4 === 1) {
    return { error: 'Foto inválida: o conteúdo não é base64 válido' };
  }
  if (raw.length > Math.ceil(PHOTO_MAX_BYTES * 4 / 3) + 4) {
    return { error: 'Foto muito grande: o limite é 8 MB' };
  }
  let buffer;
  try { buffer = Buffer.from(raw, 'base64'); } catch (e) { return { error: 'Foto inválida' }; }
  if (!buffer.length) return { error: 'Foto vazia' };
  if (buffer.length > PHOTO_MAX_BYTES) return { error: 'Foto muito grande: o limite é 8 MB' };
  const mime = detectImageMime(buffer);
  if (!mime) return { error: 'Formato não aceito: envie uma foto JPEG, PNG ou WebP de verdade' };
  return { buffer, mime };
}
function mediaPublic(row) {
  if (!row) return null;
  return {
    id: row.id, public_id: row.public_id, ad_id: row.ad_id, product_id: row.product_id,
    kind: row.kind, mime_type: row.mime_type, size_bytes: Number(row.size_bytes || 0),
    width: row.width, height: row.height, duration_seconds: row.duration_seconds,
    aspect: row.aspect, style: row.style, status: row.status, provider: row.provider,
    prompt: row.prompt, error: row.error,
    credit_cost: row.credit_cost || null, funding: row.funding || null,
    url: row.status === 'ready' ? '/api/ad-media/' + row.public_id : null,
    download_url: row.status === 'ready' ? '/api/ad-media/' + row.public_id + '?download=1' : null,
    created_at: row.created_at, updated_at: row.updated_at,
  };
}
const MEDIA_COLS = 'id, public_id, tenant_id, ad_id, product_id, kind, mime_type, size_bytes, width, height, duration_seconds, aspect, style, status, provider, provider_job_id, prompt, error, credit_reservation_id, credit_cost, funding, created_at, updated_at';
async function insertMedia(fields) {
  const publicId = crypto.randomUUID();
  const r = await query(
    `INSERT INTO ad_media (public_id, tenant_id, ad_id, product_id, kind, mime_type, size_bytes, width, height, duration_seconds, aspect, style, status, provider, provider_job_id, prompt, error, data, credit_reservation_id, credit_cost, funding)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21) RETURNING ${MEDIA_COLS}`, 
    [publicId, fields.tenant_id, fields.ad_id || null, fields.product_id || null, fields.kind,
     fields.mime_type, fields.data ? fields.data.length : 0, fields.width || null, fields.height || null,
     fields.duration_seconds || null, fields.aspect || null, fields.style || null,
     fields.status || 'ready', fields.provider || null, fields.provider_job_id || null,
     fields.prompt || null, fields.error || null, fields.data || null,
     fields.credit_reservation_id || null, fields.credit_cost || null, fields.funding || null]);
  return r.rows[0];
}
async function latestAdPhoto(tenantId, adId) {
  const r = await query(
    `SELECT ${MEDIA_COLS}, data FROM ad_media WHERE tenant_id=$1 AND ad_id=$2 AND kind='photo' AND status='ready' ORDER BY created_at DESC, id DESC LIMIT 1`,
    [tenantId, adId]);
  return r.rows[0] || null;
}
async function latestReadyMedia(tenantId, adId) {
  const r = await query(
    `SELECT ${MEDIA_COLS} FROM ad_media WHERE tenant_id=$1 AND ad_id=$2 AND status='ready' AND kind IN ('creative_square','creative_story','video') ORDER BY CASE kind WHEN 'creative_square' THEN 0 WHEN 'video' THEN 1 ELSE 2 END, created_at DESC, id DESC LIMIT 1`,
    [tenantId, adId]);
  return r.rows[0] || null;
}
async function validateQueueMedia(tenantId, mediaId) {
  if (mediaId === undefined || mediaId === null || mediaId === '') return { media: null };
  if (!isInt(mediaId)) return { error: 'media_id inválido' };
  await ensurePhotoAdSchema();
  const r = await query(`SELECT ${MEDIA_COLS} FROM ad_media WHERE id=$1 AND tenant_id=$2`, [mediaId, tenantId]);
  if (!r.rows.length) return { error: 'Mídia não encontrada nesta conta' };
  if (r.rows[0].status !== 'ready') return { error: 'A mídia ainda não está pronta (status: ' + r.rows[0].status + ') — aguarde a geração terminar' };
  return { media: r.rows[0] };
}
function brlText(cents) {
  return 'R$ ' + (Number(cents || 0) / 100).toFixed(2).replace('.', ',');
}
function xmlEscape(s) {
  return String(s || '').replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
}
function wrapTitle(title, maxChars, maxLines) {
  const words = String(title || '').trim().split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const w of words) {
    if ((line + ' ' + w).trim().length > maxChars && line) { lines.push(line); line = w; }
    else line = (line + ' ' + w).trim();
    if (lines.length === maxLines) break;
  }
  if (line && lines.length < maxLines) lines.push(line);
  if (lines.length === maxLines && words.join(' ').length > lines.join(' ').length) {
    lines[maxLines - 1] = lines[maxLines - 1].slice(0, maxChars - 1) + '…';
  }
  return lines.length ? lines : ['Oferta'];
}
// Máscara visual do criativo (SVG composto sobre a foto pelo sharp).
function creativeMaskSvg({ width, height, title, priceCents, brand, cta, style }) {
  const story = height > width;
  const bandH = story ? 470 : 320;
  const bandY = height - bandH;
  const palettes = {
    classic: { band: '#101828', bandOpacity: '0.92', title: '#ffffff', price: '#ffc133', brandBg: '#101828', brand: '#ffffff', ctaBg: '#ff7a00', cta: '#ffffff' },
    promo: { band: '#ff7a00', bandOpacity: '0.96', title: '#ffffff', price: '#101828', brandBg: '#101828', brand: '#ffffff', ctaBg: '#101828', cta: '#ffc133' },
    minimal: { band: '#ffffff', bandOpacity: '0.94', title: '#101828', price: '#e05d00', brandBg: '#ffffff', brand: '#101828', ctaBg: '#101828', cta: '#ffffff' },
  };
  const c = palettes[CREATIVE_STYLES.includes(style) ? style : 'classic'];
  const lines = wrapTitle(title, 26, 2);
  const titleSize = lines.some((l) => l.length > 20) ? 58 : 66;
  const titleSvg = lines.map((l, i) =>
    `<text x="64" y="${bandY + 108 + i * (titleSize + 12)}" font-family="DejaVu Sans, Arial, sans-serif" font-size="${titleSize}" font-weight="700" fill="${c.title}">${xmlEscape(l)}</text>`).join('');
  const priceY = bandY + 108 + lines.length * (titleSize + 12) + 34;
  const priceSvg = priceCents > 0
    ? `<text x="64" y="${priceY}" font-family="DejaVu Sans, Arial, sans-serif" font-size="84" font-weight="800" fill="${c.price}">${xmlEscape(brlText(priceCents))}</text>` : '';
  const brandText = String(brand || '').trim().slice(0, 34);
  const brandW = Math.min(760, 56 + brandText.length * 25);
  const brandSvg = brandText
    ? `<rect x="48" y="48" width="${brandW}" height="76" rx="38" fill="${c.brandBg}" fill-opacity="0.88"/><text x="${48 + brandW / 2}" y="98" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-size="36" font-weight="700" fill="${c.brand}">${xmlEscape(brandText)}</text>` : '';
  const ctaText = String(cta || 'Peça pelo link').trim().slice(0, 30) || 'Peça pelo link';
  const ctaW = Math.min(640, 72 + ctaText.length * 24);
  const ctaSvg = `<rect x="${width - 64 - ctaW}" y="${height - 118}" width="${ctaW}" height="72" rx="36" fill="${c.ctaBg}"/><text x="${width - 64 - ctaW / 2}" y="${height - 70}" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-size="34" font-weight="700" fill="${c.cta}">${xmlEscape(ctaText)}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`
    + `<defs><linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000000" stop-opacity="0"/><stop offset="1" stop-color="#000000" stop-opacity="0.35"/></linearGradient></defs>`
    + `<rect x="0" y="${bandY - 160}" width="${width}" height="160" fill="url(#fade)"/>`
    + `<rect x="0" y="${bandY}" width="${width}" height="${bandH}" fill="${c.band}" fill-opacity="${c.bandOpacity}"/>`
    + brandSvg + titleSvg + priceSvg + ctaSvg + '</svg>';
}
let sharpLib = undefined;
function loadSharp() {
  if (sharpLib !== undefined) return sharpLib;
  try { sharpLib = require('sharp'); } catch (e) { sharpLib = null; }
  return sharpLib;
}
async function generateCreative({ tenantId, ad, productId, photoBuffer, format, style, cta, brand }) {
  const sharp = loadSharp();
  if (!sharp) throw new Error('Gerador de imagem indisponível no servidor (pacote sharp não instalado) — o anúncio foi salvo sem o criativo');
  const square = format !== 'story';
  const width = 1080; const height = square ? 1080 : 1920;
  const svg = creativeMaskSvg({
    width, height, title: ad.title, priceCents: ad.price_cents,
    brand, cta, style,
  });
  const out = await sharp(photoBuffer).rotate()
    .resize(width, height, { fit: 'cover', position: 'centre' })
    .composite([{ input: Buffer.from(svg) }])
    .jpeg({ quality: 86 })
    .toBuffer({ resolveWithObject: true });
  return insertMedia({
    tenant_id: tenantId, ad_id: ad.id, product_id: productId || null,
    kind: square ? 'creative_square' : 'creative_story', mime_type: 'image/jpeg',
    width, height, aspect: square ? '1:1' : '9:16',
    style: CREATIVE_STYLES.includes(style) ? style : 'classic', data: out.data,
  });
}
// --- Vídeo BYOK assíncrono ---
// Provedores: gemini-omni / gemini-veo (API Gemini, predictLongRunning) e
// openai-compatible (POST {base}/videos, polling e download em /content).
// Modelo e base são configuráveis porque disponibilidade/nomes mudam — o
// primeiro teste real precisa confirmar modelo e formato na conta do cliente.
function videoConfig(conn) {
  if (!conn || !conn.video_provider) return null;
  const provider = String(conn.video_provider).trim();
  if (!VIDEO_PROVIDERS.includes(provider)) return null;
  const mainProvider = normalizeAiProvider(conn.provider);
  const mainKeyMatchesVideo = provider.startsWith('gemini')
    ? mainProvider === 'gemini' : mainProvider === 'openai-compatible';
  const apiKey = decryptOrNull(conn.video_api_key_encrypted, conn.video_api_key_iv, conn.video_api_key_tag)
    || (mainKeyMatchesVideo
      ? decryptOrNull(conn.api_key_encrypted, conn.api_key_iv, conn.api_key_tag) : null);
  if (!apiKey) return null;
  const isGemini = provider.startsWith('gemini');
  return {
    provider, apiKey,
    model: String(conn.video_model || '').trim()
      || (provider === 'gemini-veo' ? 'veo-3.1-fast-generate-preview'
        : provider === 'gemini-omni' ? 'gemini-omni-flash-preview' : 'sora-2'),
    baseUrl: String(conn.video_base_url || '').trim().replace(/\/$/, '')
      || (isGemini ? 'https://generativelanguage.googleapis.com/v1beta' : 'https://api.openai.com/v1'),
  };
}
function defaultMotionPrompt(ad) {
  return 'Movimento suave de câmera aproximando lentamente do produto "'
    + String(ad.title || 'produto').slice(0, 120)
    + '", luz natural, fundo limpo, cores vivas, sem texto, sem pessoas, vídeo curto de anúncio para WhatsApp.';
}
async function fetchWithTimeout(url, opts, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs || 60000);
  try { return await fetch(url, Object.assign({}, opts || {}, { signal: ctrl.signal })); }
  finally { clearTimeout(timer); }
}
async function providerError(r, label) {
  const text = await r.text().catch(() => '');
  let detail = '';
  try {
    const data = JSON.parse(text);
    detail = (data.error && (data.error.message || data.error)) || data.message || '';
  } catch (e) { detail = text.slice(0, 160); }
  return new Error((label + ' retornou HTTP ' + r.status + (detail ? ': ' + String(detail).slice(0, 220) : '')).slice(0, 320));
}
async function videoCreateJob(cfg, { prompt, photoBuffer, photoMime, duration, aspect }) {
  const aspectRatio = aspect === 'square' ? '1:1' : '9:16';
  if (cfg.provider.startsWith('gemini')) {
    const r = await fetchWithTimeout(
      cfg.baseUrl + '/models/' + encodeURIComponent(cfg.model) + ':predictLongRunning', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.apiKey },
        body: JSON.stringify({
          instances: [{
            prompt,
            image: { bytesBase64Encoded: photoBuffer.toString('base64'), mimeType: photoMime },
          }],
          parameters: { aspectRatio, durationSeconds: duration },
        }),
      }, 120000);
    if (!r.ok) throw await providerError(r, 'Provedor de vídeo (Gemini)');
    const data = await r.json().catch(() => ({}));
    if (!data.name) throw new Error('Provedor de vídeo não retornou o identificador da geração');
    return String(data.name);
  }
  const r = await fetchWithTimeout(cfg.baseUrl + '/videos', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + cfg.apiKey },
    body: JSON.stringify({
      model: cfg.model, prompt, duration, aspect_ratio: aspectRatio,
      image: 'data:' + photoMime + ';base64,' + photoBuffer.toString('base64'),
    }),
  }, 120000);
  if (!r.ok) throw await providerError(r, 'Provedor de vídeo');
  const data = await r.json().catch(() => ({}));
  if (!data.id) throw new Error('Provedor de vídeo não retornou o identificador da geração');
  return String(data.id);
}
// Retorna {done:false} | {done:true, buffer, mime} | lança erro.
async function videoPollJob(cfg, jobId) {
  if (cfg.provider.startsWith('gemini')) {
    const r = await fetchWithTimeout(cfg.baseUrl + '/' + jobId.replace(/^\//, ''),
      { headers: { 'x-goog-api-key': cfg.apiKey } }, 60000);
    if (!r.ok) throw await providerError(r, 'Provedor de vídeo (Gemini)');
    const data = await r.json().catch(() => ({}));
    if (data.error) throw new Error('Geração de vídeo recusada: ' + String(data.error.message || data.error).slice(0, 220));
    if (!data.done) return { done: false };
    const resp = data.response || {};
    const samples = (resp.generateVideoResponse && resp.generateVideoResponse.generatedSamples)
      || resp.generatedSamples || resp.generated_videos || [];
    const uri = samples.length && samples[0].video && (samples[0].video.uri || samples[0].video.url);
    if (!uri) throw new Error('Vídeo gerado, mas o provedor não retornou a URL de download');
    const dl = await fetchWithTimeout(uri, { headers: { 'x-goog-api-key': cfg.apiKey } }, 180000);
    if (!dl.ok) throw await providerError(dl, 'Download do vídeo');
    return { done: true, buffer: Buffer.from(await dl.arrayBuffer()), mime: 'video/mp4' };
  }
  const r = await fetchWithTimeout(cfg.baseUrl + '/videos/' + encodeURIComponent(jobId),
    { headers: { Authorization: 'Bearer ' + cfg.apiKey } }, 60000);
  if (!r.ok) throw await providerError(r, 'Provedor de vídeo');
  const data = await r.json().catch(() => ({}));
  const status = String(data.status || '').toLowerCase();
  if (['failed', 'error', 'cancelled', 'canceled'].includes(status)) {
    throw new Error('Geração de vídeo recusada pelo provedor' + (data.error ? ': ' + String(data.error.message || data.error).slice(0, 200) : ''));
  }
  if (!['completed', 'complete', 'succeeded', 'success', 'ready', 'done'].includes(status)) return { done: false };
  const url = data.video_url || data.url || (data.output && data.output.url);
  const dl = await fetchWithTimeout(url || (cfg.baseUrl + '/videos/' + encodeURIComponent(jobId) + '/content'),
    { headers: { Authorization: 'Bearer ' + cfg.apiKey } }, 180000);
  if (!dl.ok) throw await providerError(dl, 'Download do vídeo');
  return { done: true, buffer: Buffer.from(await dl.arrayBuffer()), mime: 'video/mp4' };
}
const videoJobsRunning = new Set();
async function runVideoJob(mediaId) {
  if (videoJobsRunning.has(mediaId)) return;
  videoJobsRunning.add(mediaId);
  try {
    const started = Date.now();
    for (;;) {
      const r = await query(`SELECT ${MEDIA_COLS} FROM ad_media WHERE id=$1`, [mediaId]);
      const media = r.rows[0];
      if (!media || media.status !== 'generating') return;
      const conn = await tenantAiConn(media.tenant_id);
      const cfg = media.funding === 'credits'
        ? platformVideoConfig(media.credit_cost >= AI_CREDIT_COSTS.video_fast ? 'fast' : 'lite')
        : videoConfig(conn);
      if (!cfg) throw new Error(media.funding === 'credits'
        ? 'Vídeo por créditos não configurado: Claude não gera vídeo e a chave Gemini/Veo da plataforma (GEMINI_API_KEY) não está ligada — nenhum crédito foi debitado.'
        : 'Provedor de vídeo desconectado durante a geração — reconecte e gere novamente');
      let jobId = media.provider_job_id;
      if (!jobId) {
        const photo = await latestAdPhoto(media.tenant_id, media.ad_id);
        if (!photo || !photo.data) throw new Error('Foto original do anúncio não encontrada para gerar o vídeo');
        jobId = await videoCreateJob(cfg, {
          prompt: media.prompt || 'Vídeo curto de anúncio do produto, movimento suave de câmera.',
          photoBuffer: Buffer.from(photo.data), photoMime: photo.mime_type,
          duration: media.duration_seconds || 8,
          aspect: media.aspect === '1:1' ? 'square' : 'story',
        });
        await query('UPDATE ad_media SET provider_job_id=$1, provider=$2, updated_at=now() WHERE id=$3',
          [jobId, cfg.provider, mediaId]);
      }
      const out = await videoPollJob(cfg, jobId);
      if (out.done) {
        if (!out.buffer.length || out.buffer.length > VIDEO_MAX_BYTES) {
          throw new Error('Vídeo retornado vazio ou acima de 32 MB — não foi guardado');
        }
        await query(
          "UPDATE ad_media SET status='ready', data=$1, mime_type=$2, size_bytes=$3, error=NULL, updated_at=now() WHERE id=$4",
          [out.buffer, out.mime, out.buffer.length, mediaId]);
        // Débito só no sucesso: o vídeo ficou pronto, agora debita.
        if (media.credit_reservation_id) {
          await commitAiCredits(media.credit_reservation_id,
            'Vídeo de anúncio gerado (' + media.credit_cost + ' créditos)');
        }
        return;
      }
      if (Date.now() - started > VIDEO_TIMEOUT_MS) {
        throw new Error('Tempo esgotado aguardando o vídeo (30 min) — gere novamente');
      }
      await new Promise((resolve) => setTimeout(resolve, VIDEO_POLL_MS));
    }
  } catch (e) {
    try {
      const cur = await query('SELECT credit_reservation_id FROM ad_media WHERE id=$1', [mediaId]);
      if (cur.rows.length) await releaseAiCredits(cur.rows[0].credit_reservation_id);
      await query("UPDATE ad_media SET status='error', error=$1, updated_at=now() WHERE id=$2 AND status='generating'",
        [String(e && e.message ? e.message : e).slice(0, 500), mediaId]);
    } catch (_) { /* banco fora: status fica generating e retoma no boot */ }
  } finally { videoJobsRunning.delete(mediaId); }
}
async function resumeVideoJobs() {
  if (!pool) return;
  try {
    await ensureProductSchema();
    const r = await query("SELECT id FROM ad_media WHERE status='generating' ORDER BY created_at ASC LIMIT 50");
    for (const row of r.rows) runVideoJob(row.id).catch(() => {});
  } catch (e) { console.warn('[video] retomada de gerações falhou:', e.message); }
}
async function startVideoGeneration({ tenantId, plan, ad, productId, prompt, duration, aspect, quality, funding }) {
  await ensureProductSchema();
  const conn = await tenantAiConn(tenantId);
  const byokCfg = videoConfig(conn);
  const useCredits = funding === 'credits' || (!byokCfg && funding !== 'byok');
  let cfg = byokCfg;
  let reservation = null;
  let cost = null;
  if (useCredits) {
    const kind = quality === 'fast' ? 'video_fast' : 'video_lite';
    cost = AI_CREDIT_COSTS[kind];
    cfg = platformVideoConfig(quality === 'fast' ? 'fast' : 'lite');
    if (!cfg) {
      const err = new Error('Vídeo por créditos não configurado: Claude não gera vídeo, a chave Gemini/Veo da plataforma (GEMINI_API_KEY) não está ligada e nenhum provedor de vídeo BYOK está conectado — nenhum crédito foi debitado. Conecte sua chave de vídeo na seção IA dos grupos.');
      err.code = 'platform_ai_not_configured';
      throw err;
    }
    reservation = await reserveAiCredits(tenantId, plan || await tenantPlanId(tenantId),
      kind, 'video:' + tenantId + ':' + crypto.randomUUID());
  } else if (!cfg) {
    const err = new Error('Nenhum provedor de vídeo conectado: Claude não gera vídeo; conecte uma chave de vídeo Gemini/Veo ou compatível na seção IA dos grupos, em "Sua IA (BYOK)", ou gere com créditos se o vídeo da plataforma estiver ligado. A imagem com máscara funciona sem isso.');
    err.code = 'video_not_connected';
    throw err;
  }
  let media;
  try {
    media = await insertMedia({
      tenant_id: tenantId, ad_id: ad.id, product_id: productId || null, kind: 'video',
      mime_type: 'video/mp4', duration_seconds: duration,
      aspect: aspect === 'square' ? '1:1' : '9:16', status: 'generating',
      provider: cfg.provider, prompt,
      credit_reservation_id: reservation ? reservation.id : null,
      credit_cost: cost, funding: useCredits ? 'credits' : 'byok',
    });
  } catch (e) {
    if (reservation) await releaseAiCredits(reservation.id);
    throw e;
  }
  runVideoJob(media.id).catch(() => {});
  return media;
}
// --- Woovi/OpenPix: subconta, split, saldo e saque (conta da Multi) ---
async function wooviRequest(method, pathName, body) {
  if (!OPENPIX_APP_ID) {
    const err = new Error('Recebimentos ainda não estão ativos — nenhuma cobrança foi feita.');
    err.code = 'openpix_not_configured';
    throw err;
  }
  let r;
  try {
    r = await fetchWithTimeout(OPENPIX_API_BASE + pathName, {
      method,
      headers: { Authorization: OPENPIX_APP_ID, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    }, 30000);
  } catch (e) {
    const err = new Error('Recebimentos indisponíveis no momento — tente novamente em instantes.');
    err.code = 'woovi_unreachable';
    throw err;
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const detail = String((data && (data.error || data.message)) || '').slice(0, 220);
    const cleanDetail = detail.replace(/woovi|openpix/gi, 'recebimentos');
    const err = new Error(('Recebimentos retornou HTTP ' + r.status + (cleanDetail ? ': ' + cleanDetail : '')).slice(0, 320));
    err.status = r.status;
    err.woovi = true;
    throw err;
  }
  return data;
}
function platformFeePctFor(plan, account) {
  if (account && account.platform_fee_pct !== null && account.platform_fee_pct !== undefined) {
    return Number(account.platform_fee_pct);
  }
  return PLAN_PLATFORM_FEE_PCT[plan] !== undefined ? PLAN_PLATFORM_FEE_PCT[plan] : 10;
}
function withdrawalFeeFor(account) {
  if (account && account.withdrawal_fee_cents !== null && account.withdrawal_fee_cents !== undefined) {
    return Number(account.withdrawal_fee_cents);
  }
  return DEFAULT_WITHDRAWAL_FEE_CENTS;
}
async function paymentAccount(tenantId) {
  await ensurePhotoAdSchema();
  const r = await query('SELECT * FROM tenant_payment_accounts WHERE tenant_id=$1', [tenantId]);
  return r.rows[0] || null;
}
function validPixKey(key, type) {
  const k = String(key || '').trim();
  if (k.length < 3 || k.length > 140) return null;
  const d = digits(k);
  if (type === 'cpf' || type === 'cnpj' || (!type && (d.length === 11 || d.length === 14) && /^[\d.\-/ ]+$/.test(k))) {
    return validTaxId(d) ? { key: d, type: d.length === 11 ? 'cpf' : 'cnpj' } : null;
  }
  if (type === 'email' || (!type && k.includes('@'))) {
    return validEmail(k.toLowerCase()) ? { key: k.toLowerCase(), type: 'email' } : null;
  }
  if (type === 'phone' || (!type && /^\+?\d[\d\s()-]+$/.test(k) && d.length >= 10 && d.length <= 13)) {
    const phone = d.startsWith('55') && d.length >= 12 ? '+' + d : '+55' + d;
    return /^\+55\d{10,11}$/.test(phone) ? { key: phone, type: 'phone' } : null;
  }
  // Chave aleatória (UUID) ou formato livre aceito pela Woovi.
  return /^[A-Za-z0-9@.+\-_]+$/.test(k) ? { key: k, type: type || 'random' } : null;
}
// Cria/vincula a subconta do lojista na Woovi. A subconta é identificada
// pela chave Pix; criar de novo com a mesma chave pode responder erro de
// "já existe" — nesse caso confirmamos pelo GET e seguimos.
async function ensureSubaccount(tenantId, tenantName) {
  const account = await paymentAccount(tenantId);
  if (!account || !account.pix_key) {
    const err = new Error('Cadastre sua chave Pix em Recebimentos para gerar links de pagamento.');
    err.code = 'pix_key_missing';
    throw err;
  }
  if (account.status === 'active') return account;
  // Nome vai para a Woovi: só ASCII (acento/emoji/travessão são rejeitados).
  const name = asciiText(account.subaccount_name || tenantName, 80, 'Loja ' + tenantId);
  try {
    const data = await wooviRequest('POST', '/api/v1/subaccount', { name, pixKey: account.pix_key });
    const sub = (data && (data.subaccount || data.subAccount)) || data || {};
    const subId = String(sub.id || sub.globalID || account.pix_key);
    const r = await query(
      "UPDATE tenant_payment_accounts SET status='active', woovi_subaccount_id=$1, subaccount_name=$2, status_detail=NULL, updated_at=now() WHERE tenant_id=$3 RETURNING *",
      [subId, name, tenantId]);
    return r.rows[0];
  } catch (e) {
    if (e.woovi && (e.status === 400 || e.status === 409)) {
      try {
        await wooviRequest('GET', '/api/v1/subaccount/' + encodeURIComponent(account.pix_key));
        const r = await query(
          "UPDATE tenant_payment_accounts SET status='active', woovi_subaccount_id=$1, status_detail=NULL, updated_at=now() WHERE tenant_id=$2 RETURNING *",
          [account.pix_key, tenantId]);
        return r.rows[0];
      } catch (_) { /* cai no erro abaixo */ }
    }
    const detail = e.code === 'openpix_not_configured' ? e.message
      : e.message + ' Se a mensagem for de funcionalidade não habilitada, os recebimentos precisam ser habilitados na conta da Multi.';
    await query("UPDATE tenant_payment_accounts SET status='error', status_detail=$1, updated_at=now() WHERE tenant_id=$2",
      [detail.slice(0, 500), tenantId]).catch(() => {});
    const err = new Error(detail);
    err.code = e.code || 'subaccount_failed';
    throw err;
  }
}
async function subaccountBalanceCents(account) {
  const data = await wooviRequest('GET', '/api/v1/subaccount/' + encodeURIComponent(account.pix_key));
  const sub = (data && (data.subaccount || data.subAccount)) || data || {};
  const raw = sub.balance !== undefined ? sub.balance
    : (sub.balanceCents !== undefined ? sub.balanceCents : data.balance);
  const n = Number(raw);
  return Number.isFinite(n) ? Math.round(n) : null;
}
async function localLedger(tenantId) {
  const sales = await query(
    'SELECT COALESCE(sum(seller_amount_cents),0)::bigint AS seller, COALESCE(sum(amount_cents),0)::bigint AS gross, COALESCE(sum(platform_fee_cents),0)::bigint AS fee, count(*)::int AS n FROM product_sales WHERE tenant_id=$1',
    [tenantId]);
  const out = await query(
    "SELECT COALESCE(sum(amount_cents),0)::bigint AS total FROM tenant_withdrawals WHERE tenant_id=$1 AND status IN ('fee_debited','sent')",
    [tenantId]);
  const s = sales.rows[0];
  return {
    sales_count: Number(s.n), gross_cents: Number(s.gross),
    platform_fee_cents: Number(s.fee), seller_cents: Number(s.seller),
    withdrawn_cents: Number(out.rows[0].total),
    estimated_balance_cents: Math.max(0, Number(s.seller) - Number(out.rows[0].total)),
  };
}
// --- Recebimentos do afiliado: mesma estrutura do lojista ---
// A subconta do afiliado fica na conta da plataforma, identificada pela
// chave Pix dele. Para o afiliado é saldo/saque em Recebimentos.
async function affiliatePaymentAccount(affiliateId, tenantId) {
  await ensureAffiliatePaymentSchema();
  const r = await query(
    'SELECT * FROM affiliate_payment_accounts WHERE affiliate_id=$1 AND tenant_id=$2',
    [affiliateId, tenantId]);
  return r.rows[0] || null;
}
async function ensureAffiliateSubaccount(affiliateId, tenantId, affiliateName) {
  const account = await affiliatePaymentAccount(affiliateId, tenantId);
  if (!account || !account.pix_key) {
    const err = new Error('Cadastre sua chave Pix em Recebimentos para ativar seu saldo.');
    err.code = 'pix_key_missing';
    throw err;
  }
  if (account.status === 'active') return account;
  const name = asciiText(account.subaccount_name || affiliateName, 80, 'Afiliado ' + affiliateId);
  try {
    const data = await wooviRequest('POST', '/api/v1/subaccount', { name, pixKey: account.pix_key });
    const sub = (data && (data.subaccount || data.subAccount)) || data || {};
    const subId = String(sub.id || sub.globalID || account.pix_key);
    const r = await query(
      "UPDATE affiliate_payment_accounts SET status='active', woovi_subaccount_id=$1, subaccount_name=$2, status_detail=NULL, updated_at=now() WHERE affiliate_id=$3 AND tenant_id=$4 RETURNING *",
      [subId, name, affiliateId, tenantId]);
    return r.rows[0];
  } catch (e) {
    if (e.woovi && (e.status === 400 || e.status === 409)) {
      try {
        await wooviRequest('GET', '/api/v1/subaccount/' + encodeURIComponent(account.pix_key));
        const r = await query(
          "UPDATE affiliate_payment_accounts SET status='active', woovi_subaccount_id=$1, status_detail=NULL, updated_at=now() WHERE affiliate_id=$2 AND tenant_id=$3 RETURNING *",
          [account.pix_key, affiliateId, tenantId]);
        return r.rows[0];
      } catch (_) { /* cai no erro abaixo */ }
    }
    const detail = e.code === 'openpix_not_configured' ? e.message
      : e.message + ' Se a mensagem for de funcionalidade não habilitada, os recebimentos precisam ser habilitados na conta da Multi.';
    await query("UPDATE affiliate_payment_accounts SET status='error', status_detail=$1, updated_at=now() WHERE affiliate_id=$2 AND tenant_id=$3",
      [detail.slice(0, 500), affiliateId, tenantId]).catch(() => {});
    const err = new Error(detail);
    err.code = e.code || 'subaccount_failed';
    throw err;
  }
}
// Taxa de saque do afiliado: override dele, senão a configurada para a loja,
// senão o padrão da plataforma — a mesma taxa configurável do lojista.
async function affiliateWithdrawalFeeCents(affiliateAccount, tenantId) {
  if (affiliateAccount && affiliateAccount.withdrawal_fee_cents !== null
      && affiliateAccount.withdrawal_fee_cents !== undefined) {
    return Number(affiliateAccount.withdrawal_fee_cents);
  }
  const tenantAccount = await paymentAccount(tenantId).catch(() => null);
  return withdrawalFeeFor(tenantAccount);
}
// Estimativa local do saldo do afiliado: comissão que caiu no saldo pela
// divisão do pagamento (venda com external_order_id 'md:...') menos os
// saques já debitados/enviados. O saldo consultado no provedor, quando
// disponível, é a fonte oficial; esta estimativa é o fallback rotulado.
async function affiliateLocalLedger(affiliateId, tenantId) {
  const credited = await query(
    `SELECT COALESCE(sum(commission_cents),0)::bigint AS total, count(*)::int AS n
       FROM affiliate_sales
      WHERE affiliate_id=$1 AND tenant_id=$2 AND status='paid'
        AND commission_paid_via='balance' AND (external_order_id LIKE 'md:%' OR external_order_id LIKE 'woovi:%')`,
    [affiliateId, tenantId]);
  const out = await query(
    `SELECT COALESCE(sum(amount_cents),0)::bigint AS total FROM affiliate_withdrawals
      WHERE affiliate_id=$1 AND tenant_id=$2 AND status IN ('fee_debited','sent')`,
    [affiliateId, tenantId]);
  const creditedCents = Number(credited.rows[0].total);
  const withdrawnCents = Number(out.rows[0].total);
  return {
    credited_cents: creditedCents,
    credited_sales_count: Number(credited.rows[0].n),
    withdrawn_cents: withdrawnCents,
    estimated_balance_cents: Math.max(0, creditedCents - withdrawnCents),
  };
}
async function affiliateReceiving(affiliateId, tenantId) {
  await ensureAffiliatePaymentSchema();
  const account = await affiliatePaymentAccount(affiliateId, tenantId);
  const ledger = await affiliateLocalLedger(affiliateId, tenantId);
  let balance = null; let balanceError = null;
  if (account && account.pix_key && account.status === 'active' && OPENPIX_APP_ID) {
    try { balance = await subaccountBalanceCents(account); }
    catch (e) { balanceError = e.message; }
  }
  const withdrawals = await query(
    `SELECT id, amount_cents, fee_cents, net_cents, pix_key, status, detail, created_at, updated_at
       FROM affiliate_withdrawals WHERE affiliate_id=$1 AND tenant_id=$2
      ORDER BY created_at DESC LIMIT 30`,
    [affiliateId, tenantId]);
  return {
    configured: !!OPENPIX_APP_ID,
    account: account ? {
      pix_key: account.pix_key, pix_key_type: account.pix_key_type,
      status: account.status, status_detail: account.status_detail,
    } : null,
    withdrawal_fee_cents: await affiliateWithdrawalFeeCents(account, tenantId),
    balance_cents: balance,
    balance_error: balanceError,
    balance_source: balance !== null ? 'provider' : 'estimate',
    ledger,
    withdrawals: withdrawals.rows,
    note: account && account.status === 'active'
      ? 'Sua comissão das vendas pelo link de pagamento cai direto no seu saldo. O saque vai para a sua chave Pix cadastrada.'
      : 'Cadastre sua chave Pix para sua comissão cair direto no seu saldo e poder sacar. Sem chave ativa, a comissão segue registrada para acerto com a loja.',
  };
}
// A Woovi rejeita caractere não-ASCII em name/comment ("Emoji não é
// permitido no comentário" — travessão e acento incluídos). Todo texto
// livre enviado para ela passa por aqui: remove acento, descarta o resto.
function asciiText(text, max, fallback) {
  return String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7e]/g, '').replace(/\s+/g, ' ').trim().slice(0, max || 60)
    || fallback || 'Produto';
}
function asciiComment(text) { return asciiText(text, 60, 'Produto'); }
// Cobrança Pix do produto na conta da Multi, com split para a subconta do
// lojista. O restante (taxa da plataforma) fica na conta principal.
async function createProductPaymentLink({ tenantId, tenantName, plan, ad, product, groupNumber }) {
  const item = ad || product;
  const amount = Number(item.price_cents || 0);
  if (!Number.isInteger(amount) || amount <= 0) {
    const err = new Error('Defina um preço maior que zero no anúncio para gerar o link de pagamento.');
    err.code = 'price_missing';
    throw err;
  }
  if (!OPENPIX_APP_ID) {
    const err = new Error('Recebimentos ainda não estão ativos — nenhum link foi gerado.');
    err.code = 'openpix_not_configured';
    throw err;
  }
  await ensureAffiliatePaymentSchema();
  const account = await ensureSubaccount(tenantId, tenantName);
  const feePct = platformFeePctFor(plan, account);
  const feeCents = Math.round(amount * feePct / 100);
  // Afiliado do grupo: com chave Pix e saldo ativo, a comissão individual
  // dele entra direto na divisão (lojista + afiliado + plataforma). Sem
  // saldo ativo, a comissão segue o registro manual atual e o lojista
  // recebe a parte dele inteira para acertar por fora.
  let affiliate = null;
  let affiliateAccount = null;
  let commissionBase = null;
  let commissionCents = 0;
  if (groupNumber) {
    const af = await query(
      'SELECT * FROM affiliates WHERE tenant_id=$1 AND group_number=$2',
      [tenantId, groupNumber]);
    affiliate = af.rows[0] || null;
  }
  if (affiliate) {
    commissionBase = ad && ad.commission_base_cents !== null && ad.commission_base_cents !== undefined
      ? Number(ad.commission_base_cents) : amount;
    const pct = Number(affiliate.commission_pct || 0);
    const dueCents = Math.round(commissionBase * pct / 100);
    if (affiliate.status === 'active' && dueCents > 0) {
      const registered = await affiliatePaymentAccount(affiliate.id, tenantId);
      if (registered && registered.pix_key) {
        try {
          affiliateAccount = await ensureAffiliateSubaccount(affiliate.id, tenantId, affiliate.name);
        } catch (e) {
          // Saldo do afiliado não ativou agora: não trava a venda — a
          // comissão volta para o registro manual, como antes.
          console.error('[recebimentos] saldo do afiliado não ativou:', e.message);
          affiliateAccount = null;
        }
      }
      if (affiliateAccount && affiliateAccount.status === 'active') commissionCents = dueCents;
    }
  }
  const sellerCents = amount - feeCents - commissionCents;
  if (sellerCents <= 0) {
    throw new Error(commissionCents > 0
      ? 'A comissão do afiliado mais a taxa da plataforma passam do preço — ajuste a comissão ou o preço do produto.'
      : 'Preço muito baixo para a taxa da plataforma — aumente o preço do produto.');
  }
  const splits = [];
  if (affiliateAccount && affiliateAccount.pix_key === account.pix_key) {
    // Mesma chave para loja e afiliado: uma parte só, somada.
    splits.push({ pixKey: account.pix_key, value: sellerCents + commissionCents, splitType: 'SPLIT_SUB_ACCOUNT' });
  } else {
    splits.push({ pixKey: account.pix_key, value: sellerCents, splitType: 'SPLIT_SUB_ACCOUNT' });
    if (commissionCents > 0) {
      splits.push({ pixKey: affiliateAccount.pix_key, value: commissionCents, splitType: 'SPLIT_SUB_ACCOUNT' });
    }
  }
  const correlationID = 'md-prod-' + tenantId + '-' + crypto.randomUUID();
  let data;
  try {
    data = await wooviRequest('POST', '/api/v1/charge', {
      correlationID,
      value: amount,
      comment: asciiComment((ad ? ad.title : product.name) + ' - ' + (tenantName || 'loja')),
      // Link divulgado em grupo de WhatsApp: 7 dias para o cliente ver a
      // postagem e pagar. Depois disso a cobrança expira (webhook
      // CHARGE_EXPIRED marca 'expired') e um novo link pode ser gerado.
      expiresIn: 604800,
      splits,
    });
  } catch (e) {
    if (e.woovi) {
      e.message += ' Se a mensagem for de funcionalidade não habilitada, os recebimentos precisam ser habilitados na conta da Multi.';
    }
    throw e;
  }
  const charge = data && data.charge ? data.charge : null;
  if (!charge || !charge.paymentLinkUrl) {
    throw new Error('O link de pagamento não foi gerado — tente novamente.');
  }
  const r = await query(
    `INSERT INTO product_payment_charges (tenant_id, ad_id, product_id, correlation_id, payment_link_url, br_code, amount_cents, platform_fee_pct, platform_fee_cents, seller_amount_cents, subaccount_pix_key, group_number, affiliate_id, affiliate_commission_pct, affiliate_amount_cents, affiliate_pix_key, commission_base_cents)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING *`,
    [tenantId, ad ? ad.id : null, product ? product.id : null, correlationID,
     charge.paymentLinkUrl, charge.brCode || null, amount, feePct, feeCents, sellerCents,
     account.pix_key, groupNumber || null,
     affiliate ? affiliate.id : null,
     affiliate ? Number(affiliate.commission_pct || 0) : null,
     commissionCents,
     commissionCents > 0 ? affiliateAccount.pix_key : null,
     affiliate ? commissionBase : null]);
  if (ad) {
    await query('UPDATE ad_catalog SET payment_link_url=$1, payment_correlation_id=$2 WHERE id=$3 AND tenant_id=$4',
      [charge.paymentLinkUrl, correlationID, ad.id, tenantId]);
  }
  if (product) {
    await query('UPDATE products SET payment_link_url=$1, payment_correlation_id=$2 WHERE id=$3 AND tenant_id=$4',
      [charge.paymentLinkUrl, correlationID, product.id, tenantId]);
  }
  const row = r.rows[0];
  return {
    correlation_id: correlationID, payment_link_url: charge.paymentLinkUrl,
    br_code: charge.brCode || null, amount_cents: amount,
    platform_fee_pct: feePct, platform_fee_cents: feeCents,
    seller_amount_cents: sellerCents, status: row.status,
    affiliate_id: affiliate ? affiliate.id : null,
    affiliate_amount_cents: commissionCents,
    affiliate_commission_via: commissionCents > 0 ? 'balance' : (affiliate ? 'manual' : null),
    account: 'platform_split',
    note: 'Recebimento processado pela Multi: '
      + brlText(sellerCents) + ' para o seu saldo, '
      + (commissionCents > 0
        ? brlText(commissionCents) + ' de comissão direto no saldo do afiliado e '
        : '')
      + brlText(feeCents) + ' de taxa da plataforma (' + feePct + '%).'
      + (affiliate && commissionCents === 0
        ? ' A comissão do afiliado deste grupo segue registrada para acerto manual até ele ativar o saldo com a chave Pix dele.'
        : ''),
  };
}

// ---------- Pacote Produto: afiliado, créditos, e-mail ----------
// E-mail via SMTP nativo (sem dependência): STARTTLS na 587, TLS direto na
// 465, AUTH LOGIN quando há usuário/senha. Sem SMTP, erro honesto.
function smtpConfiguredError() {
  const err = new Error('Envio de e-mail não configurado no servidor (SMTP_HOST/SMTP_FROM) — nenhum e-mail foi enviado.');
  err.code = 'smtp_not_configured';
  return err;
}
function sendEmail({ to, subject, text }) {
  if (!smtpConfigured()) return Promise.reject(smtpConfiguredError());
  return new Promise((resolve, reject) => {
    let socket = null;
    let buffer = '';
    let stage = 'greeting';
    let settled = false;
    const fail = (e) => {
      if (settled) return; settled = true;
      try { if (socket) socket.destroy(); } catch (_) {}
      reject(e instanceof Error ? e : new Error(String(e)));
    };
    const done = () => {
      if (settled) return; settled = true;
      try { socket.end('QUIT\r\n'); } catch (_) {}
      resolve(true);
    };
    const timer = setTimeout(() => fail(new Error('Tempo esgotado ao enviar e-mail (SMTP)')), 30000);
    const finish = (fn) => (v) => { clearTimeout(timer); fn(v); };
    const onData = (chunk) => {
      buffer += chunk.toString('utf8');
      let idx;
      while ((idx = buffer.indexOf('\r\n')) >= 0) {
        const line = buffer.slice(0, idx); buffer = buffer.slice(idx + 2);
        if (/^\d{3}-/.test(line)) continue; // resposta multilinha
        const code = Number(line.slice(0, 3));
        try { step(code, line); } catch (e) { clearTimeout(timer); fail(e); return; }
        if (settled) return;
      }
    };
    const send = (line) => socket.write(line + '\r\n');
    const expect = (code, want, label) => {
      if (code !== want) throw new Error('SMTP recusou (' + label + ', código ' + code + ')');
    };
    function step(code, line) {
      if (stage === 'greeting') { expect(code, 220, 'conexão'); stage = 'ehlo'; send('EHLO multidivulgadora'); }
      else if (stage === 'ehlo') {
        expect(code, 250, 'EHLO');
        if (!SMTP_SECURE && stage !== 'ehlo2') {
          stage = 'starttls'; send('STARTTLS');
        } else if (SMTP_USER) { stage = 'auth'; send('AUTH LOGIN'); }
        else { stage = 'mail'; send('MAIL FROM:<' + SMTP_FROM + '>'); }
      } else if (stage === 'starttls') {
        expect(code, 220, 'STARTTLS');
        socket.removeListener('data', onData);
        const plain = socket;
        socket = tls.connect({ socket: plain, servername: SMTP_HOST }, () => {
          socket.on('data', onData);
          stage = 'ehlo2'; send('EHLO multidivulgadora');
        });
        socket.on('error', (e) => { clearTimeout(timer); fail(e); });
      } else if (stage === 'ehlo2') {
        expect(code, 250, 'EHLO');
        if (SMTP_USER) { stage = 'auth'; send('AUTH LOGIN'); }
        else { stage = 'mail'; send('MAIL FROM:<' + SMTP_FROM + '>'); }
      } else if (stage === 'auth') {
        expect(code, 334, 'AUTH'); stage = 'auth-user';
        send(Buffer.from(SMTP_USER).toString('base64'));
      } else if (stage === 'auth-user') {
        expect(code, 334, 'usuário SMTP'); stage = 'auth-pass';
        send(Buffer.from(SMTP_PASS).toString('base64'));
      } else if (stage === 'auth-pass') {
        expect(code, 235, 'senha SMTP'); stage = 'mail';
        send('MAIL FROM:<' + SMTP_FROM + '>');
      } else if (stage === 'mail') {
        expect(code, 250, 'MAIL FROM'); stage = 'rcpt';
        send('RCPT TO:<' + to + '>');
      } else if (stage === 'rcpt') {
        expect(code, 250, 'RCPT TO'); stage = 'data'; send('DATA');
      } else if (stage === 'data') {
        expect(code, 354, 'DATA'); stage = 'body';
        const safeSubject = String(subject || '').replace(/[\r\n]+/g, ' ').slice(0, 200);
        const body = String(text || '').replace(/\r?\n/g, '\r\n').replace(/^\./gm, '..');
        socket.write('From: ' + SMTP_FROM + '\r\nTo: ' + to + '\r\nSubject: ' + safeSubject
          + '\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n' + body + '\r\n.\r\n');
      } else if (stage === 'body') {
        expect(code, 250, 'envio'); finish(done)();
      }
    }
    const connectOpts = { host: SMTP_HOST, port: SMTP_PORT };
    socket = SMTP_SECURE
      ? tls.connect(Object.assign({ servername: SMTP_HOST }, connectOpts))
      : net.connect(connectOpts);
    socket.setTimeout(30000, () => fail(new Error('Tempo esgotado ao enviar e-mail (SMTP)')));
    socket.on('data', onData);
    socket.on('error', (e) => { clearTimeout(timer); fail(e); });
  });
}

// Tokens de uso único: só o hash fica no banco.
function tokenHash(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}
async function createAuthToken({ purpose, tenantId, userId, affiliateId, ttlMs }) {
  await ensureProductSchema();
  const token = crypto.randomBytes(32).toString('hex');
  await query(
    'INSERT INTO auth_tokens (purpose, tenant_id, user_id, affiliate_id, token_hash, expires_at) VALUES ($1,$2,$3,$4,$5,$6)',
    [purpose, tenantId || null, userId || null, affiliateId || null, tokenHash(token),
     new Date(Date.now() + ttlMs)]);
  return token;
}
async function peekAuthToken(purpose, token) {
  if (!token || typeof token !== 'string' || token.length < 32) return null;
  await ensureProductSchema();
  const r = await query(
    'SELECT * FROM auth_tokens WHERE purpose=$1 AND token_hash=$2 AND used_at IS NULL AND expires_at > now()',
    [purpose, tokenHash(token)]);
  return r.rows[0] || null;
}
async function consumeAuthToken(id) {
  const r = await query(
    'UPDATE auth_tokens SET used_at=now() WHERE id=$1 AND used_at IS NULL RETURNING id', [id]);
  return r.rows.length > 0;
}

// Sessão do afiliado (cookie próprio, separada da do lojista).
async function createAffiliateSession(affiliateId, tenantId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  await query(
    'INSERT INTO affiliate_sessions (token_hash, affiliate_id, tenant_id, expires_at) VALUES ($1,$2,$3,$4)',
    [tokenHash(token), affiliateId, tenantId, expires]);
  return token;
}
async function getAffiliateSession(req) {
  const token = parseCookies(req).affiliate_session;
  if (!token) return null;
  await ensureProductSchema();
  const r = await query(
    `SELECT a.id AS affiliate_id, a.tenant_id, a.name, a.email, a.whatsapp,
            a.commission_pct, a.status, a.group_number, a.group_label,
            a.entry_fee_amount_cents, a.entry_fee_paid_at,
            t.name AS tenant_name, t.slug AS tenant_slug,
            t.affiliate_entry_fee_enabled, t.affiliate_entry_fee_cents
       FROM affiliate_sessions s
       JOIN affiliates a ON a.id=s.affiliate_id AND a.tenant_id=s.tenant_id
       JOIN tenants t ON t.id=s.tenant_id
      WHERE s.token_hash=$1 AND s.expires_at > now()`,
    [tokenHash(token)]);
  if (!r.rows.length) return null;
  const row = r.rows[0];
  return {
    affiliateId: row.affiliate_id, tenantId: row.tenant_id,
    affiliate: row, csrf: csrfTokenFor('aff:' + token),
  };
}
function affiliateEntryFee(row) {
  const amount = row.entry_fee_amount_cents !== null && row.entry_fee_amount_cents !== undefined
    ? Number(row.entry_fee_amount_cents)
    : (row.affiliate_entry_fee_enabled ? Number(row.affiliate_entry_fee_cents || 0) : 0);
  return {
    required: amount > 0 && !row.entry_fee_paid_at,
    amount_cents: amount,
    paid_at: row.entry_fee_paid_at || null,
  };
}
async function affiliateDashboard(affiliateId, tenantId) {
  const r = await query(
    `SELECT a.*, ${AFFILIATE_TOTALS_SQL}, apa.status AS receiving_status FROM affiliates a LEFT JOIN affiliate_payment_accounts apa ON apa.affiliate_id=a.id AND apa.tenant_id=a.tenant_id WHERE a.id=$1 AND a.tenant_id=$2`,
    [affiliateId, tenantId]);
  if (!r.rows.length) return null;
  const row = r.rows[0];
  const mix = await query(
    `SELECT COALESCE(s.product_title,'') AS product_title, s.marketplace, count(*)::int AS sales_count,
            COALESCE(sum(s.sale_amount_cents),0)::bigint AS total_sold_cents,
            COALESCE(sum(s.commission_cents),0)::bigint AS commission_cents
       FROM affiliate_sales s
      WHERE s.affiliate_id=$1 AND s.tenant_id=$2 AND s.status<>'cancelled'
      GROUP BY s.product_title, s.marketplace
      ORDER BY sales_count DESC, total_sold_cents DESC`,
    [affiliateId, tenantId]);
  const sales = await query(
    `SELECT id, product_title, marketplace, sale_amount_cents, commission_pct,
            commission_cents, status, commission_paid_via, sold_at
       FROM affiliate_sales WHERE affiliate_id=$1 AND tenant_id=$2
      ORDER BY sold_at DESC, id DESC LIMIT 50`,
    [affiliateId, tenantId]);
  const payouts = await query(
    `SELECT id, amount_cents, method, note, paid_at FROM affiliate_payouts
      WHERE affiliate_id=$1 AND tenant_id=$2 ORDER BY paid_at DESC, id DESC LIMIT 50`,
    [affiliateId, tenantId]);
  const tenant = await query(
    `SELECT name, slug, affiliate_entry_fee_enabled, affiliate_entry_fee_cents
       FROM tenants WHERE id=$1`, [tenantId]);
  const t = tenant.rows[0] || {};
  const pub = affiliateRow(row);
  delete pub.password_hash;
  return {
    affiliate: pub,
    store: { name: t.name || null, slug: t.slug || null },
    entry_fee: affiliateEntryFee(Object.assign({}, row, t)),
    groups: row.group_number
      ? [{ group_number: row.group_number, group_label: row.group_label || null }]
      : [],
    product_mix: mix.rows.map((m) => Object.assign({}, m, {
      sales_count: Number(m.sales_count),
      total_sold_cents: Number(m.total_sold_cents),
      commission_cents: Number(m.commission_cents),
    })),
    sales: sales.rows.map((s) => Object.assign({}, s, {
      commission_pct: Number(s.commission_pct),
    })),
    payouts: payouts.rows,
    receiving: await affiliateReceiving(affiliateId, tenantId),
  };
}
// Cobrança da taxa de entrada: conta Woovi da Multi com split para a
// subconta do lojista (mesma taxa de plataforma do plano).
async function createAffiliateEntryCharge(affiliate, tenantName, plan) {
  const fee = affiliateEntryFee(affiliate);
  if (!fee.required) {
    const err = new Error('Nenhuma taxa de entrada pendente para este afiliado.');
    err.code = 'entry_fee_not_required';
    throw err;
  }
  if (!OPENPIX_APP_ID) {
    const err = new Error('Recebimentos ainda não estão ativos — nenhuma cobrança foi feita.');
    err.code = 'openpix_not_configured';
    throw err;
  }
  const account = await ensureSubaccount(affiliate.tenant_id, tenantName);
  const feePct = platformFeePctFor(plan, account);
  const feeCents = Math.round(fee.amount_cents * feePct / 100);
  const sellerCents = fee.amount_cents - feeCents;
  if (sellerCents <= 0) throw new Error('Taxa de entrada muito baixa para a taxa da plataforma.');
  const correlationID = 'md-aff-entry-' + affiliate.tenant_id + '-' + crypto.randomUUID();
  let data;
  try {
    data = await wooviRequest('POST', '/api/v1/charge', {
      correlationID,
      value: fee.amount_cents,
      comment: asciiComment('Taxa de entrada afiliado - ' + (tenantName || 'loja')),
      expiresIn: 3600,
      splits: [{ pixKey: account.pix_key, value: sellerCents, splitType: 'SPLIT_SUB_ACCOUNT' }],
    });
  } catch (e) {
    if (e.woovi) {
      e.message += ' Se a mensagem for de funcionalidade não habilitada, os recebimentos precisam ser habilitados na conta da Multi.';
    }
    throw e;
  }
  const charge = data && data.charge ? data.charge : null;
  if (!charge || !charge.paymentLinkUrl) {
    throw new Error('O link de pagamento não foi gerado — tente novamente.');
  }
  const r = await query(
    `INSERT INTO affiliate_entry_charges
       (tenant_id, affiliate_id, correlation_id, payment_link_url, br_code,
        amount_cents, platform_fee_pct, platform_fee_cents, seller_amount_cents, subaccount_pix_key)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [affiliate.tenant_id, affiliate.id || affiliate.affiliate_id, correlationID,
     charge.paymentLinkUrl, charge.brCode || null, fee.amount_cents, feePct,
     feeCents, sellerCents, account.pix_key]);
  return {
    charge: r.rows[0],
    payment_link_url: charge.paymentLinkUrl,
    br_code: charge.brCode || null,
    qr_code_image: await qrFromBrCode(charge.brCode) || await qrImageDataUri(charge.qrCodeImage),
    amount_cents: fee.amount_cents,
    seller_amount_cents: sellerCents,
    platform_fee_cents: feeCents,
    note: 'Taxa de entrada processada pela Multi: '
      + brlText(sellerCents) + ' para o saldo da loja. O afiliado é ativado '
      + 'automaticamente quando o Pix é confirmado.',
  };
}

// ---------- Créditos de IA por plano ----------
// Desenho aprovado (13/12/2026): imagem 5, vídeo lite 50, vídeo fast 100;
// incluídos/mês Free 25 (uma vez), Iniciante 200, Pro 500, Creators 1000,
// Empresarial 2500; pacotes 500/1500/5000 com validade de 90 dias.
// Débito só no sucesso: reserva antes, commit depois, falha libera.
// BYOK não debita crédito.
const AI_CREDIT_COSTS = { image: 5, video_lite: 50, video_fast: 100 };
const AI_INCLUDED_CREDITS = { free: 25, ini: 200, pro: 500, cre: 1000, emp: 2500 };
const AI_CREDIT_PACKS = {
  pack500: { id: 'pack500', credits: 500, brl_cents: 4990, usd_cents: 990 },
  pack1500: { id: 'pack1500', credits: 1500, brl_cents: 11990, usd_cents: 2490 },
  pack5000: { id: 'pack5000', credits: 5000, brl_cents: 34990, usd_cents: 6990 },
};
function creditPeriod(now) {
  const d = now || new Date();
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit',
  }).formatToParts(d);
  const y = parts.find((x) => x.type === 'year').value;
  const m = parts.find((x) => x.type === 'month').value;
  return y + '-' + m;
}
function periodEnd(period) {
  const [y, m] = period.split('-').map(Number);
  return new Date(Date.UTC(m === 12 ? y + 1 : y, m === 12 ? 0 : m, 1, 3, 0, 0));
}
async function creditBalanceRaw(client, tenantId) {
  const r = await client.query(
    `SELECT COALESCE(sum(remaining),0)::bigint AS total,
            COALESCE(sum(remaining) FILTER (WHERE source='included'),0)::bigint AS included,
            COALESCE(sum(remaining) FILTER (WHERE source='purchased'),0)::bigint AS purchased
       FROM ai_credit_lots
      WHERE tenant_id=$1 AND remaining > 0
        AND (expires_at IS NULL OR expires_at > now())`,
    [tenantId]);
  const res = await client.query(
    `SELECT COALESCE(sum(credits),0)::bigint AS reserved
       FROM ai_credit_reservations
      WHERE tenant_id=$1 AND status='reserved' AND expires_at > now()`,
    [tenantId]);
  const total = Number(r.rows[0].total);
  const reserved = Number(res.rows[0].reserved);
  return {
    balance: total,
    included_balance: Number(r.rows[0].included),
    purchased_balance: Number(r.rows[0].purchased),
    reserved,
    available: Math.max(0, total - reserved),
  };
}
async function grantIncludedCredits(client, tenantId, plan) {
  await client.query(
    'INSERT INTO ai_credit_accounts (tenant_id) VALUES ($1) ON CONFLICT (tenant_id) DO NOTHING',
    [tenantId]);
  const accR = await client.query(
    'SELECT * FROM ai_credit_accounts WHERE tenant_id=$1 FOR UPDATE', [tenantId]);
  const acc = accR.rows[0];
  const allowance = AI_INCLUDED_CREDITS[plan] !== undefined ? AI_INCLUDED_CREDITS[plan] : 25;
  if (plan === 'free') {
    if (!acc.free_granted) {
      const reference = 'included:free-once:' + tenantId;
      const ins = await client.query(
        `INSERT INTO ai_credit_lots (tenant_id, source, amount, remaining, period, reference, expires_at)
         VALUES ($1,'included',$2,$2,'free-once',$3,NULL)
         ON CONFLICT (reference) DO NOTHING RETURNING id`,
        [tenantId, allowance, reference]);
      await client.query(
        'UPDATE ai_credit_accounts SET free_granted=true, updated_at=now() WHERE tenant_id=$1',
        [tenantId]);
      if (ins.rows.length) {
        const bal = await creditBalanceRaw(client, tenantId);
        await client.query(
          `INSERT INTO ai_credit_ledger (tenant_id, kind, credits, balance_after, description, reference)
           VALUES ($1,'included_grant',$2,$3,$4,$5) ON CONFLICT (reference) DO NOTHING`,
          [tenantId, allowance, bal.balance,
           'Créditos incluídos do plano Free (única vez)', 'ledger:' + reference]);
      }
    }
    return;
  }
  const period = creditPeriod();
  let granted = acc.included_period === period ? Number(acc.included_granted || 0) : 0;
  if (acc.included_period !== period) {
    // Incluídos não acumulam: o lote do mês anterior expira na virada.
    await client.query(
      `UPDATE ai_credit_lots SET remaining=0
        WHERE tenant_id=$1 AND source='included' AND period IS DISTINCT FROM $2
          AND period <> 'free-once' AND remaining > 0`,
      [tenantId, period]);
  }
  if (granted < allowance) {
    const topUp = allowance - granted;
    const reference = 'included:' + period + ':' + plan + ':' + tenantId;
    const ins = await client.query(
      `INSERT INTO ai_credit_lots (tenant_id, source, amount, remaining, period, reference, expires_at)
       VALUES ($1,'included',$2,$2,$3,$4,$5)
       ON CONFLICT (reference) DO NOTHING RETURNING id`,
      [tenantId, topUp, period, reference, periodEnd(period)]);
    granted = allowance;
    if (ins.rows.length) {
      const bal = await creditBalanceRaw(client, tenantId);
      await client.query(
        `INSERT INTO ai_credit_ledger (tenant_id, kind, credits, balance_after, description, reference)
         VALUES ($1,'included_grant',$2,$3,$4,$5) ON CONFLICT (reference) DO NOTHING`,
        [tenantId, topUp, bal.balance,
         'Créditos incluídos do plano (' + period + ')', 'ledger:' + reference]);
    }
  }
  await client.query(
    'UPDATE ai_credit_accounts SET included_period=$1, included_granted=$2, updated_at=now() WHERE tenant_id=$3',
    [period, granted, tenantId]);
}
async function tenantPlanId(tenantId, sessionPlan) {
  if (sessionPlan && PLANS[sessionPlan]) return sessionPlan;
  const r = await query('SELECT plan FROM tenants WHERE id=$1', [tenantId]);
  return r.rows.length && PLANS[r.rows[0].plan] ? r.rows[0].plan : 'free';
}
async function aiCreditsStatus(tenantId, plan) {
  await ensureProductSchema();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await grantIncludedCredits(client, tenantId, plan);
    const bal = await creditBalanceRaw(client, tenantId);
    await client.query('COMMIT');
    return Object.assign({
      plan,
      included_monthly: AI_INCLUDED_CREDITS[plan],
      costs: AI_CREDIT_COSTS,
      packs: Object.values(AI_CREDIT_PACKS),
      platform_ai_configured: platformAiConfigured(),
      platform_ai_provider: PLATFORM_AI_PROVIDER,
      platform_video_configured: platformVideoConfigured(),
      byok_no_debit: true,
    }, bal);
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    throw e;
  } finally { client.release(); }
}
async function reserveAiCredits(tenantId, plan, kind, reference) {
  const cost = AI_CREDIT_COSTS[kind];
  if (!cost) throw new Error('Tipo de geração inválido para créditos');
  const isVideo = kind === 'video_lite' || kind === 'video_fast';
  if (isVideo ? !platformVideoConfigured() : !platformAiConfigured()) {
    const err = new Error(isVideo
      ? 'Vídeo por créditos não configurado: Claude não gera vídeo e a chave Gemini/Veo da plataforma (GEMINI_API_KEY) não está ligada — nenhum crédito foi debitado.'
      : 'IA da plataforma não configurada (' + platformAiLabel() + '; defina PLATFORM_AI_API_KEY/ANTHROPIC_API_KEY ou GEMINI_API_KEY) — nenhum crédito foi debitado. Conecte sua própria IA (BYOK) ou aguarde a plataforma ligar a chave.');
    err.code = 'platform_ai_not_configured';
    throw err;
  }
  await ensureProductSchema();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await grantIncludedCredits(client, tenantId, plan);
    const existing = await client.query(
      'SELECT * FROM ai_credit_reservations WHERE reference=$1 FOR UPDATE', [reference]);
    if (existing.rows.length) {
      await client.query('COMMIT');
      return existing.rows[0];
    }
    const bal = await creditBalanceRaw(client, tenantId);
    if (bal.available < cost) {
      await client.query('ROLLBACK');
      const err = new Error('Créditos de IA insuficientes: esta geração custa ' + cost
        + ' créditos e o saldo disponível é ' + bal.available
        + '. Compre um pacote ou conecte sua própria IA (BYOK).');
      err.code = 'insufficient_credits';
      err.cost = cost; err.available = bal.available;
      throw err;
    }
    const r = await client.query(
      `INSERT INTO ai_credit_reservations (tenant_id, credits, kind, reference, expires_at)
       VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [tenantId, cost, kind, reference, new Date(Date.now() + 60 * 60 * 1000)]);
    await client.query('COMMIT');
    return r.rows[0];
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    throw e;
  } finally { client.release(); }
}
async function commitAiCredits(reservationId, description) {
  if (!reservationId) return null;
  await ensureProductSchema();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const rr = await client.query(
      'SELECT * FROM ai_credit_reservations WHERE id=$1 FOR UPDATE', [reservationId]);
    if (!rr.rows.length || rr.rows[0].status !== 'reserved') {
      await client.query('COMMIT');
      return rr.rows[0] || null;
    }
    const reservation = rr.rows[0];
    let left = Number(reservation.credits);
    const lots = await client.query(
      `SELECT id, remaining FROM ai_credit_lots
        WHERE tenant_id=$1 AND remaining > 0
          AND (expires_at IS NULL OR expires_at > now())
        ORDER BY expires_at ASC NULLS LAST, id ASC FOR UPDATE`,
      [reservation.tenant_id]);
    for (const lot of lots.rows) {
      if (left <= 0) break;
      const take = Math.min(left, Number(lot.remaining));
      await client.query(
        'UPDATE ai_credit_lots SET remaining=remaining-$1 WHERE id=$2', [take, lot.id]);
      left -= take;
    }
    if (left > 0) {
      await client.query('ROLLBACK');
      const err = new Error('Saldo de créditos insuficiente para concluir o débito.');
      err.code = 'insufficient_credits';
      throw err;
    }
    await client.query(
      "UPDATE ai_credit_reservations SET status='committed', updated_at=now() WHERE id=$1",
      [reservationId]);
    const bal = await creditBalanceRaw(client, reservation.tenant_id);
    await client.query(
      `INSERT INTO ai_credit_ledger (tenant_id, kind, credits, balance_after, description, reference)
       VALUES ($1,'debit',$2,$3,$4,$5) ON CONFLICT (reference) DO NOTHING`,
      [reservation.tenant_id, -Number(reservation.credits), bal.balance,
       description || ('Geração de IA (' + reservation.kind + ')'),
       'debit:' + reservation.reference]);
    await client.query('COMMIT');
    return reservation;
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    throw e;
  } finally { client.release(); }
}
async function releaseAiCredits(reservationId) {
  if (!reservationId) return;
  try {
    await ensureProductSchema();
    await query(
      "UPDATE ai_credit_reservations SET status='released', updated_at=now() WHERE id=$1 AND status='reserved'",
      [reservationId]);
  } catch (_) { /* reserva expira sozinha */ }
}
async function creditAiPurchase(purchase) {
  await ensureProductSchema();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const cur = await client.query(
      'SELECT * FROM ai_credit_purchases WHERE id=$1 FOR UPDATE', [purchase.id]);
    if (!cur.rows.length) { await client.query('ROLLBACK'); return null; }
    const row = cur.rows[0];
    if (row.status === 'paid') { await client.query('COMMIT'); return row; }
    await client.query(
      "UPDATE ai_credit_purchases SET status='paid', paid_at=COALESCE(paid_at, now()), updated_at=now() WHERE id=$1",
      [row.id]);
    const reference = 'purchase:' + row.provider + ':' + row.external_id;
    const ins = await client.query(
      `INSERT INTO ai_credit_lots (tenant_id, source, amount, remaining, period, reference, expires_at)
       VALUES ($1,'purchased',$2,$2,NULL,$3,$4)
       ON CONFLICT (reference) DO NOTHING RETURNING id`,
      [row.tenant_id, row.credits, reference,
       new Date(Date.now() + 90 * 24 * 60 * 60 * 1000)]);
    if (ins.rows.length) {
      const bal = await creditBalanceRaw(client, row.tenant_id);
      await client.query(
        `INSERT INTO ai_credit_ledger (tenant_id, kind, credits, balance_after, description, reference)
         VALUES ($1,'purchase',$2,$3,$4,$5) ON CONFLICT (reference) DO NOTHING`,
        [row.tenant_id, row.credits, bal.balance,
         'Compra de pacote de créditos (' + row.credits + ')', 'ledger:' + reference]);
    }
    await client.query('COMMIT');
    return row;
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    throw e;
  } finally { client.release(); }
}
function platformAiConn() {
  if (!platformAiConfigured()) return null;
  return {
    conn: {
      provider: PLATFORM_AI_PROVIDER, model: PLATFORM_AI_MODEL,
      vision_model: PLATFORM_AI_VISION_MODEL, base_url: PLATFORM_AI_BASE_URL,
    },
    apiKey: PLATFORM_AI_API_KEY,
  };
}
function platformVideoConfig(quality) {
  if (!GEMINI_API_KEY) return null;
  return {
    provider: 'gemini-veo', apiKey: GEMINI_API_KEY,
    model: quality === 'fast' ? GEMINI_VIDEO_MODEL_FAST : GEMINI_VIDEO_MODEL_LITE,
    baseUrl: GEMINI_VIDEO_BASE_URL,
  };
}


const AI_GROUP_COLS = 'id, connection_id, name, group_jid, niche, member_count, ai_posts_enabled, ai_replies_enabled, ai_moderation_enabled, ai_instructions, ai_forbidden_words, ai_moderation_action, ai_reply_cooldown_minutes';
function forbiddenWords(group) {
  return String(group.ai_forbidden_words || '').split(/[,\n;]+/).map((w) => w.trim().toLowerCase()).filter(Boolean).slice(0, 100);
}
function moderationReason(group, text) {
  const low = ' ' + String(text || '').toLowerCase() + ' ';
  for (const w of forbiddenWords(group)) if (low.includes(w)) return 'palavra proibida: ' + w;
  if (/(https?:\/\/|www\.|chat\.whatsapp\.com|wa\.me\/|t\.me\/|bit\.ly\/)/i.test(text)) return 'link externo';
  return null;
}
function looksLikeQuestion(text) {
  const t = String(text || '').trim().toLowerCase();
  if (!t) return false;
  if (t.includes('?')) return true;
  return /^(quanto|qual|quais|como|onde|quando|quem|tem |vocês|voce|vc |preço|preco|valor|entrega|frete|estoque|dispon)/.test(t)
    || /\b(quanto custa|qual o preço|qual o preco|tem estoque|faz entrega|aceita pix|como compro|onde compro)\b/.test(t);
}
function extractEvolutionMessages(body) {
  const data = body && body.data !== undefined ? body.data : body;
  const list = Array.isArray(data) ? data : (data && Array.isArray(data.messages) ? data.messages : [data]);
  const out = [];
  for (const m of list) {
    if (!m || typeof m !== 'object') continue;
    const key = m.key || {};
    const msg = m.message || {};
    const ext = msg.extendedTextMessage || {};
    const ctx = ext.contextInfo || msg.contextInfo || {};
    const text = msg.conversation || ext.text || (msg.imageMessage && msg.imageMessage.caption)
      || (msg.videoMessage && msg.videoMessage.caption) || (msg.documentMessage && msg.documentMessage.caption) || '';
    out.push({
      remoteJid: String(key.remoteJid || m.remoteJid || ''),
      participant: String(key.participant || m.participant || ''),
      fromMe: !!(key.fromMe || m.fromMe),
      id: String(key.id || m.id || ''),
      text: String(text || '').slice(0, 4000),
      pushName: String(m.pushName || '').slice(0, 120),
      mentioned: Array.isArray(ctx.mentionedJid) ? ctx.mentionedJid.map(String) : [],
    });
  }
  return out;
}
async function isGroupAdmin(instanceName, groupJid, participant) {
  // Melhor esforço: formato de participantes varia entre builds 2.x.
  // Sem confirmação, retorna false (a ação configurada segue).
  try {
    const data = await evolutionRequest('GET', '/group/participants/' + encodeURIComponent(instanceName)
      + '?groupJid=' + encodeURIComponent(groupJid), undefined, 10000);
    const list = Array.isArray(data) ? data : (data && (data.participants || data.response) || []);
    const who = String(participant).split('@')[0];
    for (const p of (Array.isArray(list) ? list : [])) {
      const jid = String(p.id || p.jid || p.participant || '');
      if (jid.split('@')[0] === who && (p.admin || p.isAdmin || p.role === 'admin' || p.role === 'superadmin')) return true;
    }
  } catch (e) { /* sem informação de admin */ }
  return false;
}
async function moderateMessage(conn, group, msg, messageRowId, reason) {
  let action = group.ai_moderation_action || 'flag';
  let detail = '';
  const own = digits(conn.phone || '');
  if (own && msg.participant.split('@')[0].endsWith(own)) action = 'skipped_admin';
  else if (action !== 'flag' && await isGroupAdmin(conn.instance_name, msg.remoteJid, msg.participant)) {
    action = 'skipped_admin'; detail = 'participante é admin do grupo';
  } else if (action === 'delete') {
    try {
      await evolutionRequest('DELETE', '/chat/deleteMessageForEveryone/' + encodeURIComponent(conn.instance_name),
        { id: msg.id, remoteJid: msg.remoteJid, fromMe: false, participant: msg.participant });
    } catch (e) { detail = e.message; action = 'failed'; }
  } else if (action === 'remove') {
    const body = { groupJid: msg.remoteJid, action: 'remove', participants: [msg.participant] };
    try {
      await evolutionRequest('POST', '/group/updateParticipant/' + encodeURIComponent(conn.instance_name), body);
    } catch (e) {
      if (e.status === 404 || e.status === 405) {
        try { await evolutionRequest('PUT', '/group/updateParticipant/' + encodeURIComponent(conn.instance_name), body); }
        catch (e2) { detail = e2.message; action = 'failed'; }
      } else { detail = e.message; action = 'failed'; }
    }
  }
  await query('INSERT INTO moderation_events (tenant_id, connection_id, group_id, group_message_id, participant_jid, reason, action, detail) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
    [conn.tenant_id, conn.id, group.id, messageRowId, msg.participant, reason, action, detail || null]);
  return action;
}
async function processGroupMessage(instanceName, msg) {
  if (!msg.remoteJid.endsWith('@g.us') || msg.fromMe || !msg.text.trim()) return;
  await ensureWhatsappSchema();
  const cr = await query('SELECT * FROM whatsapp_connections WHERE instance_name=$1', [instanceName]);
  if (!cr.rows.length) return;
  const conn = cr.rows[0];
  const gr = await query('SELECT ' + AI_GROUP_COLS + ' FROM whatsapp_groups WHERE tenant_id=$1 AND group_jid=$2', [conn.tenant_id, msg.remoteJid]);
  if (!gr.rows.length) return;
  const group = gr.rows[0];
  if (!group.ai_replies_enabled && !group.ai_moderation_enabled) return; // desligado: nem registra
  if (!(await tenantAiGroupsAllowed(conn.tenant_id))) return; // Grátis: IA dos grupos não responde nem modera
  const ins = await query(
    'INSERT INTO group_messages (tenant_id, connection_id, group_id, group_jid, participant_jid, participant_name, wa_message_id, direction, body, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT DO NOTHING RETURNING id',
    [conn.tenant_id, conn.id, group.id, msg.remoteJid, msg.participant, msg.pushName || null, msg.id || null, 'in', msg.text, 'received']);
  if (!ins.rows.length) return; // duplicado (webhook repetido)
  const messageRowId = ins.rows[0].id;

  // Moderação primeiro.
  if (group.ai_moderation_enabled) {
    let reason = moderationReason(group, msg.text);
    if (!reason) {
      const rep = await query(
        "SELECT count(*)::int AS n FROM group_messages WHERE group_id=$1 AND participant_jid=$2 AND direction='in' AND body=$3 AND created_at > now() - interval '10 minutes'",
        [group.id, msg.participant, msg.text]);
      if (rep.rows[0].n >= 3) reason = 'spam repetido';
    }
    if (reason) {
      const action = await moderateMessage(conn, group, msg, messageRowId, reason);
      await query('UPDATE group_messages SET status=$1 WHERE id=$2', ['moderated_' + action, messageRowId]);
      return;
    }
  }

  // Respostas: só pergunta ou menção, com limites e IA do cliente.
  if (!group.ai_replies_enabled) return;
  const own = digits(conn.phone || '');
  const mentioned = msg.mentioned.some((j) => own && j.split('@')[0].endsWith(own))
    || (own && msg.text.includes(own));
  if (!mentioned && !looksLikeQuestion(msg.text)) {
    await query("UPDATE group_messages SET status='ignored' WHERE id=$1", [messageRowId]);
    return;
  }
  const cooldown = Math.max(1, Number(group.ai_reply_cooldown_minutes) || 5);
  const last = await query(
    "SELECT created_at FROM group_messages WHERE group_id=$1 AND direction='out' ORDER BY created_at DESC LIMIT 1", [group.id]);
  if (last.rows.length && Date.now() - new Date(last.rows[0].created_at).getTime() < cooldown * 60000) {
    await query("UPDATE group_messages SET status='cooldown' WHERE id=$1", [messageRowId]);
    return;
  }
  const dailyLimit = Math.max(0, Number(conn.ai_daily_reply_limit ?? 100));
  const today = await query(
    "SELECT count(*)::int AS n FROM group_messages WHERE connection_id=$1 AND direction='out' AND created_at >= date_trunc('day', now())", [conn.id]);
  if (today.rows[0].n >= dailyLimit) {
    await query("UPDATE group_messages SET status='daily_limit' WHERE id=$1", [messageRowId]);
    return;
  }
  const ai = await tenantAi(conn.tenant_id);
  if (!ai) {
    await query("UPDATE group_messages SET status='no_ai' WHERE id=$1", [messageRowId]);
    return; // sem IA configurada, nenhuma resposta falsa
  }
  const tenant = await query('SELECT name FROM tenants WHERE id=$1', [conn.tenant_id]);
  const catalog = await catalogContext(conn.tenant_id);
  const system = 'Você atende clientes no grupo de WhatsApp da loja "' + (tenant.rows[0] ? tenant.rows[0].name : '')
    + '" (grupo: ' + group.name + (group.niche ? ', nicho: ' + group.niche : '') + '). '
    + 'Responda SOMENTE com JSON válido: {"should_reply": true/false, "reply": "texto curto e cordial em português"}. '
    + 'should_reply=false se a mensagem não for pergunta sobre produtos, preços, entrega ou a loja, ou se você não souber responder com os dados abaixo. '
    + 'Nunca invente preço, estoque ou prazo fora do catálogo. Sem promessas. Máximo de 3 frases.'
    + (group.ai_instructions ? ' Instruções do lojista: ' + String(group.ai_instructions).slice(0, 1000) : '');
  let parsed = null;
  try {
    const out = await callAiProvider(ai.conn, ai.apiKey, system,
      'Catálogo:\n' + (catalog || '(vazio)') + '\n\nMensagem de ' + (msg.pushName || 'participante') + ': ' + msg.text, 30000);
    const m = out.match(/\{[\s\S]*\}/);
    parsed = m ? JSON.parse(m[0]) : null;
  } catch (e) {
    console.error('[ia-grupos] falha na IA do cliente:', e.message);
    await query("UPDATE group_messages SET status='ai_error' WHERE id=$1", [messageRowId]);
    return;
  }
  if (!parsed || !parsed.should_reply || !String(parsed.reply || '').trim()) {
    await query("UPDATE group_messages SET status='ignored' WHERE id=$1", [messageRowId]);
    return;
  }
  const reply = String(parsed.reply).trim().slice(0, 1500);
  const delayMs = process.env.AI_REPLY_DELAY_MS !== undefined
    ? Number(process.env.AI_REPLY_DELAY_MS) || 0
    : 8000 + Math.floor(Math.random() * 17000); // delay humano 8–25s
  if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
  await evolutionRequest('POST', '/message/sendText/' + encodeURIComponent(conn.instance_name),
    { number: msg.remoteJid, text: reply });
  await query(
    'INSERT INTO group_messages (tenant_id, connection_id, group_id, group_jid, participant_jid, direction, body, status, reply_to_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [conn.tenant_id, conn.id, group.id, msg.remoteJid, msg.participant, 'out', reply, 'sent', messageRowId]);
  await query("UPDATE group_messages SET status='replied' WHERE id=$1", [messageRowId]);
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;
  const method = req.method;
  const ip = clientIp(req);
  if (p.startsWith('/auth/') && rateLimited(req, res, 'auth:' + ip, 10, 60 * 1000)) return;
  if (p === '/api/leads' && method === 'POST' && rateLimited(req, res, 'leads:' + ip, 10, 60 * 1000)) return;
  if ((p === '/api/auth/register' || p === '/api/auth/login' || p === '/api/auth/forgot-password' || p === '/api/auth/reset-password' || p === '/api/affiliate-auth/login' || p === '/api/affiliate-auth/accept-invite') && method === 'POST' && rateLimited(req, res, 'auth:' + ip, 10, 60 * 1000)) return;

  // --- Saúde (pública, funciona sem banco) ---
  if (p === '/api/health' && method === 'GET') {
    let db = 'sem banco';
    if (pool) { try { await pool.query('SELECT 1'); db = 'ok'; } catch (e) { console.error('[health] falha no banco:', e && e.message ? e.message : e); db = 'erro'; } }
    return send(res, 200, { status: 'ok', app: 'multidivulgadora', db, time: new Date().toISOString() });
  }
  // --- Planos (públicos, funcionam sem banco) ---
  if (p === '/api/plans' && method === 'GET') {
    const period = ['annual', 'a'].includes(url.searchParams.get('period')) ? 'annual' : 'monthly';
    const langParam = String(url.searchParams.get('lang') || '').slice(0, 2).toLowerCase();
    const region = regionOf(req, ['pt', 'en', 'es'].includes(langParam) ? langParam : null);
    const usd = region.currency === 'USD';
    const plans = Object.values(PLANS).map((pl) => {
      const monthlyFull = usd ? (PLAN_PRICES_USD[pl.id] || 0) : pl.price_monthly;
      const monthly = period === 'annual' ? Math.round(monthlyFull * 0.8 * 100) / 100 : monthlyFull;
      return {
        id: pl.id,
        name: (PLAN_NAMES_I18N[region.lang] && PLAN_NAMES_I18N[region.lang][pl.id]) || pl.name,
        price_monthly: monthly, price_monthly_full: monthlyFull,
        currency: region.currency, billing_period: period,
        annual_discount_pct: pl.annual_discount_pct, guarantee_days: pl.guarantee_days,
        groups_limit: pl.groups_limit, connections_limit: pl.connections_limit, resellers_limit: pl.resellers_limit,
        platform_fee_pct: PLAN_PLATFORM_FEE_PCT[pl.id], ai_groups_allowed: pl.id !== 'free',
        features: pl.features.map((f) => (FEATURES_I18N[region.lang] || {})[f] || f), popular: !!pl.popular, from_price: !!pl.from_price,
        annual_total: monthlyFull ? Math.round(monthlyFull * 0.8 * 12 * 100) / 100 : 0,
      };
    });
    return send(res, 200, { plans, brand: region.brand, lang: region.lang, currency: region.currency, checkout_connected: checkoutConfigured() });
  }
  // --- Lead da home (público, sem sessão) ---
  if (p === '/api/leads' && method === 'POST') {
    if (!requireDb(res)) return;
    try {
      const body = await readJson(req);
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const wa = digits(body.whatsapp);
      if (name.length < 2 || name.length > 120) return send(res, 400, { error: 'Informe o nome completo' });
      if (!validEmail(email)) return send(res, 400, { error: 'Informe um e-mail válido' });
      if (wa.length < 10 || wa.length > 11) return send(res, 400, { error: 'Informe o WhatsApp com DDD (10 ou 11 dígitos)' });
      await query('INSERT INTO leads (name, email, whatsapp, source) VALUES ($1,$2,$3,$4)', [name, email, wa, typeof body.source === 'string' ? body.source.slice(0, 32) : 'home']);
      return send(res, 201, { ok: true });
    } catch (e) { return serverError(res, e); }
  }
  // --- Login com Google ---
  if (p === '/auth/google' && method === 'GET') {
    if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET) return send(res, 503, 'Login com Google não configurado — defina GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET no .env', 'text');
    const state = signState();
    const authUrl = 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
      client_id: GOOGLE_CLIENT_ID, redirect_uri: GOOGLE_REDIRECT_URI, response_type: 'code',
      scope: 'openid email profile', access_type: 'online', prompt: 'select_account', state,
    }).toString();
    res.writeHead(302, { Location: authUrl, 'Set-Cookie': cookieHeader('oauth_state', state, req, 600, '/auth/google/callback') });
    return res.end();
  }
  if (p === '/auth/google/callback' && method === 'GET') {
    try {
      const code = url.searchParams.get('code');
      const state = url.searchParams.get('state');
      const stateCookie = parseCookies(req).oauth_state;
      if (!code) return send(res, 400, 'Login cancelado ou código ausente', 'text');
      if (!state || !stateCookie || state !== stateCookie || !verifyState(state)) return send(res, 400, 'State inválido — tente entrar novamente', 'text');
      if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET) return send(res, 503, 'Login com Google não configurado', 'text');
      if (!pool) return send(res, 503, 'Banco de dados não configurado (DATABASE_URL)', 'text');
      if (!(await authReady())) return send(res, 503, 'Auth/multi-tenant não instalado no banco — rode db/init.sql', 'text');
      const tokens = await httpsJson('https://oauth2.googleapis.com/token', {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ code, client_id: GOOGLE_CLIENT_ID, client_secret: GOOGLE_CLIENT_SECRET, redirect_uri: GOOGLE_REDIRECT_URI, grant_type: 'authorization_code' }).toString(),
      });
      if (!tokens.access_token) return send(res, 500, 'Google não retornou access_token', 'text');
      const profile = await httpsJson('https://www.googleapis.com/oauth2/v3/userinfo', { headers: { Authorization: 'Bearer ' + tokens.access_token } });
      if (!profile.sub || !profile.email) return send(res, 500, 'Google não retornou perfil (sub/email)', 'text');
      await ensurePasswordColumn();
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const who = await findOrCreateGoogleUser(client, profile);
        const sess = await createSession(client, who.userId, who.tenantId);
        await client.query('COMMIT');
        res.writeHead(302, {
          Location: '/app.html',
          'Set-Cookie': [
            cookieHeader('session', sess.token, req, SESSION_DAYS * 24 * 60 * 60, '/'),
            cookieHeader('oauth_state', '', req, 0, '/auth/google/callback'),
          ],
        });
        return res.end();
      } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
    } catch (e) { console.error('[auth] falha no login com Google:', e && e.message ? e.message : e); return send(res, 500, 'Falha no login com Google — tente novamente', 'text'); }
  }

  // --- Cadastro por formulário (principal): cria tenant + owner ---
  if (p === '/api/auth/register' && method === 'POST') {
    if (!requireDb(res)) return;
    try {
      if (!(await authReady())) return send(res, 503, { error: 'Auth/multi-tenant não instalado no banco — rode db/init.sql' });
      const body = await readJson(req, 256 * 1024);
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const wa = digits(body.whatsapp);
      const password = typeof body.password === 'string' ? body.password : '';
      if (name.length < 2 || name.length > 120) return send(res, 400, { error: 'Informe o nome completo' });
      if (!validEmail(email)) return send(res, 400, { error: 'Informe um e-mail válido' });
      if (wa.length < 10 || wa.length > 11) return send(res, 400, { error: 'Informe o WhatsApp com DDD (10 ou 11 dígitos)' });
      if (password.length < 8 || password.length > 200) return send(res, 400, { error: 'A senha precisa ter pelo menos 8 caracteres' });
      await ensurePasswordColumn();
      const passwordHash = await hashPassword(password);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const dup = await client.query('SELECT 1 FROM users WHERE lower(email)=$1', [email]);
        if (dup.rows.length) { await client.query('ROLLBACK'); return send(res, 409, { error: 'Este e-mail já tem conta — faça login para entrar' }); }
        const slug = await uniqueSlug(client, name);
        const tr = await client.query('INSERT INTO tenants (name, slug) VALUES ($1,$2) RETURNING id', [name, slug]);
        const tenantId = tr.rows[0].id;
        const u = await client.query("INSERT INTO users (tenant_id, email, name, phone, password_hash, role) VALUES ($1,$2,$3,$4,$5,'owner') RETURNING id", [tenantId, email, name, wa, passwordHash]);
        await client.query('UPDATE tenants SET owner_user_id=$1 WHERE id=$2', [u.rows[0].id, tenantId]);
        const sess = await createSession(client, u.rows[0].id, tenantId);
        await client.query('COMMIT');
        res.writeHead(201, { 'Content-Type': 'application/json; charset=utf-8', 'Set-Cookie': cookieHeader('session', sess.token, req, SESSION_DAYS * 24 * 60 * 60, '/') });
        return res.end(JSON.stringify({ ok: true, redirect: '/app.html' }));
      } catch (e) {
        try { await client.query('ROLLBACK'); } catch (_) {}
        if (e && e.code === '23505') return send(res, 409, { error: 'Este e-mail já tem conta — faça login para entrar' });
        throw e;
      } finally { client.release(); }
    } catch (e) { return serverError(res, e); }
  }
  // --- Login por e-mail + senha ---
  if (p === '/api/auth/login' && method === 'POST') {
    if (!requireDb(res)) return;
    try {
      if (!(await authReady())) return send(res, 503, { error: 'Auth/multi-tenant não instalado no banco — rode db/init.sql' });
      const body = await readJson(req, 256 * 1024);
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const password = typeof body.password === 'string' ? body.password : '';
      if (!validEmail(email) || !password) return send(res, 400, { error: 'Informe e-mail e senha' });
      await ensurePasswordColumn();
      const r = await query('SELECT id, tenant_id, password_hash FROM users WHERE lower(email)=$1', [email]);
      if (!r.rows.length) return send(res, 401, { error: 'E-mail ou senha incorretos' });
      if (!r.rows[0].password_hash) return send(res, 401, { error: 'Esta conta entra com o Google — use o botão "Entrar com o Google"' });
      if (!(await verifyPassword(password, r.rows[0].password_hash))) return send(res, 401, { error: 'E-mail ou senha incorretos' });
      const sess = await createSession(pool, r.rows[0].id, r.rows[0].tenant_id);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Set-Cookie': cookieHeader('session', sess.token, req, SESSION_DAYS * 24 * 60 * 60, '/') });
      return res.end(JSON.stringify({ ok: true, redirect: '/app.html' }));
    } catch (e) { return serverError(res, e); }
  }
  if (p === '/api/auth/me' && method === 'GET') {
    if (!pool) return send(res, 503, { error: 'Banco de dados não configurado (DATABASE_URL)' });
    if (!(await authReady())) return send(res, 503, { error: 'Auth/multi-tenant não instalado no banco — rode db/init.sql' });
    const s = await getSession(req);
    if (!s) return send(res, 401, { error: 'Não autenticado' });
    return send(res, 200, { user: s.user, tenant: s.tenant, role: s.role, is_admin: s.is_admin, needs_profile_completion: s.needs_profile_completion === true, csrf_token: s.csrf, plan_limits: planOf(s.tenant.plan) });
  }
  if (p === '/api/auth/logout' && method === 'POST') {
    try {
      const token = parseCookies(req).session;
      if (token && pool && (await authReady())) {
        await query('DELETE FROM sessions WHERE token_hash=$1', [crypto.createHash('sha256').update(token).digest('hex')]);
      }
    } catch (e) { /* logout é idempotente */ }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Set-Cookie': cookieHeader('session', '', req, 0, '/') });
    return res.end(JSON.stringify({ logged_out: true }));
  }
  // --- Config pública de autenticação (botão Google só quando ligado) ---
  if (p === '/api/auth/config' && method === 'GET') {
    return send(res, 200, {
      google_configured: googleConfigured(),
      email_configured: smtpConfigured(),
      password_login: true,
    });
  }
  // --- Recuperação de senha: token de uso único, validade de 1 hora ---
  // Sem SMTP: erro honesto, nenhum token é criado nem exposto. Com SMTP,
  // a resposta é sempre a mesma (não revela se o e-mail existe).
  if (p === '/api/auth/forgot-password' && method === 'POST') {
    if (!requireDb(res)) return;
    try {
      if (!smtpConfigured()) {
        return send(res, 503, {
          error: 'Recuperação de senha por e-mail ainda não configurada no servidor (SMTP) — nenhum e-mail foi enviado. Fale com o suporte da Multi.',
          code: 'smtp_not_configured',
        });
      }
      const body = await readJson(req, 256 * 1024);
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      if (!validEmail(email)) return send(res, 400, { error: 'Informe um e-mail válido' });
      await ensurePasswordColumn();
      const r = await query('SELECT id, tenant_id, name FROM users WHERE lower(email)=$1', [email]);
      if (r.rows.length) {
        const user = r.rows[0];
        const token = await createAuthToken({
          purpose: 'password_reset', tenantId: user.tenant_id, userId: user.id,
          ttlMs: 60 * 60 * 1000,
        });
        const link = publicBaseUrl(req) + '/login.html?reset_token=' + token;
        try {
          await sendEmail({
            to: email,
            subject: 'Redefinir sua senha — Multi Divulgadora',
            text: 'Olá' + (user.name ? ', ' + user.name : '') + '!\n\n'
              + 'Recebemos um pedido para redefinir a senha da sua conta.\n'
              + 'Abra o link abaixo em até 1 hora e escolha uma nova senha:\n\n'
              + link + '\n\nSe não foi você, ignore este e-mail — sua senha continua a mesma.',
          });
        } catch (e) {
          console.error('[auth] envio do e-mail de recuperação falhou:', e.message);
          return send(res, 502, { error: 'Não foi possível enviar o e-mail de recuperação agora — tente novamente em instantes.' });
        }
      }
      return send(res, 200, {
        ok: true,
        note: 'Se este e-mail tiver conta, enviamos um link de redefinição válido por 1 hora.',
      });
    } catch (e) { return serverError(res, e); }
  }
  if (p === '/api/auth/reset-password' && method === 'POST') {
    if (!requireDb(res)) return;
    try {
      const body = await readJson(req, 256 * 1024);
      const password = typeof body.password === 'string' ? body.password : '';
      if (password.length < 8 || password.length > 200) {
        return send(res, 400, { error: 'A senha precisa ter pelo menos 8 caracteres' });
      }
      const tokenRow = await peekAuthToken('password_reset', body.token);
      if (!tokenRow || !tokenRow.user_id) {
        return send(res, 400, { error: 'Link inválido ou expirado — peça um novo link de recuperação.' });
      }
      await ensurePasswordColumn();
      const passwordHash = await hashPassword(password);
      if (!(await consumeAuthToken(tokenRow.id))) {
        return send(res, 400, { error: 'Link já utilizado — peça um novo link de recuperação.' });
      }
      await query('UPDATE users SET password_hash=$1 WHERE id=$2', [passwordHash, tokenRow.user_id]);
      // Derruba sessões antigas: quem tinha a senha antiga perde o acesso.
      await query('DELETE FROM sessions WHERE user_id=$1', [tokenRow.user_id]);
      return send(res, 200, { ok: true, redirect: '/login.html' });
    } catch (e) { return serverError(res, e); }
  }

  // --- Afiliado: convite, login e área própria (sessão separada) ---
  const inviteMatch = p.match(/^\/api\/affiliate-invite\/([a-f0-9]{64})$/);
  if (inviteMatch && method === 'GET') {
    if (!requireDb(res)) return;
    try {
      const tokenRow = await peekAuthToken('affiliate_invite', inviteMatch[1]);
      if (!tokenRow || !tokenRow.affiliate_id) {
        return send(res, 404, { error: 'Convite inválido ou expirado — peça um novo convite ao lojista.' });
      }
      const r = await query(
        `SELECT a.name, a.email, a.commission_pct, a.group_number, a.status,
                a.entry_fee_amount_cents, a.entry_fee_paid_at,
                t.name AS tenant_name, t.affiliate_entry_fee_enabled,
                t.affiliate_entry_fee_cents
           FROM affiliates a JOIN tenants t ON t.id=a.tenant_id
          WHERE a.id=$1 AND a.tenant_id=$2`,
        [tokenRow.affiliate_id, tokenRow.tenant_id]);
      if (!r.rows.length) return send(res, 404, { error: 'Convite inválido ou expirado.' });
      const row = r.rows[0];
      return send(res, 200, {
        affiliate: {
          name: row.name, email: row.email,
          commission_pct: Number(row.commission_pct),
          group_number: row.group_number, status: row.status,
        },
        store: { name: row.tenant_name },
        entry_fee: affiliateEntryFee(row),
      });
    } catch (e) { return serverError(res, e); }
  }
  if (p === '/api/affiliate-auth/accept-invite' && method === 'POST') {
    if (!requireDb(res)) return;
    try {
      const body = await readJson(req, 256 * 1024);
      const password = typeof body.password === 'string' ? body.password : '';
      if (password.length < 8 || password.length > 200) {
        return send(res, 400, { error: 'A senha precisa ter pelo menos 8 caracteres' });
      }
      const tokenRow = await peekAuthToken('affiliate_invite', body.token);
      if (!tokenRow || !tokenRow.affiliate_id) {
        return send(res, 400, { error: 'Convite inválido ou expirado — peça um novo convite ao lojista.' });
      }
      const passwordHash = await hashPassword(password);
      if (!(await consumeAuthToken(tokenRow.id))) {
        return send(res, 400, { error: 'Convite já utilizado — entre com seu e-mail e senha.' });
      }
      await query('UPDATE affiliates SET password_hash=$1 WHERE id=$2 AND tenant_id=$3',
        [passwordHash, tokenRow.affiliate_id, tokenRow.tenant_id]);
      const token = await createAffiliateSession(tokenRow.affiliate_id, tokenRow.tenant_id);
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Set-Cookie': cookieHeader('affiliate_session', token, req, SESSION_DAYS * 24 * 60 * 60, '/'),
      });
      return res.end(JSON.stringify({ ok: true, redirect: '/afiliado.html' }));
    } catch (e) { return serverError(res, e); }
  }
  if (p === '/api/affiliate-auth/login' && method === 'POST') {
    if (!requireDb(res)) return;
    try {
      await ensureProductSchema();
      const body = await readJson(req, 256 * 1024);
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const password = typeof body.password === 'string' ? body.password : '';
      if (!validEmail(email) || !password) return send(res, 400, { error: 'Informe e-mail e senha' });
      const r = await query(
        `SELECT a.id, a.tenant_id, a.password_hash, a.status, t.name AS tenant_name
           FROM affiliates a JOIN tenants t ON t.id=a.tenant_id
          WHERE lower(a.email)=$1 AND a.password_hash IS NOT NULL`,
        [email]);
      const matches = [];
      for (const row of r.rows) {
        if (await verifyPassword(password, row.password_hash)) matches.push(row);
      }
      if (!matches.length) return send(res, 401, { error: 'E-mail ou senha incorretos' });
      let chosen = matches[0];
      if (matches.length > 1) {
        const wanted = Number(body.tenant_id);
        chosen = matches.find((m) => m.tenant_id === wanted) || null;
        if (!chosen) {
          return send(res, 409, {
            error: 'Este e-mail é afiliado em mais de uma loja — escolha a loja para entrar.',
            stores: matches.map((m) => ({ tenant_id: m.tenant_id, name: m.tenant_name })),
          });
        }
      }
      const token = await createAffiliateSession(chosen.id, chosen.tenant_id);
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Set-Cookie': cookieHeader('affiliate_session', token, req, SESSION_DAYS * 24 * 60 * 60, '/'),
      });
      return res.end(JSON.stringify({ ok: true, redirect: '/afiliado.html' }));
    } catch (e) { return serverError(res, e); }
  }
  if (p === '/api/affiliate-auth/me' && method === 'GET') {
    if (!requireDb(res)) return;
    try {
      const s = await getAffiliateSession(req);
      if (!s) return send(res, 401, { error: 'Não autenticado como afiliado' });
      const dash = await affiliateDashboard(s.affiliateId, s.tenantId);
      if (!dash) return send(res, 404, { error: 'Afiliado não encontrado' });
      return send(res, 200, Object.assign({ csrf_token: s.csrf }, dash));
    } catch (e) { return serverError(res, e); }
  }
  if (p === '/api/affiliate-auth/logout' && method === 'POST') {
    try {
      const token = parseCookies(req).affiliate_session;
      if (token && pool) {
        await ensureProductSchema();
        await query('DELETE FROM affiliate_sessions WHERE token_hash=$1', [tokenHash(token)]);
      }
    } catch (e) { /* logout é idempotente */ }
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Set-Cookie': cookieHeader('affiliate_session', '', req, 0, '/'),
    });
    return res.end(JSON.stringify({ logged_out: true }));
  }
  if (p === '/api/affiliate-auth/entry-fee/checkout' && method === 'POST') {
    if (!requireDb(res)) return;
    try {
      const s = await getAffiliateSession(req);
      if (!s) return send(res, 401, { error: 'Entre como afiliado para pagar a taxa de entrada' });
      if (!csrfValid(req, s)) {
        return send(res, 403, { error: 'Token de segurança inválido — recarregue a página e tente novamente' });
      }
      const tenant = await query('SELECT name, plan FROM tenants WHERE id=$1', [s.tenantId]);
      const affiliate = Object.assign({}, s.affiliate, {
        id: s.affiliateId, tenant_id: s.tenantId,
      });
      try {
        const out = await createAffiliateEntryCharge(
          affiliate, tenant.rows[0].name, tenant.rows[0].plan);
        return send(res, 201, out);
      } catch (e) {
        const code = e.code === 'entry_fee_not_required' ? 409
          : e.code === 'openpix_not_configured' ? 503
          : e.code === 'pix_key_missing' ? 409 : 502;
        return send(res, code, { error: e.message, code: e.code || null });
      }
    } catch (e) { return serverError(res, e); }
  }


  // --- Recebimentos do afiliado: chave Pix, saldo e saque ---
  // Sessão própria do afiliado + CSRF; tudo isolado por afiliado/loja.
  const affReceivingRoute = p === '/api/affiliate-auth/receiving'
    || p === '/api/affiliate-auth/receiving/withdraw'
    || /^\/api\/affiliate-auth\/receiving\/withdrawals\/\d+\/retry$/.test(p);
  if (affReceivingRoute) {
    if (!requireDb(res)) return;
    try {
      const s = await getAffiliateSession(req);
      if (!s) return send(res, 401, { error: 'Entre como afiliado para ver seus recebimentos' });
      if (method !== 'GET' && !csrfValid(req, s)) {
        return send(res, 403, { error: 'Token de segurança inválido — recarregue a página e tente novamente' });
      }
      await ensureAffiliatePaymentSchema();
      if (p === '/api/affiliate-auth/receiving' && method === 'GET') {
        return send(res, 200, await affiliateReceiving(s.affiliateId, s.tenantId));
      }
      if (p === '/api/affiliate-auth/receiving' && (method === 'PUT' || method === 'POST')) {
        const body = await readJson(req, 256 * 1024);
        const checked = validPixKey(body.pix_key, body.pix_key_type);
        if (!checked) return send(res, 400, { error: 'Chave Pix inválida — confira o tipo e o valor (CPF/CNPJ, e-mail, telefone ou chave aleatória)' });
        await query(
          `INSERT INTO affiliate_payment_accounts (affiliate_id, tenant_id, pix_key, pix_key_type, subaccount_name, status)
           VALUES ($1,$2,$3,$4,$5,'pending')
           ON CONFLICT (affiliate_id) DO UPDATE SET tenant_id=EXCLUDED.tenant_id,
             pix_key=EXCLUDED.pix_key, pix_key_type=EXCLUDED.pix_key_type,
             subaccount_name=EXCLUDED.subaccount_name,
             status=CASE WHEN affiliate_payment_accounts.pix_key IS DISTINCT FROM EXCLUDED.pix_key THEN 'pending' ELSE affiliate_payment_accounts.status END,
             updated_at=now()`,
          [s.affiliateId, s.tenantId, checked.key, checked.type, s.affiliate.name || null]);
        if (!OPENPIX_APP_ID) {
          return send(res, 200, {
            saved: true, status: 'pending',
            note: 'Chave Pix guardada. Os recebimentos ainda não estão ativos, então seu saldo será ativado quando eles forem ligados. Até lá, sua comissão segue registrada para acerto com a loja.',
          });
        }
        try {
          const account = await ensureAffiliateSubaccount(s.affiliateId, s.tenantId, s.affiliate.name);
          return send(res, 200, {
            saved: true, status: account.status, pix_key: account.pix_key,
            note: 'Recebimentos ativados. Sua comissão das vendas pelo link de pagamento cai direto no seu saldo; o saque vai para esta chave Pix.',
          });
        } catch (e) {
          return send(res, 502, {
            error: 'Chave Pix guardada, mas seu saldo não foi ativado agora. Tente salvar de novo em instantes. ' + e.message,
            saved: true, status: 'error',
          });
        }
      }
      const affWithdrawRetry = p.match(/^\/api\/affiliate-auth\/receiving\/withdrawals\/(\d+)\/retry$/);
      if ((p === '/api/affiliate-auth/receiving/withdraw' && method === 'POST')
          || (affWithdrawRetry && method === 'POST')) {
        const body = await readJson(req, 256 * 1024);
        let withdrawal = null;
        if (affWithdrawRetry) {
          const r = await query(
            'SELECT * FROM affiliate_withdrawals WHERE id=$1 AND affiliate_id=$2 AND tenant_id=$3',
            [affWithdrawRetry[1], s.affiliateId, s.tenantId]);
          if (!r.rows.length) return send(res, 404, { error: 'Saque não encontrado' });
          withdrawal = r.rows[0];
          if (withdrawal.status !== 'fee_debited') {
            return send(res, 409, { error: 'Este saque não está aguardando nova tentativa (status: ' + withdrawal.status + ')' });
          }
          if (!OPENPIX_APP_ID) {
            return send(res, 503, { error: 'Recebimentos ainda não estão ativos — nenhum saque foi feito.' });
          }
        } else {
          const account = await affiliatePaymentAccount(s.affiliateId, s.tenantId);
          if (!account || !account.pix_key) {
            return send(res, 400, { error: 'Cadastre sua chave Pix em Recebimentos antes de sacar.' });
          }
          if (!OPENPIX_APP_ID) {
            return send(res, 503, { error: 'Recebimentos ainda não estão ativos — nenhum saque foi feito.' });
          }
          let active;
          try { active = await ensureAffiliateSubaccount(s.affiliateId, s.tenantId, s.affiliate.name); }
          catch (e) { return send(res, 502, { error: e.message }); }
          let balance = null;
          try { balance = await subaccountBalanceCents(active); } catch (e) { balance = null; }
          if (balance === null) {
            balance = (await affiliateLocalLedger(s.affiliateId, s.tenantId)).estimated_balance_cents;
          }
          const amount = body.amount_cents === undefined || body.amount_cents === null
            ? balance : body.amount_cents;
          if (!Number.isInteger(amount) || amount <= 0) {
            return send(res, 400, { error: 'Informe um valor de saque maior que zero (centavos). Saldo atual: ' + brlText(balance) + '.' });
          }
          if (amount > balance) {
            return send(res, 400, { error: 'Valor acima do seu saldo (' + brlText(balance) + ').' });
          }
          const fee = await affiliateWithdrawalFeeCents(active, s.tenantId);
          const net = amount - fee;
          if (net <= 0) {
            return send(res, 400, { error: 'O valor precisa ser maior que a taxa de saque de ' + brlText(fee) + '.' });
          }
          if (body.confirm !== true) {
            return send(res, 200, {
              confirm_required: true, amount_cents: amount, fee_cents: fee, net_cents: net,
              pix_key: active.pix_key, balance_cents: balance,
              note: 'Confira: saque de ' + brlText(amount) + ' do seu saldo, taxa de saque de '
                + brlText(fee) + ', você recebe ' + brlText(net) + ' na chave Pix ' + active.pix_key + '.',
            });
          }
          const ins = await query(
            `INSERT INTO affiliate_withdrawals (tenant_id, affiliate_id, amount_cents, fee_cents, net_cents, pix_key, status)
             VALUES ($1,$2,$3,$4,$5,$6,'requested') RETURNING *`,
            [s.tenantId, s.affiliateId, amount, fee, net, active.pix_key]);
          withdrawal = ins.rows[0];
          if (fee > 0) {
            try {
              await wooviRequest('POST',
                '/api/v1/subaccount/' + encodeURIComponent(active.pix_key) + '/debit',
                { value: fee, description: 'md-aff-withdraw-' + withdrawal.id + ' taxa de saque' });
            } catch (e) {
              await query("UPDATE affiliate_withdrawals SET status='failed', detail=$1, updated_at=now() WHERE id=$2",
                [('Taxa de saque não debitada: ' + e.message).slice(0, 500), withdrawal.id]);
              return send(res, 502, { error: 'Não foi possível concluir o saque agora — nenhum valor saiu. ' + e.message });
            }
            const upd = await query(
              "UPDATE affiliate_withdrawals SET status='fee_debited', updated_at=now() WHERE id=$1 RETURNING *",
              [withdrawal.id]);
            withdrawal = upd.rows[0];
          }
        }
        try {
          await wooviRequest('POST',
            '/api/v1/subaccount/' + encodeURIComponent(withdrawal.pix_key) + '/withdraw',
            { value: withdrawal.net_cents });
        } catch (e) {
          await query('UPDATE affiliate_withdrawals SET detail=$1, updated_at=now() WHERE id=$2',
            [e.message.slice(0, 500), withdrawal.id]);
          return send(res, 502, {
            error: 'A taxa de saque já foi debitada, mas o saque não saiu agora. Tente de novo em instantes. ' + e.message
              + ' Tente de novo pelo botão de nova tentativa — a taxa não será debitada outra vez.',
            withdrawal_id: withdrawal.id, status: 'fee_debited',
          });
        }
        const done = await query(
          "UPDATE affiliate_withdrawals SET status='sent', detail=NULL, updated_at=now() WHERE id=$1 RETURNING *",
          [withdrawal.id]);
        return send(res, 200, {
          withdrawal: done.rows[0],
          note: 'Saque enviado para a chave Pix ' + withdrawal.pix_key + ': ' + brlText(withdrawal.net_cents)
            + ' (taxa de saque de ' + brlText(withdrawal.fee_cents) + ' já descontada).',
        });
      }
      return send(res, 404, { error: 'Não encontrado' });
    } catch (e) { return serverError(res, e); }
  }

  // --- Vitrine pública (sem sessão) ---
  const vitrineMatch = p.match(/^\/api\/vitrine\/([A-Za-z0-9-]+)$/);
  if (vitrineMatch && method === 'GET') {
    if (!requireDb(res)) return;
    try {
      const vs = await query('SELECT v.title, v.slug, t.id AS tenant_id, t.name AS tenant_name FROM vitrine_settings v JOIN tenants t ON t.id=v.tenant_id WHERE v.slug=$1 AND v.active=true', [vitrineMatch[1]]);
      if (!vs.rows.length) return send(res, 404, { error: 'Vitrine não encontrada' });
      const prods = await query('SELECT id, name, description, price_cents, type, image_url FROM products WHERE tenant_id=$1 AND active=true ORDER BY created_at DESC', [vs.rows[0].tenant_id]);
      return send(res, 200, { vitrine: vs.rows[0], products: prods.rows });
    } catch (e) { return serverError(res, e); }
  }

  // --- Webhooks de pagamento (públicos, mas com assinatura verificada) ---
  // Só o webhook confirmado ativa o plano — nunca o retorno do navegador.
  if (p === '/api/webhooks/stripe' && method === 'POST') {
    if (!STRIPE_WEBHOOK_SECRET) return send(res, 503, { error: 'Webhook Stripe não configurado (STRIPE_WEBHOOK_SECRET)' });
    try {
      const raw = await readBody(req, 1024 * 1024);
      if (!stripeSignatureValid(raw, req.headers['stripe-signature'])) {
        return send(res, 400, { error: 'Assinatura inválida' });
      }
      if (!requireDb(res)) return;
      const event = JSON.parse(raw.toString('utf8'));
      const obj = event && event.data && event.data.object ? event.data.object : {};
      const paid = (event.type === 'checkout.session.completed' && obj.payment_status === 'paid') ||
        event.type === 'checkout.session.async_payment_succeeded';
      if (paid) {
        const meta = obj.metadata || {};
        if (meta.kind === 'ai_credits') {
          await ensureProductSchema();
          const pr = await query(
            "SELECT * FROM ai_credit_purchases WHERE provider='stripe' AND external_id=$1",
            [String(obj.id)]);
          if (pr.rows.length) await creditAiPurchase(pr.rows[0]);
          return send(res, 200, { received: true });
        }
        const tenantId = Number(meta.tenant_id || obj.client_reference_id);
        const plan = String(meta.plan || '');
        const period = meta.billing_period === 'annual' ? 'annual' : 'monthly';
        if (Number.isInteger(tenantId) && PLANS[plan] && plan !== 'free') {
          await confirmPayment({
            provider: 'stripe', externalId: String(obj.id), tenantId, plan, period,
            currency: String(obj.currency || 'usd').toUpperCase(),
            amountCents: Number(obj.amount_total || planAmountCents(plan, period, 'USD')),
          });
        }
      }
      return send(res, 200, { received: true });
    } catch (e) { return serverError(res, e); }
  }
  if (p === '/api/webhooks/openpix' && method === 'POST') {
    try {
      const raw = await readBody(req, 1024 * 1024);
      if (!(await openpixSignatureValid(raw, req))) return send(res, 400, { error: 'Assinatura inválida' });
      if (!requireDb(res)) return;
      const event = JSON.parse(raw.toString('utf8'));
      const eventName = String(event.event || '');
      // Log enxuto de depuração: só evento + correlationID (sem payload,
      // sem segredo). Webhook que chega e não casa com nada aparece aqui
      // e no log de "sem registro correspondente" no fim do handler.
      const whCharge = event.charge || (event.pix && event.pix.charge) || {};
      const whCorrelation = String(whCharge.correlationID
        || (event.subscription && event.subscription.correlationID)
        || event.correlationID || '-').replace(/[^\x20-\x7e]/g, '').slice(0, 120);
      console.log('[openpix] webhook recebido:', eventName || '(sem evento)', 'correlationID=' + whCorrelation);
      // Pix Automático (recorrente). Nomes oficiais atuais da Woovi:
      // PIX_AUTOMATIC_APPROVED / _REJECTED / _COBR_COMPLETED / _COBR_REJECTED.
      // Aliases OPENPIX:SUBSCRIPTION_* aceitos defensivamente (documentação
      // de prompts da própria Woovi usa esses nomes).
      const subObj = event.subscription || (event.pixRecurring || event.globalID ? event : null);
      const isApproved = eventName === 'PIX_AUTOMATIC_APPROVED' || eventName === 'OPENPIX:SUBSCRIPTION_AUTHORIZED';
      const isRejected = eventName === 'PIX_AUTOMATIC_REJECTED' || eventName === 'OPENPIX:SUBSCRIPTION_REJECTED';
      const isCancelled = eventName === 'OPENPIX:SUBSCRIPTION_CANCELLED' || eventName === 'PIX_AUTOMATIC_CANCELLED';
      const isCobrCompleted = eventName === 'PIX_AUTOMATIC_COBR_COMPLETED';
      const isCobrRejected = eventName === 'PIX_AUTOMATIC_COBR_REJECTED';
      if (isApproved || isRejected || isCancelled || isCobrCompleted || isCobrRejected) {
        const cobr = event.cobr || {};
        const sub = await findSubscription({
          correlationId: (subObj && subObj.correlationID) || event.correlationID || null,
          externalId: event.paymentSubscriptionGlobalID || (subObj && subObj.globalID) || null,
          recurrencyId: cobr.recurrencyId || (subObj && subObj.pixRecurring && subObj.pixRecurring.recurrencyId) || null,
        });
        if (sub) {
          if (isApproved && sub.status !== 'cancelled') {
            await query(
              `UPDATE subscriptions SET status='active', authorized_at=COALESCE(authorized_at, now()),
                 external_id=COALESCE(external_id, $2), recurrency_id=COALESCE(recurrency_id, $3),
                 next_charge_at=COALESCE(next_charge_at, $4), updated_at=now() WHERE id=$1`,
              [sub.id, (subObj && subObj.globalID) || null,
               (subObj && subObj.pixRecurring && subObj.pixRecurring.recurrencyId) || null,
               nextChargeDate(sub.billing_period)]);
            await query('UPDATE tenants SET plan=$1, billing_period=$2 WHERE id=$3',
              [sub.plan, sub.billing_period, sub.tenant_id]);
          } else if (isRejected && sub.status !== 'cancelled' && sub.status !== 'active') {
            // Recusada: recorrência inativa, plano NÃO é ativado por aqui.
            await query("UPDATE subscriptions SET status='rejected', updated_at=now() WHERE id=$1", [sub.id]);
          } else if (isCancelled) {
            await query("UPDATE subscriptions SET status='cancelled', cancelled_at=COALESCE(cancelled_at, now()), updated_at=now() WHERE id=$1", [sub.id]);
          } else if (isCobrCompleted) {
            // Cada ciclo pago: payment idempotente pelo id da parcela/cobR.
            const cycleId = String(cobr.identifierId || event.globalID ||
              (sub.correlation_id + ':' + (event.installmentNumber || event.dateGenerateCharge || '')));
            if (sub.status === 'active' || sub.status === 'past_due') {
              await confirmPayment({
                provider: 'openpix', externalId: 'cobr:' + cycleId,
                tenantId: sub.tenant_id, plan: sub.plan, period: sub.billing_period,
                currency: sub.currency, amountCents: Number(event.value || cobr.value || sub.amount_cents),
              });
            } else {
              // Parcela paga mas autorização ainda não aprovada (a ordem dos
              // webhooks é livre) ou recusada: registra o pagamento SEM
              // ativar o plano. A ativação vem do PIX_AUTOMATIC_APPROVED —
              // recomendação expressa da Woovi para a jornada 3.
              await ensurePaymentsSchema();
              await query(
                `INSERT INTO payments (tenant_id, provider, external_id, plan, billing_period, currency, amount_cents, status, paid_at)
                 VALUES ($1,'openpix',$2,$3,$4,$5,$6,'paid',now())
                 ON CONFLICT (provider, external_id) DO UPDATE
                   SET status='paid', paid_at=COALESCE(payments.paid_at, now()), updated_at=now()`,
                [sub.tenant_id, 'cobr:' + cycleId, sub.plan, sub.billing_period, sub.currency,
                 Number(event.value || cobr.value || sub.amount_cents)]);
            }
            await query(
              `UPDATE subscriptions SET last_paid_at=now(), next_charge_at=$2,
                 status=CASE WHEN status='past_due' THEN 'active' ELSE status END,
                 updated_at=now() WHERE id=$1`,
              [sub.id, nextChargeDate(sub.billing_period, event.dateGenerateCharge || Date.now())]);
          } else if (isCobrRejected && sub.status === 'active') {
            await query("UPDATE subscriptions SET status='past_due', updated_at=now() WHERE id=$1", [sub.id]);
          }
        }
        return send(res, 200, { received: true });
      }
      // Saque de subconta: confirmação/falha do movimento (melhor esforço —
      // o payload nem sempre traz o nosso identificador).
      if (eventName === 'OPENPIX:MOVEMENT_CONFIRMED' || eventName === 'OPENPIX:MOVEMENT_FAILED') {
        await ensureAffiliatePaymentSchema();
        const rawText = raw.toString('utf8');
        const affIdMatch = rawText.match(/md-aff-withdraw-(\d+)/);
        if (affIdMatch) {
          if (eventName === 'OPENPIX:MOVEMENT_CONFIRMED') {
            await query("UPDATE affiliate_withdrawals SET status='sent', detail=NULL, updated_at=now() WHERE id=$1", [affIdMatch[1]]);
          } else {
            await query("UPDATE affiliate_withdrawals SET detail=$1, updated_at=now() WHERE id=$2",
              ['Falha informada no saque — confira a chave Pix e tente de novo.', affIdMatch[1]]);
          }
          return send(res, 200, { received: true });
        }
        const idMatch = rawText.match(/md-withdraw-(\d+)/);
        if (idMatch) {
          if (eventName === 'OPENPIX:MOVEMENT_CONFIRMED') {
            await query("UPDATE tenant_withdrawals SET status='sent', detail=NULL, updated_at=now() WHERE id=$1", [idMatch[1]]);
          } else {
            await query("UPDATE tenant_withdrawals SET detail=$1, updated_at=now() WHERE id=$2",
              ['Falha informada no saque — confira a chave Pix e tente de novo.', idMatch[1]]);
          }
        }
        return send(res, 200, { received: true });
      }
      // Taxa de entrada do afiliado e pacote de créditos: reconhecidos
      // pelo correlationID antes da cobrança de produto/plano.
      const earlyCharge = event.charge || (event.pix && event.pix.charge) || {};
      if (earlyCharge.correlationID
          && (eventName === 'OPENPIX:CHARGE_COMPLETED' || eventName === 'OPENPIX:CHARGE_EXPIRED'
            || earlyCharge.status === 'COMPLETED')) {
        await ensureProductSchema();
        const entry = await query(
          'SELECT * FROM affiliate_entry_charges WHERE correlation_id=$1',
          [String(earlyCharge.correlationID)]);
        if (entry.rows.length) {
          const row = entry.rows[0];
          if (eventName === 'OPENPIX:CHARGE_EXPIRED' && row.status === 'pending') {
            await query("UPDATE affiliate_entry_charges SET status='expired', updated_at=now() WHERE id=$1", [row.id]);
          } else if (eventName === 'OPENPIX:CHARGE_COMPLETED' || earlyCharge.status === 'COMPLETED') {
            await query(
              "UPDATE affiliate_entry_charges SET status='paid', paid_at=COALESCE(paid_at, now()), updated_at=now() WHERE id=$1",
              [row.id]);
            await query(
              `UPDATE affiliates SET entry_fee_paid_at=COALESCE(entry_fee_paid_at, now()),
                 status=CASE WHEN status='pending_payment' THEN 'active' ELSE status END
               WHERE id=$1 AND tenant_id=$2`,
              [row.affiliate_id, row.tenant_id]);
          }
          return send(res, 200, { received: true });
        }
        const purchase = await query(
          "SELECT * FROM ai_credit_purchases WHERE provider='openpix' AND external_id=$1",
          [String(earlyCharge.correlationID)]);
        if (purchase.rows.length) {
          if (eventName === 'OPENPIX:CHARGE_EXPIRED' && purchase.rows[0].status === 'pending') {
            await query("UPDATE ai_credit_purchases SET status='expired', updated_at=now() WHERE id=$1",
              [purchase.rows[0].id]);
          } else if (eventName === 'OPENPIX:CHARGE_COMPLETED' || earlyCharge.status === 'COMPLETED') {
            await creditAiPurchase(purchase.rows[0]);
          }
          return send(res, 200, { received: true });
        }
      }
      // Cobrança de produto com split (link divulgado nos grupos): reconhece
      // pelo correlationID e registra a venda; com group_number de afiliado,
      // credita a comissão dele (idempotente pelo correlationID).
      const charge = event.charge || (event.pix && event.pix.charge) || {};
      if (charge.correlationID && (eventName === 'OPENPIX:CHARGE_COMPLETED' || eventName === 'OPENPIX:CHARGE_EXPIRED' || charge.status === 'COMPLETED')) {
        await ensureAffiliatePaymentSchema();
        const pc = await query('SELECT * FROM product_payment_charges WHERE correlation_id=$1', [String(charge.correlationID)]);
        if (pc.rows.length) {
          const row = pc.rows[0];
          if (eventName === 'OPENPIX:CHARGE_EXPIRED' && row.status === 'pending') {
            await query("UPDATE product_payment_charges SET status='expired', updated_at=now() WHERE id=$1", [row.id]);
            return send(res, 200, { received: true });
          }
          if (eventName === 'OPENPIX:CHARGE_COMPLETED' || charge.status === 'COMPLETED') {
            await query("UPDATE product_payment_charges SET status='paid', paid_at=COALESCE(paid_at, now()), updated_at=now() WHERE id=$1", [row.id]);
            let title = 'Produto';
            let commissionBase = null;
            if (row.ad_id) {
              const ad = await query('SELECT title, commission_base_cents FROM ad_catalog WHERE id=$1 AND tenant_id=$2', [row.ad_id, row.tenant_id]);
              if (ad.rows.length) { title = ad.rows[0].title; commissionBase = ad.rows[0].commission_base_cents; }
            } else if (row.product_id) {
              const pr = await query('SELECT name FROM products WHERE id=$1 AND tenant_id=$2', [row.product_id, row.tenant_id]);
              if (pr.rows.length) title = pr.rows[0].name;
            }
            let affiliate = null;
            if (row.affiliate_id) {
              const af = await query('SELECT * FROM affiliates WHERE tenant_id=$1 AND id=$2', [row.tenant_id, row.affiliate_id]);
              affiliate = af.rows[0] || null;
            } else if (row.group_number) {
              const af = await query('SELECT * FROM affiliates WHERE tenant_id=$1 AND group_number=$2', [row.tenant_id, row.group_number]);
              affiliate = af.rows[0] || null;
            }
            const affiliateAmount = Number(row.affiliate_amount_cents || 0);
            const sale = await query(
              `INSERT INTO product_sales (tenant_id, ad_id, product_id, affiliate_id, group_number, correlation_id, product_title, amount_cents, platform_fee_cents, seller_amount_cents, affiliate_amount_cents)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
               ON CONFLICT (correlation_id) DO NOTHING RETURNING id`,
              [row.tenant_id, row.ad_id, row.product_id, affiliate ? affiliate.id : null,
               row.group_number, row.correlation_id, title, row.amount_cents,
               row.platform_fee_cents, row.seller_amount_cents, affiliateAmount]);
            if (sale.rows.length && affiliate) {
              // Snapshot da cobrança: % e base congelados na geração do
              // link. Com comissão na divisão, ela já caiu no saldo do
              // afiliado (status paid, via saldo); sem divisão, segue o
              // registro manual confirmado, como antes.
              const pct = row.affiliate_commission_pct !== null && row.affiliate_commission_pct !== undefined
                ? Number(row.affiliate_commission_pct) : Number(affiliate.commission_pct);
              const base = row.commission_base_cents !== null && row.commission_base_cents !== undefined
                ? Number(row.commission_base_cents)
                : (commissionBase !== null && commissionBase !== undefined ? commissionBase : row.amount_cents);
              const commissionCents = affiliateAmount > 0
                ? affiliateAmount : Math.round(base * pct / 100);
              await query(
                `INSERT INTO affiliate_sales (tenant_id, affiliate_id, ad_id, marketplace, external_order_id, product_title, sale_amount_cents, commission_pct, commission_cents, status, commission_paid_via, commission_paid_at, sold_at)
                 VALUES ($1,$2,$3,'outro',$4,$5,$6,$7,$8,$9,$10,$11,now())
                 ON CONFLICT (tenant_id, external_order_id) WHERE external_order_id IS NOT NULL AND external_order_id <> '' DO NOTHING`,
                [row.tenant_id, affiliate.id, row.ad_id, 'md:' + row.correlation_id, title,
                 row.amount_cents, pct, commissionCents,
                 affiliateAmount > 0 ? 'paid' : 'confirmed',
                 affiliateAmount > 0 ? 'balance' : null,
                 affiliateAmount > 0 ? new Date() : null]);
            }
            return send(res, 200, { received: true });
          }
        }
      }
      // Pix avulso de assinatura (cobrança única), como já existia.
      // Expirada sem pagar: marca 'expired' (só sai de 'pending' — nunca
      // rebaixa pagamento já confirmado).
      const expired = eventName === 'OPENPIX:CHARGE_EXPIRED' || charge.status === 'EXPIRED';
      if (expired && charge.correlationID) {
        await ensurePaymentsSchema();
        const upd = await query(
          "UPDATE payments SET status='expired', updated_at=now() WHERE provider='openpix' AND external_id=$1 AND status='pending'",
          [String(charge.correlationID)]);
        if (!upd.rowCount) {
          console.log('[openpix] webhook sem registro correspondente:', eventName, 'correlationID=' + whCorrelation);
        }
        return send(res, 200, { received: true });
      }
      const completed = eventName === 'OPENPIX:CHARGE_COMPLETED' || charge.status === 'COMPLETED';
      if (completed && charge.correlationID) {
        await ensurePaymentsSchema();
        const r = await query(
          "SELECT tenant_id, plan, billing_period, currency, amount_cents FROM payments WHERE provider='openpix' AND external_id=$1",
          [String(charge.correlationID)]);
        if (r.rows.length) {
          const row = r.rows[0];
          await confirmPayment({
            provider: 'openpix', externalId: String(charge.correlationID),
            tenantId: row.tenant_id, plan: row.plan, period: row.billing_period,
            currency: row.currency, amountCents: Number(charge.value || row.amount_cents),
          });
        } else {
          console.log('[openpix] webhook sem registro correspondente:', eventName, 'correlationID=' + whCorrelation);
        }
      } else if (eventName) {
        console.log('[openpix] webhook sem registro correspondente:', eventName, 'correlationID=' + whCorrelation);
      }
      return send(res, 200, { received: true });
    } catch (e) { return serverError(res, e); }
  }

  // Webhook da Evolution API (CONNECTION_UPDATE): atualiza o status da
  // conexão sem polling. Protegido por segredo (header x-md-webhook-secret
  // ou ?secret=) vindo do env; sem segredo configurado, 503 honesto.
  if (p === '/api/webhooks/evolution' && method === 'POST') {
    if (!EVOLUTION_WEBHOOK_SECRET) return send(res, 503, { error: 'Webhook do WhatsApp não configurado (EVOLUTION_WEBHOOK_SECRET)' });
    const given = String(req.headers['x-md-webhook-secret'] || url.searchParams.get('secret') || '');
    const a = Buffer.from(given); const b = Buffer.from(EVOLUTION_WEBHOOK_SECRET);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return send(res, 401, { error: 'Segredo inválido' });
    if (!requireDb(res)) return;
    try {
      const body = await readJson(req, 256 * 1024);
      const event = String(body.event || '').toUpperCase().replace('.', '_');
      const instanceName = String(body.instance || (body.data && body.data.instance) || '');
      if ((event === 'MESSAGES_UPSERT') && instanceName) {
        const msgs = extractEvolutionMessages(body);
        // Responde já ao webhook; IA/delay rodam em segundo plano.
        setImmediate(() => {
          for (const m of msgs) {
            storeWhatsappMessage(instanceName, m).catch(() => {});
            processGroupMessage(instanceName, m).catch((e) => console.error('[ia-grupos] erro:', e.message));
          }
        });
      }
      if (event === 'CONNECTION_UPDATE' && instanceName) {
        const status = mapEvolutionState(body.data || body);
        if (status) {
          await ensureWhatsappSchema();
          await query('UPDATE whatsapp_connections SET status=$1 WHERE instance_name=$2', [status, instanceName]);
        }
      }
      return send(res, 200, { received: true });
    } catch (e) { return serverError(res, e); }
  }
  // Checkout sem chave configurada: 503 honesto antes mesmo da guarda de
  // sessão (nunca finge cobrança). Com chave, segue para auth + CSRF abaixo.
  if (p === '/api/checkout/stripe' && method === 'POST' && !STRIPE_SECRET_KEY) {
    return send(res, 503, { error: 'Pagamento com cartão não configurado (STRIPE_SECRET_KEY) — nenhuma cobrança foi feita.' });
  }
  if ((p === '/api/checkout/openpix' || p === '/api/checkout/openpix-recurring') && method === 'POST' && !OPENPIX_APP_ID) {
    return send(res, 503, { error: 'Pagamento Pix não configurado (OPENPIX_APP_ID) — nenhuma cobrança foi feita.' });
  }

  // --- Guarda: /api/* exige sessão, exceto health, plans, POST /api/leads,
  // vitrine pública, /api/auth/me, /api/auth/logout, register e login ---
  const isPublicApi = p === '/api/health' || p === '/api/plans' || (p === '/api/leads' && method === 'POST') || (vitrineMatch && method === 'GET') || p === '/api/auth/me' || p === '/api/auth/logout' || p === '/api/auth/config' || ((p === '/api/auth/register' || p === '/api/auth/login' || p === '/api/auth/forgot-password' || p === '/api/auth/reset-password') && method === 'POST') || p.startsWith('/api/affiliate-auth/') || p.startsWith('/api/affiliate-invite/');
  if (p.startsWith('/api/') && !isPublicApi) {
    const s = await requireAuth(req, res);
    if (!s) return;
    req.session = s;
    const isWrite = method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE';
    if (isWrite && !csrfValid(req, s)) {
      return send(res, 403, { error: 'Token de segurança inválido — recarregue a página e tente novamente' });
    }
    // Telefone obrigatório no servidor: bloqueia ESCRITAS até o telefone ser
    // salvo. Exceções: o próprio perfil e /api/auth/*.
    if (isWrite && s.needs_profile_completion && !p.startsWith('/api/profile') && !p.startsWith('/api/auth/')) {
      return send(res, 403, { error: 'Complete seu perfil: cadastre o telefone/WhatsApp antes de continuar' });
    }
  }

  // --- Perfil ---
  if (p === '/api/profile' && method === 'GET') {
    if (!requireDb(res)) return;
    try {
      const r = await query('SELECT u.id, u.name, u.email, u.picture, u.phone, t.id AS tenant_id, t.name AS tenant_name, t.plan AS tenant_plan FROM users u JOIN tenants t ON t.id=u.tenant_id WHERE u.id=$1', [req.session.userId]);
      if (!r.rows.length) return send(res, 404, { error: 'Usuário não encontrado' });
      const row = r.rows[0];
      return send(res, 200, { id: row.id, name: row.name, email: row.email, picture: row.picture, phone: row.phone || '', is_admin: isAdminEmail(row.email), needs_profile_completion: !(row.phone && String(row.phone).trim()), tenant: { id: row.tenant_id, name: row.tenant_name, plan: isAdminEmail(row.email) ? 'emp' : (row.tenant_plan || 'free') } });
    } catch (e) { return serverError(res, e); }
  }
  if (p === '/api/profile' && (method === 'PUT' || method === 'PATCH')) {
    if (!requireDb(res)) return;
    try {
      const body = await readJson(req, 256 * 1024);
      const name = typeof body.name === 'string' ? body.name.trim() : null;
      const phone = typeof body.phone === 'string' ? digits(body.phone) : null;
      const tenantName = typeof body.tenant_name === 'string' ? body.tenant_name.trim() : null;
      if (name !== null && (name.length < 1 || name.length > 120)) return send(res, 400, { error: 'Nome inválido (1 a 120 caracteres)' });
      const cur = await query('SELECT phone FROM users WHERE id=$1', [req.session.userId]);
      const currentPhone = cur.rows.length && cur.rows[0].phone ? digits(cur.rows[0].phone) : '';
      if (phone !== null && (phone.length < 10 || phone.length > 11)) return send(res, 400, { error: 'Telefone/WhatsApp obrigatório: informe um número válido com DDD (10 ou 11 dígitos)' });
      if (phone === null && currentPhone.length < 10) return send(res, 400, { error: 'Telefone/WhatsApp obrigatório: informe um número válido com DDD (10 ou 11 dígitos)' });
      if (tenantName !== null && (tenantName.length < 1 || tenantName.length > 120)) return send(res, 400, { error: 'Nome da conta inválido (1 a 120 caracteres)' });
      if (name !== null) await query('UPDATE users SET name=$1 WHERE id=$2', [name, req.session.userId]);
      if (phone !== null) await query('UPDATE users SET phone=$1 WHERE id=$2', [phone, req.session.userId]);
      if (tenantName !== null) await query('UPDATE tenants SET name=$1 WHERE id=$2', [tenantName, req.session.tenantId]);
      return send(res, 200, { saved: true });
    } catch (e) { return send(res, 400, { error: 'Dados inválidos' }); }
  }

  // --- Tenant (leitura + edição de nome/horário; plano em /api/tenant/plan) ---
  if (p === '/api/tenant' && method === 'GET') {
    if (!requireDb(res)) return;
    try {
      const r = await query('SELECT id, name, slug, plan, billing_period, operating_days, operating_start, operating_end, created_at FROM tenants WHERE id=$1', [req.session.tenantId]);
      if (!r.rows.length) return send(res, 404, { error: 'Conta não encontrada' });
      return send(res, 200, Object.assign({}, r.rows[0], { plan_limits: planOf(r.rows[0].plan) }));
    } catch (e) { return serverError(res, e); }
  }
  if (p === '/api/tenant' && (method === 'PUT' || method === 'PATCH')) {
    if (!requireDb(res)) return;
    try {
      const body = await readJson(req, 256 * 1024);
      if (body.name !== undefined) {
        const n = String(body.name).trim();
        if (n.length < 1 || n.length > 120) return send(res, 400, { error: 'Nome da conta inválido (1 a 120 caracteres)' });
        await query('UPDATE tenants SET name=$1 WHERE id=$2', [n, req.session.tenantId]);
      }
      if (body.operating_days !== undefined) {
        const days = String(body.operating_days).split(',').map((d) => Number(d.trim())).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
        if (!days.length) return send(res, 400, { error: 'Dias de funcionamento inválidos (0=domingo .. 6=sábado)' });
        await query('UPDATE tenants SET operating_days=$1 WHERE id=$2', [days.join(','), req.session.tenantId]);
      }
      if (body.operating_start !== undefined && /^([01]\d|2[0-3]):[0-5]\d$/.test(String(body.operating_start))) await query('UPDATE tenants SET operating_start=$1 WHERE id=$2', [body.operating_start, req.session.tenantId]);
      if (body.operating_end !== undefined && /^([01]\d|2[0-3]):[0-5]\d$/.test(String(body.operating_end))) await query('UPDATE tenants SET operating_end=$1 WHERE id=$2', [body.operating_end, req.session.tenantId]);
      if (body.billing_period !== undefined && ['monthly', 'annual'].includes(body.billing_period)) await query('UPDATE tenants SET billing_period=$1 WHERE id=$2', [body.billing_period, req.session.tenantId]);
      return send(res, 200, { saved: true });
    } catch (e) { return serverError(res, e); }
  }
  // Troca de plano: só grava o plano escolhido. SEM checkout/pagamento ainda:
  // nenhuma cobrança é feita e nenhum dado de pagamento é coletado.
  if (p === '/api/tenant/plan' && method === 'POST') {
    if (!requireDb(res)) return;
    if (req.session.role !== 'owner' && !req.session.is_admin) return send(res, 403, { error: 'Só o dono da conta pode trocar o plano' });
    try {
      const body = await readJson(req);
      const plan = String(body.plan || '');
      const period = body.billing_period === 'annual' ? 'annual' : 'monthly';
      if (!PLANS[plan]) return send(res, 400, { error: 'Plano inválido' });
      // Com checkout configurado, plano pago NÃO é concedido de graça:
      // só o webhook confirmado ativa. Sem chaves, mantém o comportamento
      // atual declarado (checkout_connected:false) para não quebrar a operação.
      if (plan !== 'free' && checkoutConfigured() && !req.session.is_admin) {
        return send(res, 402, { error: 'Plano pago exige pagamento confirmado — use o checkout (Stripe ou Pix).', checkout_required: true, checkout_connected: true });
      }
      await query('UPDATE tenants SET plan=$1, billing_period=$2 WHERE id=$3', [plan, period, req.session.tenantId]);
      return send(res, 200, { saved: true, plan, billing_period: period, price_monthly: planPrice(PLANS[plan], period), checkout_connected: checkoutConfigured(), note: checkoutConfigured() ? 'Plano registrado.' : 'Plano registrado. Checkout/pagamento ainda não conectado — nenhuma cobrança foi feita.' });
    } catch (e) { return serverError(res, e); }
  }

  // --- Checkout de assinatura (Stripe cartão / OpenPix Pix) ---
  if ((p === '/api/checkout/stripe' || p === '/api/checkout/openpix') && method === 'POST') {
    if (!requireDb(res)) return;
    if (req.session.role !== 'owner' && !req.session.is_admin) return send(res, 403, { error: 'Só o dono da conta pode assinar um plano' });
    try {
      const body = await readJson(req, 256 * 1024);
      const plan = String(body.plan || '');
      const period = body.billing_period === 'annual' ? 'annual' : 'monthly';
      const lang = ['pt', 'en', 'es'].includes(body.lang) ? body.lang : null;
      if (!PLANS[plan] || plan === 'free') return send(res, 400, { error: 'Plano inválido para checkout' });
      const region = regionOf(req, lang);
      const base = publicBaseUrl(req);
      if (p === '/api/checkout/stripe') {
        const currency = region.currency;
        const amount = planAmountCents(plan, period, currency);
        const form = new URLSearchParams({
          mode: 'subscription',
          success_url: base + '/app.html?checkout=success',
          cancel_url: base + '/app.html?checkout=cancelled',
          client_reference_id: String(req.session.tenantId),
          'metadata[tenant_id]': String(req.session.tenantId),
          'metadata[plan]': plan,
          'metadata[billing_period]': period,
          'subscription_data[metadata][tenant_id]': String(req.session.tenantId),
          'subscription_data[metadata][plan]': plan,
          'subscription_data[metadata][billing_period]': period,
          'line_items[0][quantity]': '1',
          'line_items[0][price_data][currency]': currency.toLowerCase(),
          'line_items[0][price_data][unit_amount]': String(amount),
          'line_items[0][price_data][recurring][interval]': period === 'annual' ? 'year' : 'month',
          'line_items[0][price_data][product_data][name]': region.brand + ' — ' + ((PLAN_NAMES_I18N[region.lang] || {})[plan] || PLANS[plan].name),
        });
        const r = await fetch('https://api.stripe.com/v1/checkout/sessions', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + STRIPE_SECRET_KEY, 'Content-Type': 'application/x-www-form-urlencoded' },
          body: form.toString(),
        });
        const data = await r.json().catch(() => ({}));
        if (!r.ok || !data.url) {
          console.error('[stripe] checkout falhou:', r.status, data && data.error && data.error.message);
          return send(res, 502, { error: 'Não foi possível criar o checkout no Stripe — tente novamente.' });
        }
        await recordPendingPayment({ provider: 'stripe', externalId: String(data.id), tenantId: req.session.tenantId, plan, period, currency, amountCents: amount });
        return send(res, 200, { provider: 'stripe', url: data.url, currency, amount_cents: amount });
      }
      // OpenPix/Woovi: cobrança Pix em BRL (anual = total do ano à vista).
      const amount = planAmountCents(plan, period, 'BRL');
      const correlationID = 'md-' + req.session.tenantId + '-' + crypto.randomUUID();
      const r = await fetch(OPENPIX_API_BASE + '/api/v1/charge', {
        method: 'POST',
        headers: { Authorization: OPENPIX_APP_ID, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          correlationID,
          value: amount,
          comment: 'Multi Divulgadora - plano ' + PLANS[plan].name + ' (' + (period === 'annual' ? 'anual' : 'mensal') + ')',
          expiresIn: 3600,
        }),
      });
      const data = await r.json().catch(() => ({}));
      const charge = data && data.charge ? data.charge : null;
      if (!r.ok || !charge) {
        console.error('[openpix] cobrança falhou:', r.status, data && (data.error || data.message));
        return send(res, 502, { error: 'Não foi possível criar a cobrança Pix — tente novamente.' });
      }
      await recordPendingPayment({ provider: 'openpix', externalId: correlationID, tenantId: req.session.tenantId, plan, period, currency: 'BRL', amountCents: amount });
      return send(res, 200, {
        provider: 'openpix', correlation_id: correlationID, currency: 'BRL', amount_cents: amount,
        br_code: charge.brCode || null, qr_code_image: await qrFromBrCode(charge.brCode) || await qrImageDataUri(charge.qrCodeImage),
        payment_link_url: charge.paymentLinkUrl || null,
      });
    } catch (e) { return serverError(res, e); }
  }

  // --- Status do Pix exibido na tela (polling de confirmação) ---
  // O modal do Pix consulta aqui a cada ~3s enquanto está aberto; a
  // liberação continua sendo só pelo webhook, isto apenas reflete o
  // estado já gravado. Escopo sempre no tenant da sessão: correlation_id
  // de outra conta responde 404, igual a inexistente.
  if (p === '/api/checkout/pix-status' && method === 'GET') {
    if (!requireDb(res)) return;
    try {
      const correlationId = String(url.searchParams.get('correlation_id') || '');
      if (!/^[A-Za-z0-9-]{8,120}$/.test(correlationId)) {
        return send(res, 400, { error: 'Referência do pagamento inválida' });
      }
      const tid = req.session.tenantId;
      const stateOf = (status) => status === 'paid' || status === 'active' ? 'confirmed'
        : ['expired', 'cancelled', 'rejected', 'failed'].includes(status) ? status
        : 'pending';
      await ensurePaymentsSchema();
      const pay = await query(
        `SELECT plan, billing_period, amount_cents, status, paid_at FROM payments
          WHERE tenant_id=$1 AND provider='openpix' AND external_id=$2 LIMIT 1`,
        [tid, correlationId]);
      if (pay.rows.length) {
        const r = pay.rows[0];
        return send(res, 200, {
          kind: 'plan', state: stateOf(r.status), status: r.status,
          plan: r.plan, plan_name: (PLANS[r.plan] || {}).name || r.plan,
          billing_period: r.billing_period, amount_cents: r.amount_cents,
          paid_at: r.paid_at,
        });
      }
      await ensureSubscriptionsSchema();
      const sub = await query(
        `SELECT plan, billing_period, amount_cents, status, authorized_at, next_charge_at
           FROM subscriptions
          WHERE tenant_id=$1 AND provider='openpix' AND correlation_id=$2 LIMIT 1`,
        [tid, correlationId]);
      if (sub.rows.length) {
        const r = sub.rows[0];
        return send(res, 200, {
          kind: 'recurring', state: stateOf(r.status), status: r.status,
          plan: r.plan, plan_name: (PLANS[r.plan] || {}).name || r.plan,
          billing_period: r.billing_period, amount_cents: r.amount_cents,
          paid_at: r.authorized_at, next_charge_at: r.next_charge_at,
        });
      }
      await ensureProductSchema();
      const cred = await query(
        `SELECT pack, credits, amount_cents, status, paid_at FROM ai_credit_purchases
          WHERE tenant_id=$1 AND provider='openpix' AND external_id=$2 LIMIT 1`,
        [tid, correlationId]);
      if (cred.rows.length) {
        const r = cred.rows[0];
        return send(res, 200, {
          kind: 'credits', state: stateOf(r.status), status: r.status,
          pack: r.pack, credits: r.credits, amount_cents: r.amount_cents,
          paid_at: r.paid_at,
        });
      }
      return send(res, 404, { error: 'Pagamento não encontrado' });
    } catch (e) { return serverError(res, e); }
  }

  // --- Pix recorrente (Pix Automático OpenPix/Woovi) ---
  // Mantém o Pix avulso acima. Jornada 3 (PAYMENT_ON_APPROVAL): o cliente
  // paga a primeira parcela e autoriza a recorrência no mesmo QR/link.
  if (p === '/api/checkout/openpix-recurring' && method === 'POST') {
    if (!requireDb(res)) return;
    if (req.session.role !== 'owner' && !req.session.is_admin) return send(res, 403, { error: 'Só o dono da conta pode assinar um plano' });
    try {
      const body = await readJson(req, 256 * 1024);
      const plan = String(body.plan || '');
      const period = body.billing_period === 'annual' ? 'annual' : 'monthly';
      if (!PLANS[plan] || plan === 'free') return send(res, 400, { error: 'Plano inválido para checkout' });
      const u = await query('SELECT name, email, phone FROM users WHERE id=$1', [req.session.userId]);
      const fb = u.rows[0] || {};
      const checked = recurringCustomer(body, { name: fb.name, email: fb.email, phone: fb.phone });
      if (checked.error) return send(res, 400, { error: checked.error });
      await ensureSubscriptionsSchema();
      const existing = await query(
        "SELECT id, status FROM subscriptions WHERE tenant_id=$1 AND provider='openpix' AND status IN ('active','past_due','pending_authorization') ORDER BY created_at DESC LIMIT 1",
        [req.session.tenantId]);
      if (existing.rows.length && existing.rows[0].status !== 'pending_authorization') {
        return send(res, 409, { error: 'Já existe uma assinatura Pix recorrente ativa nesta conta. Cancele a atual antes de criar outra.' });
      }
      if (existing.rows.length) {
        // Tentativa anterior não autorizada: encerra localmente para não
        // bloquear nova tentativa. Se o QR antigo for lido depois, o
        // webhook encontra a assinatura cancelada e não ativa o plano.
        await query("UPDATE subscriptions SET status='cancelled', cancelled_at=now(), updated_at=now() WHERE id=$1", [existing.rows[0].id]);
      }
      const amount = planAmountCents(plan, period, 'BRL');
      const correlationID = 'md-sub-' + req.session.tenantId + '-' + plan + '-' + period + '-' + crypto.randomUUID();
      const ins = await query(
        `INSERT INTO subscriptions (tenant_id, provider, correlation_id, plan, billing_period, currency, amount_cents, status)
         VALUES ($1,'openpix',$2,$3,$4,'BRL',$5,'pending_authorization') RETURNING id`,
        [req.session.tenantId, correlationID, plan, period, amount]);
      const subId = ins.rows[0].id;
      const todaySP = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', day: 'numeric' }).format(new Date()));
      const r = await fetch(OPENPIX_API_BASE + '/api/v1/subscriptions', {
        method: 'POST',
        headers: { Authorization: OPENPIX_APP_ID, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: asciiText('Multi Divulgadora - ' + PLANS[plan].name, 80, 'Multi Divulgadora'),
          value: amount,
          customer: checked.customer,
          correlationID,
          comment: asciiText('Plano ' + PLANS[plan].name + ' ' + (period === 'annual' ? 'anual' : 'mensal'), 29, 'Plano'),
          frequency: period === 'annual' ? 'ANNUALLY' : 'MONTHLY',
          type: 'PIX_RECURRING',
          pixRecurringOptions: { journey: 'PAYMENT_ON_APPROVAL', retryPolicy: 'THREE_RETRIES_7_DAYS' },
          dayGenerateCharge: todaySP,
          dayDue: 3,
        }),
      });
      const data = await r.json().catch(() => ({}));
      const sub = data && data.subscription ? data.subscription : null;
      if (!r.ok || !sub) {
        await query("UPDATE subscriptions SET status='cancelled', cancelled_at=now(), updated_at=now() WHERE id=$1", [subId]);
        console.error('[openpix] assinatura recorrente falhou:', r.status, data && (data.error || data.message));
        return send(res, 502, { error: 'Não foi possível criar a assinatura Pix recorrente — confira os dados e tente novamente.' });
      }
      const recurring = sub.pixRecurring || {};
      await query(
        'UPDATE subscriptions SET external_id=$2, recurrency_id=$3, updated_at=now() WHERE id=$1',
        [subId, sub.globalID || null, recurring.recurrencyId || null]);
      return send(res, 200, {
        provider: 'openpix', recurring: true, correlation_id: correlationID,
        currency: 'BRL', amount_cents: amount, billing_period: period,
        status: 'pending_authorization',
        br_code: recurring.emv || null, qr_code_image: await qrFromBrCode(recurring.emv),
        payment_link_url: sub.paymentLinkUrl || null,
      });
    } catch (e) { return serverError(res, e); }
  }
  if (p === '/api/subscriptions/openpix' && method === 'GET') {
    if (!requireDb(res)) return;
    try {
      await ensureSubscriptionsSchema();
      const r = await query(
        `SELECT correlation_id, plan, billing_period, currency, amount_cents, status,
                next_charge_at, last_paid_at, authorized_at, created_at
           FROM subscriptions WHERE tenant_id=$1 AND provider='openpix'
          ORDER BY created_at DESC LIMIT 1`, [req.session.tenantId]);
      return send(res, 200, { subscription: r.rows[0] || null });
    } catch (e) { return serverError(res, e); }
  }
  if (p === '/api/subscriptions/openpix/cancel' && method === 'POST') {
    if (!requireDb(res)) return;
    if (req.session.role !== 'owner' && !req.session.is_admin) return send(res, 403, { error: 'Só o dono da conta pode cancelar a assinatura' });
    if (!OPENPIX_APP_ID) return send(res, 503, { error: 'Pagamento Pix não configurado (OPENPIX_APP_ID) — nada foi cancelado.' });
    try {
      await ensureSubscriptionsSchema();
      const r = await query(
        `SELECT id, correlation_id, external_id, status FROM subscriptions
          WHERE tenant_id=$1 AND provider='openpix'
            AND status IN ('active','past_due','pending_authorization')
          ORDER BY created_at DESC LIMIT 1`, [req.session.tenantId]);
      if (!r.rows.length) return send(res, 404, { error: 'Nenhuma assinatura Pix recorrente ativa nesta conta' });
      const sub = r.rows[0];
      // Rota oficial: PUT /api/v1/subscriptions/{id}/cancel (id = globalID).
      const wooviId = sub.external_id || sub.correlation_id;
      const resp = await fetch(OPENPIX_API_BASE + '/api/v1/subscriptions/' + encodeURIComponent(wooviId) + '/cancel', {
        method: 'PUT',
        headers: { Authorization: OPENPIX_APP_ID, 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      if (!resp.ok) {
        const data = await resp.json().catch(() => ({}));
        console.error('[openpix] cancelamento falhou:', resp.status, data && (data.error || data.message));
        return send(res, 502, { error: 'Não foi possível cancelar agora — a assinatura continua ativa. Tente novamente.' });
      }
      await query("UPDATE subscriptions SET status='cancelled', cancelled_at=now(), updated_at=now() WHERE id=$1", [sub.id]);
      return send(res, 200, { cancelled: true });
    } catch (e) { return serverError(res, e); }
  }

  // --- Admin: assinantes e leads ---
  if (p === '/api/admin/subscribers' && method === 'GET') {
    if (!requireDb(res)) return;
    const admin = await requireAdmin(req, res);
    if (!admin) return;
    try {
      const r = await query(
        'SELECT t.id AS tenant_id, t.name AS account, t.plan, t.created_at,' +
        ' u.name AS owner_name, u.email AS owner_email, u.phone AS owner_phone,' +
        ' (SELECT count(*)::int FROM products pr WHERE pr.tenant_id=t.id) AS products_count,' +
        ' (SELECT count(*)::int FROM whatsapp_groups g WHERE g.tenant_id=t.id) AS groups_count,' +
        ' (SELECT count(*)::int FROM queue_items q WHERE q.tenant_id=t.id AND q.status=\'sent\') AS sent_count' +
        ' FROM tenants t LEFT JOIN users u ON u.id=t.owner_user_id ORDER BY t.created_at DESC'
      );
      return send(res, 200, r.rows);
    } catch (e) { return serverError(res, e); }
  }
  if (p === '/api/leads' && method === 'GET') {
    if (!requireDb(res)) return;
    const s = req.session;
    if (s.role !== 'owner' && !s.is_admin) return send(res, 403, { error: 'Só o dono da conta vê os leads' });
    try {
      const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit') || 100) || 100));
      const r = await query('SELECT id, name, email, whatsapp, source, status, created_at FROM leads ORDER BY created_at DESC LIMIT $1', [limit]);
      return send(res, 200, r.rows);
    } catch (e) { return serverError(res, e); }
  }
  const leadStatusMatch = p.match(/^\/api\/leads\/(\d+)$/);
  if (leadStatusMatch && (method === 'PUT' || method === 'PATCH')) {
    if (!requireDb(res)) return;
    try {
      const body = await readJson(req);
      if (!['new', 'contacted', 'converted'].includes(body.status)) return send(res, 400, { error: 'Status inválido' });
      const r = await query('UPDATE leads SET status=$1 WHERE id=$2 RETURNING id, name, email, whatsapp, source, status, created_at', [body.status, leadStatusMatch[1]]);
      if (!r.rows.length) return send(res, 404, { error: 'Lead não encontrado' });
      return send(res, 200, r.rows[0]);
    } catch (e) { return serverError(res, e); }
  }

  // --- Créditos de IA: saldo, extrato e compra de pacotes ---
  if (p === '/api/ai/credits' && method === 'GET') {
    if (!requireDb(res)) return;
    try {
      const status = await aiCreditsStatus(req.session.tenantId, req.session.tenant.plan);
      const ledger = await query(
        `SELECT id, kind, credits, balance_after, description, created_at
           FROM ai_credit_ledger WHERE tenant_id=$1
          ORDER BY created_at DESC, id DESC LIMIT 50`,
        [req.session.tenantId]);
      const lots = await query(
        `SELECT source, remaining, period, expires_at FROM ai_credit_lots
          WHERE tenant_id=$1 AND remaining > 0
            AND (expires_at IS NULL OR expires_at > now())
          ORDER BY expires_at ASC NULLS LAST, id ASC`,
        [req.session.tenantId]);
      return send(res, 200, Object.assign({}, status, {
        ledger: ledger.rows, lots: lots.rows,
        note: status.platform_ai_configured
          ? 'Geração de texto/imagem com a IA da plataforma (' + platformAiLabel() + ') debita créditos só no sucesso. Vídeo por créditos usa Gemini/Veo (Claude não gera vídeo) e está ' + (status.platform_video_configured ? 'ligado.' : 'desligado.') + ' Com sua própria IA (BYOK), nenhum crédito é debitado.'
          : 'A IA da plataforma ainda não está configurada (' + platformAiLabel() + '): os créditos aparecem aqui, mas a geração por créditos só funciona quando a chave for ligada. BYOK continua funcionando sem debitar créditos.',
      }));
    } catch (e) { return serverError(res, e); }
  }
  if (p === '/api/ai/credits/purchase' && method === 'POST') {
    if (!requireDb(res)) return;
    if (req.session.role !== 'owner' && !req.session.is_admin) {
      return send(res, 403, { error: 'Só o dono da conta pode comprar créditos' });
    }
    try {
      await ensureProductSchema();
      const body = await readJson(req, 256 * 1024);
      const pack = AI_CREDIT_PACKS[String(body.pack || '')];
      if (!pack) return send(res, 400, { error: 'Pacote inválido (pack500, pack1500 ou pack5000)' });
      const provider = body.provider === 'stripe' ? 'stripe' : 'openpix';
      const lang = ['pt', 'en', 'es'].includes(body.lang) ? body.lang : null;
      const region = regionOf(req, lang);
      if (provider === 'stripe') {
        if (!STRIPE_SECRET_KEY) {
          return send(res, 503, { error: 'Pagamento com cartão não configurado (STRIPE_SECRET_KEY) — nenhuma cobrança foi feita.' });
        }
        const currency = region.currency;
        const amount = currency === 'USD' ? pack.usd_cents : pack.brl_cents;
        const base = publicBaseUrl(req);
        const form = new URLSearchParams({
          mode: 'payment',
          success_url: base + '/app.html?credits=success#ia',
          cancel_url: base + '/app.html?credits=cancelled#ia',
          client_reference_id: String(req.session.tenantId),
          'metadata[kind]': 'ai_credits',
          'metadata[tenant_id]': String(req.session.tenantId),
          'metadata[pack]': pack.id,
          'metadata[credits]': String(pack.credits),
          'line_items[0][quantity]': '1',
          'line_items[0][price_data][currency]': currency.toLowerCase(),
          'line_items[0][price_data][unit_amount]': String(amount),
          'line_items[0][price_data][product_data][name]':
            region.brand + ' — ' + pack.credits + ' créditos de IA',
        });
        const r = await fetch('https://api.stripe.com/v1/checkout/sessions', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + STRIPE_SECRET_KEY, 'Content-Type': 'application/x-www-form-urlencoded' },
          body: form.toString(),
        });
        const data = await r.json().catch(() => ({}));
        if (!r.ok || !data.url) {
          console.error('[stripe] compra de créditos falhou:', r.status,
            data && data.error && data.error.message);
          return send(res, 502, { error: 'Não foi possível criar o checkout no Stripe — tente novamente.' });
        }
        await query(
          `INSERT INTO ai_credit_purchases
             (tenant_id, provider, external_id, pack, credits, currency, amount_cents, status)
           VALUES ($1,'stripe',$2,$3,$4,$5,$6,'pending')
           ON CONFLICT (provider, external_id) DO NOTHING`,
          [req.session.tenantId, String(data.id), pack.id, pack.credits, currency, amount]);
        return send(res, 200, {
          provider: 'stripe', url: data.url, currency,
          amount_cents: amount, credits: pack.credits,
        });
      }
      if (!OPENPIX_APP_ID) {
        return send(res, 503, { error: 'Pagamento Pix não configurado (OPENPIX_APP_ID) — nenhuma cobrança foi feita.' });
      }
      const correlationID = 'md-credits-' + req.session.tenantId + '-' + crypto.randomUUID();
      const r = await fetch(OPENPIX_API_BASE + '/api/v1/charge', {
        method: 'POST',
        headers: { Authorization: OPENPIX_APP_ID, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          correlationID,
          value: pack.brl_cents,
          comment: 'Multi Divulgadora - ' + pack.credits + ' creditos de IA',
          expiresIn: 3600,
        }),
      });
      const data = await r.json().catch(() => ({}));
      const charge = data && data.charge ? data.charge : null;
      if (!r.ok || !charge) {
        console.error('[openpix] compra de créditos falhou:', r.status,
          data && (data.error || data.message));
        return send(res, 502, { error: 'Não foi possível criar a cobrança Pix — tente novamente.' });
      }
      await query(
        `INSERT INTO ai_credit_purchases
           (tenant_id, provider, external_id, pack, credits, currency, amount_cents, status)
         VALUES ($1,'openpix',$2,$3,$4,'BRL',$5,'pending')
         ON CONFLICT (provider, external_id) DO NOTHING`,
        [req.session.tenantId, correlationID, pack.id, pack.credits, pack.brl_cents]);
      return send(res, 200, {
        provider: 'openpix', correlation_id: correlationID, currency: 'BRL',
        amount_cents: pack.brl_cents, credits: pack.credits,
        br_code: charge.brCode || null,
        qr_code_image: await qrFromBrCode(charge.brCode) || await qrImageDataUri(charge.qrCodeImage),
        payment_link_url: charge.paymentLinkUrl || null,
        note: 'Os créditos entram no saldo automaticamente quando o Pix é confirmado (validade de 90 dias).',
      });
    } catch (e) { return serverError(res, e); }
  }

  // --- Anúncio a partir de foto + recebimentos com split Woovi ---
  // Sessão + CSRF + telefone já garantidos pela guarda /api/* acima.
  const photoRoute = p === '/api/ads/from-photo' || p === '/api/ads/from-photo/analyze'
    || /^\/api\/ads\/\d+\/(media|creative|video|payment-link)$/.test(p)
    || p.startsWith('/api/ad-media/') || p === '/api/receiving'
    || p.startsWith('/api/receiving/') || /^\/api\/products\/\d+\/payment-link$/.test(p)
    || /^\/api\/admin\/tenants\/\d+\/fees$/.test(p);
  if (photoRoute) {
    if (!requireDb(res)) return;
    const tid = req.session.tenantId;
    const tenantName = req.session.tenant && req.session.tenant.name;
    const plan = req.session.tenant && req.session.tenant.plan;
    try {
      await ensureAffiliateSchema();
      await ensurePhotoAdSchema();

      // Foto -> anúncio editável (visão BYOK). Sem IA: erro honesto.
      if (p === '/api/ads/from-photo/analyze' && method === 'POST') {
        if (freePlanAiAdCreationBlocked(req.session)) return sendPlanUpgrade(res, 'A criação de anúncio com IA está disponível nos planos pagos. No Grátis, crie o anúncio manualmente e agende normalmente.', 'ai_ad_creation');
        const body = await readJson(req, 16 * 1024 * 1024);
        const photo = parsePhotoInput(body);
        if (photo.error) return send(res, 400, { error: photo.error });
        await ensureProductSchema();
        const byokAi = await tenantAi(tid);
        const useCredits = body.funding === 'credits' || (!byokAi && body.funding !== 'byok');
        const ai = useCredits ? platformAiConn() : byokAi;
        if (!ai) {
          return send(res, 409, {
            error: useCredits
              ? 'IA da plataforma não configurada (' + platformAiLabel() + ') e nenhuma IA BYOK conectada — nenhum crédito foi debitado e nenhum anúncio foi inventado.'
              : 'Nenhuma IA conectada: conecte sua chave de IA (BYOK) na seção IA dos grupos para analisar a foto. Nenhum anúncio foi inventado.',
            code: useCredits ? 'platform_ai_not_configured' : 'ai_not_connected',
          });
        }
        let reservation = null;
        if (useCredits) {
          try {
            reservation = await reserveAiCredits(tid, plan, 'image',
              'image:' + tid + ':' + crypto.randomUUID());
          } catch (e) {
            return send(res, e.code === 'insufficient_credits' ? 402 : 503,
              { error: e.message, code: e.code || null });
          }
        }
        const normalizedAiConn = normalizeAiConnection(ai.conn);
        const model = normalizedAiConn.vision_model || normalizedAiConn.model;
        const system = 'Você analisa a foto de um produto para um lojista brasileiro e responde SOMENTE com JSON válido, sem markdown. '
          + 'Formato: {"title": string, "description": string, "price_cents": number|null, "category": string, "post_text": string, "motion_prompt": string}. '
          + 'title: nome curto e vendável do produto. description: descrição de venda em português, só com o que dá para ver na foto. '
          + 'price_cents: preço em centavos SOMENTE se houver preço visível e legível na foto; senão null — nunca invente preço. '
          + 'category: categoria/nicho curto. post_text: texto pronto de post para grupo de WhatsApp, sem link e sem preço inventado. '
          + 'motion_prompt: prompt curto, em português, descrevendo o movimento de câmera para um vídeo de anúncio a partir desta foto.';
        let out;
        try {
          out = await callAiProvider(ai.conn, ai.apiKey, system, '', 90000, {
            model, temperature: 0.4, maxTokens: 4096,
            userContent: [
              { type: 'text', text: 'Analise esta foto de produto e gere o anúncio em JSON.' },
              { type: 'image_url', image_url: { url: 'data:' + photo.mime + ';base64,' + photo.buffer.toString('base64') } },
            ],
          });
        } catch (e) {
          if (reservation) await releaseAiCredits(reservation.id);
          console.error('[foto] análise falhou:', e.message);
          return send(res, 502, { error: (useCredits
            ? 'Falha ao chamar a IA da plataforma — nenhum crédito foi debitado. '
            : 'Falha ao chamar a IA de visão do cliente (modelo ' + model + '). ') + e.message });
        }
        let parsed = null;
        try {
          const start = out.indexOf('{'); const end = out.lastIndexOf('}');
          parsed = JSON.parse(out.slice(start, end + 1));
        } catch (e) { parsed = null; }
        if (!parsed || !String(parsed.title || '').trim()) {
          if (reservation) await releaseAiCredits(reservation.id);
          return send(res, 502, { error: 'A IA não retornou um anúncio válido a partir da foto — tente outra foto ou outro modelo de visão.' + (useCredits ? ' Nenhum crédito foi debitado.' : '') });
        }
        if (reservation) {
          await commitAiCredits(reservation.id, 'Análise de foto para anúncio (5 créditos)');
        }
        const price = Number.isInteger(parsed.price_cents) && parsed.price_cents > 0 ? parsed.price_cents : null;
        return send(res, 200, {
          draft: {
            title: String(parsed.title).trim().slice(0, 200),
            description: String(parsed.description || '').slice(0, 2000),
            price_cents: price,
            category: String(parsed.category || '').trim().slice(0, 80) || null,
            post_text: String(parsed.post_text || '').slice(0, 2000),
            motion_prompt: String(parsed.motion_prompt || '').slice(0, 1000),
          },
          model, ai: true, funding: useCredits ? 'credits' : 'byok',
          credits_debited: useCredits ? AI_CREDIT_COSTS.image : 0,
          note: (useCredits
            ? 'Gerado pela IA da plataforma (' + AI_CREDIT_COSTS.image + ' créditos debitados). Revise os campos antes de salvar'
            : 'Gerado pela sua IA (BYOK, custo no seu provedor). Revise os campos antes de salvar')
            + (price === null ? '; nenhum preço visível na foto, então o preço ficou vazio.' : '.'),
        });
      }

      // Salvar anúncio da foto (+ produto opcional, criativo, vídeo, link).
      if (p === '/api/ads/from-photo' && method === 'POST') {
        const body = await readJson(req, 16 * 1024 * 1024);
        const photo = parsePhotoInput(body);
        if (photo.error) return send(res, 400, { error: photo.error });
        const title = typeof body.title === 'string' ? body.title.trim() : '';
        if (title.length < 1 || title.length > 200) return send(res, 400, { error: 'Título do anúncio obrigatório (1 a 200 caracteres)' });
        const priceCents = body.price_cents === null || body.price_cents === undefined ? 0 : body.price_cents;
        if (!Number.isInteger(priceCents) || priceCents < 0) return send(res, 400, { error: 'Preço inválido (centavos, >= 0)' });
        const marketplace = body.marketplace === undefined ? 'outro' : body.marketplace;
        if (!AFFILIATE_MARKETPLACES.includes(marketplace)) return send(res, 400, { error: 'Marketplace inválido (shopee, tiktok, mercado_livre ou outro)' });
        if (body.product_url && !isHttpUrl(body.product_url)) return send(res, 400, { error: 'URL do produto inválida — use http:// ou https://' });
        const creative = body.creative || {};
        const wantImage = creative.image !== false && body.creative_choice !== 'video';
        const wantVideo = !!(body.video && body.video.enabled) || body.creative_choice === 'video' || body.creative_choice === 'both';
        const formats = Array.isArray(creative.formats) && creative.formats.length
          ? creative.formats.filter((f) => ['square', 'story'].includes(f)) : ['square', 'story'];
        const style = CREATIVE_STYLES.includes(creative.style) ? creative.style : 'classic';
        const adR = await query(
          `INSERT INTO ad_catalog (tenant_id, title, description, product_url, marketplace, price_cents, category, post_text)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
          [tid, title, typeof body.description === 'string' ? body.description.slice(0, 2000) : null,
           body.product_url || null, marketplace, priceCents,
           typeof body.category === 'string' ? body.category.trim().slice(0, 80) || null : null,
           typeof body.post_text === 'string' ? body.post_text.slice(0, 2000) : null]);
        const ad = adR.rows[0];
        let product = null;
        if (body.create_product === true) {
          const pr = await query(
            `INSERT INTO products (tenant_id, name, description, price_cents, type, category, post_text)
             VALUES ($1,$2,$3,$4,'physical',$5,$6) RETURNING id, name, description, price_cents, type, image_url, active, category, post_text, payment_link_url, created_at`,
            [tid, title, ad.description, priceCents, ad.category, ad.post_text]);
          product = pr.rows[0];
        }
        const media = [];
        const errors = {};
        const photoMedia = await insertMedia({
          tenant_id: tid, ad_id: ad.id, product_id: product ? product.id : null,
          kind: 'photo', mime_type: photo.mime, data: photo.buffer,
        });
        media.push(mediaPublic(photoMedia));
        if (wantImage) {
          for (const format of formats) {
            try {
              const made = await generateCreative({
                tenantId: tid, ad, productId: product ? product.id : null,
                photoBuffer: photo.buffer, format, style,
                cta: creative.cta, brand: creative.brand || tenantName,
              });
              media.push(mediaPublic(made));
            } catch (e) { errors.creative = e.message; }
          }
        }
        let video = null;
        if (wantVideo) {
          const v = body.video || {};
          const duration = [4, 6, 8, 10, 15].includes(Number(v.duration_seconds)) ? Number(v.duration_seconds) : 8;
          const aspect = v.aspect === 'square' ? 'square' : 'story';
          const prompt = typeof v.prompt === 'string' && v.prompt.trim()
            ? v.prompt.trim().slice(0, 1000) : defaultMotionPrompt(ad);
          try {
            video = mediaPublic(await startVideoGeneration({
              tenantId: tid, plan, ad, productId: product ? product.id : null, prompt, duration, aspect,
              quality: v.quality === 'fast' ? 'fast' : 'lite',
              funding: v.funding === 'credits' || v.funding === 'byok' ? v.funding : undefined,
            }));
            media.push(video);
          } catch (e) { errors.video = e.message; }
        }
        let payment = null;
        if (body.generate_payment_link === true) {
          try {
            payment = await createProductPaymentLink({
              tenantId: tid, tenantName, plan, ad, product,
              groupNumber: Number.isInteger(body.group_number) && body.group_number > 0 ? body.group_number : null,
            });
            ad.payment_link_url = payment.payment_link_url;
            ad.payment_correlation_id = payment.correlation_id;
            if (product) product.payment_link_url = payment.payment_link_url;
          } catch (e) { errors.payment = e.message; }
        }
        return send(res, 201, { ad, product, media, video, payment, errors });
      }

      const adMediaMatch = p.match(/^\/api\/ads\/(\d+)\/media$/);
      if (adMediaMatch && method === 'GET') {
        const ad = await query('SELECT id FROM ad_catalog WHERE id=$1 AND tenant_id=$2', [adMediaMatch[1], tid]);
        if (!ad.rows.length) return send(res, 404, { error: 'Anúncio não encontrado' });
        const r = await query(
          `SELECT ${MEDIA_COLS} FROM ad_media WHERE tenant_id=$1 AND ad_id=$2 ORDER BY created_at DESC, id DESC LIMIT 50`,
          [tid, adMediaMatch[1]]);
        return send(res, 200, { media: r.rows.map(mediaPublic) });
      }
      const adCreativeMatch = p.match(/^\/api\/ads\/(\d+)\/creative$/);
      if (adCreativeMatch && method === 'POST' && freePlanAiAdCreationBlocked(req.session)) {
        return sendPlanUpgrade(res, 'A criação de anúncio com IA está disponível nos planos pagos. No Grátis, crie o anúncio manualmente e agende normalmente.', 'ai_ad_creation');
      }
      if (adCreativeMatch && method === 'POST') {
        const body = await readJson(req, 256 * 1024);
        const adR = await query('SELECT * FROM ad_catalog WHERE id=$1 AND tenant_id=$2', [adCreativeMatch[1], tid]);
        if (!adR.rows.length) return send(res, 404, { error: 'Anúncio não encontrado' });
        const photo = await latestAdPhoto(tid, adCreativeMatch[1]);
        if (!photo || !photo.data) return send(res, 409, { error: 'Este anúncio não tem foto guardada — crie o anúncio a partir de uma foto para gerar o criativo.' });
        const format = body.format === 'story' ? 'story' : 'square';
        try {
          const made = await generateCreative({
            tenantId: tid, ad: adR.rows[0], productId: photo.product_id,
            photoBuffer: Buffer.from(photo.data), format,
            style: body.style, cta: body.cta, brand: body.brand || tenantName,
          });
          return send(res, 201, { media: mediaPublic(made) });
        } catch (e) { return send(res, 502, { error: e.message }); }
      }
      const adVideoMatch = p.match(/^\/api\/ads\/(\d+)\/video$/);
      if (adVideoMatch && method === 'POST' && freePlanAiAdCreationBlocked(req.session)) {
        return sendPlanUpgrade(res, 'A criação de anúncio com IA está disponível nos planos pagos. No Grátis, crie o anúncio manualmente e agende normalmente.', 'ai_ad_creation');
      }
      if (adVideoMatch && method === 'POST') {
        const body = await readJson(req, 256 * 1024);
        const adR = await query('SELECT * FROM ad_catalog WHERE id=$1 AND tenant_id=$2', [adVideoMatch[1], tid]);
        if (!adR.rows.length) return send(res, 404, { error: 'Anúncio não encontrado' });
        const photo = await latestAdPhoto(tid, adVideoMatch[1]);
        if (!photo) return send(res, 409, { error: 'Este anúncio não tem foto guardada — crie o anúncio a partir de uma foto para gerar o vídeo.' });
        const duration = [4, 6, 8, 10, 15].includes(Number(body.duration_seconds)) ? Number(body.duration_seconds) : 8;
        const aspect = body.aspect === 'square' ? 'square' : 'story';
        const prompt = typeof body.prompt === 'string' && body.prompt.trim()
          ? body.prompt.trim().slice(0, 1000) : defaultMotionPrompt(adR.rows[0]);
        try {
          const media = await startVideoGeneration({
            tenantId: tid, plan, ad: adR.rows[0], productId: photo.product_id, prompt, duration, aspect,
            quality: body.quality === 'fast' ? 'fast' : 'lite',
            funding: body.funding === 'credits' || body.funding === 'byok' ? body.funding : undefined,
          });
          return send(res, 202, { media: mediaPublic(media), note: media.funding === 'credits'
            ? 'Vídeo gerando na IA da plataforma (' + media.credit_cost + ' créditos reservados; o débito só acontece quando o vídeo ficar pronto). Pode levar minutos; o status atualiza na tela.'
            : 'Vídeo gerando no seu provedor (BYOK, custo na sua chave). Pode levar minutos; o status atualiza na tela.' });
        } catch (e) {
          return send(res, e.code === 'insufficient_credits' ? 402 : (e.code === 'video_not_connected' || e.code === 'platform_ai_not_configured') ? 409 : 502, { error: e.message, code: e.code || null });
        }
      }
      const adPayMatch = p.match(/^\/api\/ads\/(\d+)\/payment-link$/);
      const productPayMatch = p.match(/^\/api\/products\/(\d+)\/payment-link$/);
      if ((adPayMatch || productPayMatch) && method === 'POST') {
        const body = await readJson(req, 256 * 1024);
        let ad = null; let product = null;
        if (adPayMatch) {
          const r = await query('SELECT * FROM ad_catalog WHERE id=$1 AND tenant_id=$2', [adPayMatch[1], tid]);
          if (!r.rows.length) return send(res, 404, { error: 'Anúncio não encontrado' });
          ad = r.rows[0];
        } else {
          const r = await query('SELECT * FROM products WHERE id=$1 AND tenant_id=$2', [productPayMatch[1], tid]);
          if (!r.rows.length) return send(res, 404, { error: 'Produto não encontrado' });
          product = r.rows[0];
        }
        try {
          const payment = await createProductPaymentLink({
            tenantId: tid, tenantName, plan, ad, product,
            groupNumber: Number.isInteger(body.group_number) && body.group_number > 0 ? body.group_number : null,
          });
          return send(res, 201, { payment });
        } catch (e) {
          const code = ['price_missing', 'pix_key_missing'].includes(e.code) ? 400
            : e.code === 'openpix_not_configured' ? 503 : 502;
          return send(res, code, { error: e.message, code: e.code || null });
        }
      }
      // Mídia guardada: rota autenticada e isolada por tenant (id UUID).
      const mediaMatch = p.match(/^\/api\/ad-media\/([0-9a-fA-F-]{36})$/);
      if (mediaMatch && method === 'GET') {
        const r = await query(
          `SELECT ${MEDIA_COLS}, data FROM ad_media WHERE public_id=$1 AND tenant_id=$2`,
          [mediaMatch[1], tid]);
        if (!r.rows.length || !r.rows[0].data) return send(res, 404, { error: 'Mídia não encontrada' });
        const row = r.rows[0];
        const buf = Buffer.from(row.data);
        const ext = row.mime_type === 'image/png' ? 'png' : row.mime_type === 'image/webp' ? 'webp'
          : row.mime_type.startsWith('video/') ? 'mp4' : 'jpg';
        const headers = {
          'Content-Type': row.mime_type,
          'Cache-Control': 'private, max-age=3600',
          'Accept-Ranges': 'bytes',
        };
        if (url.searchParams.get('download') === '1') {
          headers['Content-Disposition'] = 'attachment; filename="anuncio-' + row.kind + '-' + row.id + '.' + ext + '"';
        }
        const range = String(req.headers.range || '').match(/^bytes=(\d*)-(\d*)$/);
        if (range && (range[1] || range[2])) {
          const start = range[1] ? Number(range[1]) : Math.max(0, buf.length - Number(range[2]));
          const end = range[1] && range[2] ? Math.min(Number(range[2]), buf.length - 1) : buf.length - 1;
          if (start > end || start >= buf.length) {
            res.writeHead(416, { 'Content-Range': 'bytes */' + buf.length });
            return res.end();
          }
          headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + buf.length;
          headers['Content-Length'] = end - start + 1;
          res.writeHead(206, headers);
          return res.end(buf.subarray(start, end + 1));
        }
        headers['Content-Length'] = buf.length;
        res.writeHead(200, headers);
        return res.end(buf);
      }

      // --- Recebimentos: subconta, saldo, taxas e saque ---
      if (p === '/api/receiving' && method === 'GET') {
        const account = await paymentAccount(tid);
        const ledger = await localLedger(tid);
        let balance = null; let balanceError = null;
        if (account && account.pix_key && account.status === 'active' && OPENPIX_APP_ID) {
          try { balance = await subaccountBalanceCents(account); }
          catch (e) { balanceError = e.message; }
        }
        const withdrawals = await query(
          'SELECT id, amount_cents, fee_cents, net_cents, pix_key, status, detail, created_at, updated_at FROM tenant_withdrawals WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 30',
          [tid]);
        const sales = await query(
          'SELECT id, product_title, amount_cents, platform_fee_cents, seller_amount_cents, group_number, sold_at FROM product_sales WHERE tenant_id=$1 ORDER BY sold_at DESC LIMIT 30',
          [tid]);
        return send(res, 200, {
          configured: !!OPENPIX_APP_ID,
          account: account ? {
            pix_key: account.pix_key, pix_key_type: account.pix_key_type,
            subaccount_name: account.subaccount_name, status: account.status,
            status_detail: account.status_detail,
          } : null,
          plan: plan || 'free',
          platform_fee_pct: platformFeePctFor(plan, account),
          platform_fee_by_plan: PLAN_PLATFORM_FEE_PCT,
          withdrawal_fee_cents: withdrawalFeeFor(account),
          balance_cents: balance, balance_error: balanceError,
          ledger, withdrawals: withdrawals.rows, sales: sales.rows,
          note: 'O recebimento dos seus produtos é processado pela Multi e o saldo fica disponível aqui. O saque vai para a sua chave Pix cadastrada.',
        });
      }
      if (p === '/api/receiving' && (method === 'PUT' || method === 'POST')) {
        if (req.session.role !== 'owner' && !req.session.is_admin) {
          return send(res, 403, { error: 'Só o dono da conta pode cadastrar a chave Pix de recebimento' });
        }
        const body = await readJson(req, 256 * 1024);
        const checked = validPixKey(body.pix_key, body.pix_key_type);
        if (!checked) return send(res, 400, { error: 'Chave Pix inválida — confira o tipo e o valor (CPF/CNPJ, e-mail, telefone ou chave aleatória)' });
        const name = typeof body.subaccount_name === 'string' && body.subaccount_name.trim()
          ? body.subaccount_name.trim().slice(0, 120) : (tenantName || null);
        const current = await paymentAccount(tid);
        const keyChanged = !current || current.pix_key !== checked.key;
        await query(
          `INSERT INTO tenant_payment_accounts (tenant_id, pix_key, pix_key_type, subaccount_name, status)
           VALUES ($1,$2,$3,$4,'pending')
           ON CONFLICT (tenant_id) DO UPDATE SET pix_key=EXCLUDED.pix_key, pix_key_type=EXCLUDED.pix_key_type,
             subaccount_name=EXCLUDED.subaccount_name,
             status=CASE WHEN tenant_payment_accounts.pix_key IS DISTINCT FROM EXCLUDED.pix_key THEN 'pending' ELSE tenant_payment_accounts.status END,
             updated_at=now()`,
          [tid, checked.key, checked.type, name]);
        if (!OPENPIX_APP_ID) {
          return send(res, 200, {
            saved: true, status: 'pending',
            note: 'Chave Pix guardada. Os recebimentos ainda não estão ativos, então seu saldo será ativado quando eles forem ligados.',
          });
        }
        try {
          const account = await ensureSubaccount(tid, tenantName);
          return send(res, 200, {
            saved: true, status: account.status, pix_key: account.pix_key,
            note: 'Recebimentos ativados. As vendas dos seus produtos caem no seu saldo; o saque vai para esta chave Pix.',
          });
        } catch (e) {
          return send(res, 502, { error: 'Chave Pix guardada, mas os recebimentos não foram ativados agora. Tente salvar de novo em instantes.' + e.message, saved: true, status: 'error' });
        }
      }
      const withdrawRetry = p.match(/^\/api\/receiving\/withdrawals\/(\d+)\/retry$/);
      if ((p === '/api/receiving/withdraw' && method === 'POST') || (withdrawRetry && method === 'POST')) {
        if (req.session.role !== 'owner' && !req.session.is_admin) {
          return send(res, 403, { error: 'Só o dono da conta pode sacar' });
        }
        const body = await readJson(req, 256 * 1024);
        let withdrawal = null;
        if (withdrawRetry) {
          const r = await query('SELECT * FROM tenant_withdrawals WHERE id=$1 AND tenant_id=$2', [withdrawRetry[1], tid]);
          if (!r.rows.length) return send(res, 404, { error: 'Saque não encontrado' });
          withdrawal = r.rows[0];
          if (withdrawal.status !== 'fee_debited') {
            return send(res, 409, { error: 'Este saque não está aguardando nova tentativa (status: ' + withdrawal.status + ')' });
          }
        } else {
          const account = await paymentAccount(tid);
          if (!account || !account.pix_key) {
            return send(res, 400, { error: 'Cadastre sua chave Pix em Recebimentos antes de sacar.' });
          }
          if (!OPENPIX_APP_ID) {
            return send(res, 503, { error: 'Recebimentos ainda não estão ativos — nenhum saque foi feito.' });
          }
          let active;
          try { active = await ensureSubaccount(tid, tenantName); }
          catch (e) { return send(res, 502, { error: e.message }); }
          let balance = null;
          try { balance = await subaccountBalanceCents(active); } catch (e) { balance = null; }
          if (balance === null) balance = (await localLedger(tid)).estimated_balance_cents;
          const amount = body.amount_cents === undefined || body.amount_cents === null
            ? balance : body.amount_cents;
          if (!Number.isInteger(amount) || amount <= 0) {
            return send(res, 400, { error: 'Informe um valor de saque maior que zero (centavos). Saldo atual: ' + brlText(balance) + '.' });
          }
          if (amount > balance) {
            return send(res, 400, { error: 'Valor acima do seu saldo (' + brlText(balance) + ').' });
          }
          const fee = withdrawalFeeFor(active);
          const net = amount - fee;
          if (net <= 0) {
            return send(res, 400, { error: 'O valor precisa ser maior que a taxa de saque de ' + brlText(fee) + '.' });
          }
          if (body.confirm !== true) {
            return send(res, 200, {
              confirm_required: true, amount_cents: amount, fee_cents: fee, net_cents: net,
              pix_key: active.pix_key, balance_cents: balance,
              note: 'Confira: saque de ' + brlText(amount) + ' do seu saldo, taxa de saque de '
                + brlText(fee) + ', você recebe ' + brlText(net) + ' na chave Pix ' + active.pix_key + '.',
            });
          }
          const ins = await query(
            `INSERT INTO tenant_withdrawals (tenant_id, amount_cents, fee_cents, net_cents, pix_key, status)
             VALUES ($1,$2,$3,$4,$5,'requested') RETURNING *`,
            [tid, amount, fee, net, active.pix_key]);
          withdrawal = ins.rows[0];
          if (fee > 0) {
            try {
              await wooviRequest('POST',
                '/api/v1/subaccount/' + encodeURIComponent(active.pix_key) + '/debit',
                { value: fee, description: 'md-withdraw-' + withdrawal.id + ' taxa de saque' });
            } catch (e) {
              await query("UPDATE tenant_withdrawals SET status='failed', detail=$1, updated_at=now() WHERE id=$2",
                [('Taxa de saque não debitada: ' + e.message).slice(0, 500), withdrawal.id]);
              return send(res, 502, { error: 'Não foi possível concluir o saque agora — nenhum valor saiu.' + e.message });
            }
            const upd = await query(
              "UPDATE tenant_withdrawals SET status='fee_debited', updated_at=now() WHERE id=$1 RETURNING *",
              [withdrawal.id]);
            withdrawal = upd.rows[0];
          }
        }
        try {
          await wooviRequest('POST',
            '/api/v1/subaccount/' + encodeURIComponent(withdrawal.pix_key) + '/withdraw',
            { value: withdrawal.net_cents });
        } catch (e) {
          await query('UPDATE tenant_withdrawals SET detail=$1, updated_at=now() WHERE id=$2',
            [e.message.slice(0, 500), withdrawal.id]);
          return send(res, 502, {
            error: 'A taxa de saque já foi debitada, mas o saque não saiu agora. Tente de novo em instantes.' + e.message
              + ' Tente de novo pelo botão de nova tentativa — a taxa não será debitada outra vez.',
            withdrawal_id: withdrawal.id, status: 'fee_debited',
          });
        }
        const done = await query(
          "UPDATE tenant_withdrawals SET status='sent', detail=NULL, updated_at=now() WHERE id=$1 RETURNING *",
          [withdrawal.id]);
        return send(res, 200, {
          withdrawal: done.rows[0],
          note: 'Saque enviado para a chave Pix ' + withdrawal.pix_key + ': ' + brlText(withdrawal.net_cents)
            + ' (taxa de saque de ' + brlText(withdrawal.fee_cents) + ' já descontada).',
        });
      }
      // Taxas por tenant: só o administrador da plataforma ajusta.
      const feesMatch = p.match(/^\/api\/admin\/tenants\/(\d+)\/fees$/);
      if (feesMatch && (method === 'PUT' || method === 'PATCH')) {
        if (!req.session.is_admin) return send(res, 403, { error: 'Acesso restrito — área do administrador' });
        const body = await readJson(req, 256 * 1024);
        const pct = body.platform_fee_pct === undefined ? undefined : body.platform_fee_pct;
        const wfee = body.withdrawal_fee_cents === undefined ? undefined : body.withdrawal_fee_cents;
        if (pct !== undefined && pct !== null && (!Number.isFinite(Number(pct)) || Number(pct) < 0 || Number(pct) > 100)) {
          return send(res, 400, { error: 'platform_fee_pct inválido (0 a 100 ou null para o padrão do plano)' });
        }
        if (wfee !== undefined && wfee !== null && (!Number.isInteger(wfee) || wfee < 0)) {
          return send(res, 400, { error: 'withdrawal_fee_cents inválido (centavos >= 0 ou null para o padrão)' });
        }
        const tenant = await query('SELECT id, plan FROM tenants WHERE id=$1', [feesMatch[1]]);
        if (!tenant.rows.length) return send(res, 404, { error: 'Conta não encontrada' });
        const cur = await paymentAccount(Number(feesMatch[1]));
        await query(
          `INSERT INTO tenant_payment_accounts (tenant_id, platform_fee_pct, withdrawal_fee_cents)
           VALUES ($1,$2,$3)
           ON CONFLICT (tenant_id) DO UPDATE SET platform_fee_pct=EXCLUDED.platform_fee_pct,
             withdrawal_fee_cents=EXCLUDED.withdrawal_fee_cents, updated_at=now()`,
          [feesMatch[1],
           pct === undefined ? (cur ? cur.platform_fee_pct : null) : pct,
           wfee === undefined ? (cur ? cur.withdrawal_fee_cents : null) : wfee]);
        const account = await paymentAccount(Number(feesMatch[1]));
        return send(res, 200, {
          tenant_id: Number(feesMatch[1]),
          platform_fee_pct: platformFeePctFor(tenant.rows[0].plan, account),
          withdrawal_fee_cents: withdrawalFeeFor(account),
        });
      }
      return send(res, 404, { error: 'Não encontrado' });
    } catch (e) { return serverError(res, e); }
  }

  // --- Solução de afiliados (lojista; tenant isolado, CSRF na guarda acima) ---
  // Sem limite de plano nesta base: afiliado não é revendedor (resellers tem
  // limite próprio) e nenhum plano promete teto de afiliados ainda.
  const affiliateRoute = p === '/api/affiliate-program' || p.startsWith('/api/affiliates') ||
    p === '/api/ads' || p.startsWith('/api/ads/') ||
    p === '/api/affiliate-sales' || p.startsWith('/api/affiliate-sales/') ||
    p === '/api/affiliate-payouts';
  if (affiliateRoute) {
    if (!requireDb(res)) return;
    const tid = req.session.tenantId;
    try {
      await ensureAffiliateSchema();
      await ensurePhotoAdSchema();
      await ensureProductSchema();
      await ensureAffiliatePaymentSchema();

      if (p === '/api/affiliate-program' && method === 'GET') {
        const r = await query('SELECT affiliate_enabled, affiliate_entry_fee_enabled, affiliate_entry_fee_cents FROM tenants WHERE id=$1', [tid]);
        if (!r.rows.length) return send(res, 404, { error: 'Conta não encontrada' });
        return send(res, 200, r.rows[0]);
      }
      if (p === '/api/affiliate-program' && (method === 'PUT' || method === 'PATCH')) {
        const body = await readJson(req, 256 * 1024);
        const sets = []; const vals = [];
        if (body.affiliate_enabled !== undefined) { sets.push('affiliate_enabled=$' + (vals.length + 1)); vals.push(body.affiliate_enabled === true); }
        if (body.affiliate_entry_fee_enabled !== undefined) { sets.push('affiliate_entry_fee_enabled=$' + (vals.length + 1)); vals.push(body.affiliate_entry_fee_enabled === true); }
        if (body.affiliate_entry_fee_cents !== undefined) {
          if (!Number.isInteger(body.affiliate_entry_fee_cents) || body.affiliate_entry_fee_cents < 0) return send(res, 400, { error: 'Taxa de entrada inválida (centavos, >= 0)' });
          sets.push('affiliate_entry_fee_cents=$' + (vals.length + 1)); vals.push(body.affiliate_entry_fee_cents);
        }
        if (!sets.length) return send(res, 400, { error: 'Nenhum campo válido' });
        const r = await query(`UPDATE tenants SET ${sets.join(',')} WHERE id=$${vals.length + 1} RETURNING affiliate_enabled, affiliate_entry_fee_enabled, affiliate_entry_fee_cents`, [...vals, tid]);
        return send(res, 200, r.rows[0]);
      }

      // Afiliados: CRUD + acumulado na listagem e mix no summary
      const affSummary = p.match(/^\/api\/affiliates\/(\d+)\/summary$/);
      if (affSummary && method === 'GET') {
        const r = await query(`SELECT a.*, ${AFFILIATE_TOTALS_SQL}, apa.status AS receiving_status FROM affiliates a LEFT JOIN affiliate_payment_accounts apa ON apa.affiliate_id=a.id AND apa.tenant_id=a.tenant_id WHERE a.id=$1 AND a.tenant_id=$2`, [affSummary[1], tid]);
        if (!r.rows.length) return send(res, 404, { error: 'Afiliado não encontrado' });
        const mix = await query(
          `SELECT COALESCE(s.product_title,'') AS product_title, s.marketplace, count(*)::int AS sales_count,
                  COALESCE(sum(s.sale_amount_cents),0)::bigint AS total_sold_cents,
                  COALESCE(sum(s.commission_cents),0)::bigint AS commission_cents
             FROM affiliate_sales s
            WHERE s.affiliate_id=$1 AND s.tenant_id=$2 AND s.status<>'cancelled'
            GROUP BY s.product_title, s.marketplace
            ORDER BY sales_count DESC, total_sold_cents DESC`,
          [affSummary[1], tid]);
        return send(res, 200, {
          affiliate: affiliateRow(r.rows[0]),
          product_mix: mix.rows.map((m) => Object.assign({}, m, {
            sales_count: Number(m.sales_count), total_sold_cents: Number(m.total_sold_cents), commission_cents: Number(m.commission_cents),
          })),
        });
      }
      const affInvite = p.match(/^\/api\/affiliates\/(\d+)\/invite$/);
      if (affInvite && method === 'POST') {
        const r = await query('SELECT * FROM affiliates WHERE id=$1 AND tenant_id=$2', [affInvite[1], tid]);
        if (!r.rows.length) return send(res, 404, { error: 'Afiliado não encontrado' });
        const affiliate = r.rows[0];
        const token = await createAuthToken({
          purpose: 'affiliate_invite', tenantId: tid, affiliateId: affiliate.id,
          ttlMs: 7 * 24 * 60 * 60 * 1000,
        });
        const inviteUrl = publicBaseUrl(req) + '/afiliado.html?invite=' + token;
        let emailSent = false;
        let emailError = null;
        if (affiliate.email && smtpConfigured()) {
          try {
            await sendEmail({
              to: affiliate.email,
              subject: 'Seu acesso de afiliado — ' + (req.session.tenant.name || 'Multi Divulgadora'),
              text: 'Olá, ' + affiliate.name + '!\n\n'
                + 'Você foi cadastrado como afiliado da loja ' + (req.session.tenant.name || '') + '.\n'
                + 'Abra o link abaixo em até 7 dias, defina sua senha e acompanhe suas vendas e comissões:\n\n'
                + inviteUrl,
            });
            emailSent = true;
          } catch (e) { emailError = e.message; }
        }
        return send(res, 201, {
          invite_url: inviteUrl,
          expires_in_days: 7,
          email_sent: emailSent,
          note: emailSent
            ? 'Convite enviado por e-mail. O link também pode ser compartilhado no WhatsApp; ele vale por 7 dias e só pode ser usado uma vez.'
            : 'Compartilhe este link com o afiliado (WhatsApp ou e-mail): ele vale por 7 dias, só pode ser usado uma vez e é onde ele define a senha.'
              + (emailError ? ' O envio por e-mail falhou: ' + emailError : ''),
        });
      }
      const affMatch = p.match(/^\/api\/affiliates(?:\/(\d+))?$/);
      if (affMatch) {
        const id = affMatch[1];
        if (method === 'GET' && !id) {
          const r = await query(`SELECT a.*, ${AFFILIATE_TOTALS_SQL}, apa.status AS receiving_status FROM affiliates a LEFT JOIN affiliate_payment_accounts apa ON apa.affiliate_id=a.id AND apa.tenant_id=a.tenant_id WHERE a.tenant_id=$1 ORDER BY a.group_number NULLS LAST, a.created_at`, [tid]);
          return send(res, 200, r.rows.map(affiliateRow));
        }
        if (method === 'GET' && id) {
          const r = await query(`SELECT a.*, ${AFFILIATE_TOTALS_SQL}, apa.status AS receiving_status FROM affiliates a LEFT JOIN affiliate_payment_accounts apa ON apa.affiliate_id=a.id AND apa.tenant_id=a.tenant_id WHERE a.id=$1 AND a.tenant_id=$2`, [id, tid]);
          if (!r.rows.length) return send(res, 404, { error: 'Afiliado não encontrado' });
          return send(res, 200, affiliateRow(r.rows[0]));
        }
        if (method === 'POST' || ((method === 'PUT' || method === 'PATCH') && id)) {
          const body = await readJson(req, 256 * 1024);
          const data = {};
          if (body.name !== undefined) {
            const n = String(body.name).trim();
            if (n.length < 1 || n.length > 120) return send(res, 400, { error: 'Nome do afiliado obrigatório (1 a 120 caracteres)' });
            data.name = n;
          }
          if (body.email !== undefined) {
            const e = body.email === null || body.email === '' ? null : String(body.email).trim().toLowerCase();
            if (e !== null && !validEmail(e)) return send(res, 400, { error: 'E-mail inválido' });
            data.email = e;
          }
          if (body.whatsapp !== undefined) {
            if (body.whatsapp === null || body.whatsapp === '') data.whatsapp = null;
            else {
              const w = digits(body.whatsapp);
              if (w.length < 10 || w.length > 11) return send(res, 400, { error: 'WhatsApp inválido (10 ou 11 dígitos com DDD)' });
              data.whatsapp = w;
            }
          }
          if (body.commission_pct !== undefined) {
            const pct = validCommissionPct(body.commission_pct);
            if (pct === null) return send(res, 400, { error: 'Comissão inválida (0 a 100%)' });
            data.commission_pct = pct;
          }
          if (body.status !== undefined) {
            if (!['active', 'paused', 'pending_payment'].includes(body.status)) return send(res, 400, { error: 'Status inválido (active, paused ou pending_payment)' });
            data.status = body.status;
          }
          if (body.group_number !== undefined) {
            if (body.group_number === null || body.group_number === '') data.group_number = null;
            else if (!Number.isInteger(body.group_number) || body.group_number <= 0) return send(res, 400, { error: 'Número do grupo inválido (inteiro > 0)' });
            else data.group_number = body.group_number;
          }
          if (body.group_label !== undefined) data.group_label = body.group_label === null ? null : String(body.group_label).trim().slice(0, 80) || null;
          if (body.user_id !== undefined) {
            if (body.user_id === null) data.user_id = null;
            else if (!isInt(body.user_id) || !(await refBelongs('users', body.user_id, tid))) return send(res, 400, { error: 'Usuário não encontrado ou de outra conta' });
            else data.user_id = Number(body.user_id);
          }
          try {
            if (method === 'POST') {
              if (!data.name) return send(res, 400, { error: 'Nome do afiliado obrigatório' });
              if (data.commission_pct === undefined) data.commission_pct = 0;
              const prog = await query(
                'SELECT affiliate_entry_fee_enabled, affiliate_entry_fee_cents FROM tenants WHERE id=$1', [tid]);
              const feeCents = prog.rows.length && prog.rows[0].affiliate_entry_fee_enabled
                ? Number(prog.rows[0].affiliate_entry_fee_cents || 0) : 0;
              if (feeCents > 0 && data.status === undefined) {
                data.status = 'pending_payment';
                data.entry_fee_amount_cents = feeCents;
              }
              if (data.group_number === undefined) {
                const next = await query('SELECT COALESCE(max(group_number),0)+1 AS n FROM affiliates WHERE tenant_id=$1', [tid]);
                data.group_number = Number(next.rows[0].n);
              }
              const keys = Object.keys(data);
              const r = await query(`INSERT INTO affiliates (${keys.join(',')},tenant_id) VALUES (${keys.map((_, i) => '$' + (i + 1)).join(',')},$${keys.length + 1}) RETURNING *`, [...keys.map((k) => data[k]), tid]);
              return send(res, 201, affiliateRow(Object.assign({}, r.rows[0], { sales_count: 0, total_sold_cents: 0, commission_accumulated_cents: 0, commission_pending_cents: 0, paid_total_cents: 0 })));
            }
            if (!Object.keys(data).length) return send(res, 400, { error: 'Nenhum campo válido' });
            const keys = Object.keys(data);
            const r = await query(`UPDATE affiliates SET ${keys.map((k, i) => k + '=$' + (i + 1)).join(',')} WHERE id=$${keys.length + 1} AND tenant_id=$${keys.length + 2} RETURNING id`, [...keys.map((k) => data[k]), id, tid]);
            if (!r.rows.length) return send(res, 404, { error: 'Afiliado não encontrado' });
            const full = await query(`SELECT a.*, ${AFFILIATE_TOTALS_SQL}, apa.status AS receiving_status FROM affiliates a LEFT JOIN affiliate_payment_accounts apa ON apa.affiliate_id=a.id AND apa.tenant_id=a.tenant_id WHERE a.id=$1 AND a.tenant_id=$2`, [id, tid]);
            return send(res, 200, affiliateRow(full.rows[0]));
          } catch (e) {
            if (e && e.code === '23505') return send(res, 409, { error: 'Já existe afiliado com esse número de grupo ou e-mail nesta conta' });
            throw e;
          }
        }
        if (method === 'DELETE' && id) {
          const r = await query('DELETE FROM affiliates WHERE id=$1 AND tenant_id=$2 RETURNING id', [id, tid]);
          if (!r.rows.length) return send(res, 404, { error: 'Afiliado não encontrado' });
          return send(res, 200, { deleted: true });
        }
      }

      // Banco de anúncios
      const adMatch = p.match(/^\/api\/ads(?:\/(\d+))?$/);
      if (adMatch) {
        const id = adMatch[1];
        if (method === 'GET' && !id) {
          const onlyActive = url.searchParams.get('active') === 'true';
          const r = await query(`SELECT * FROM ad_catalog WHERE tenant_id=$1 ${onlyActive ? 'AND active=true' : ''} ORDER BY created_at DESC LIMIT 200`, [tid]);
          return send(res, 200, r.rows);
        }
        if (method === 'GET' && id) {
          const r = await query('SELECT * FROM ad_catalog WHERE id=$1 AND tenant_id=$2', [id, tid]);
          if (!r.rows.length) return send(res, 404, { error: 'Anúncio não encontrado' });
          return send(res, 200, r.rows[0]);
        }
        if (method === 'POST' || ((method === 'PUT' || method === 'PATCH') && id)) {
          const body = await readJson(req, 256 * 1024);
          const data = {};
          if (body.title !== undefined) {
            const t = String(body.title).trim();
            if (t.length < 1 || t.length > 200) return send(res, 400, { error: 'Título do anúncio obrigatório (1 a 200 caracteres)' });
            data.title = t;
          }
          if (body.description !== undefined) data.description = body.description === null ? null : String(body.description).slice(0, 2000);
          for (const f of ['image_url', 'product_url']) {
            if (body[f] !== undefined) {
              if (body[f] === null || body[f] === '') data[f] = null;
              else if (!isHttpUrl(body[f])) return send(res, 400, { error: 'URL inválida em ' + f + ' — use http:// ou https://' });
              else data[f] = String(body[f]).trim();
            }
          }
          if (body.marketplace !== undefined) {
            if (!AFFILIATE_MARKETPLACES.includes(body.marketplace)) return send(res, 400, { error: 'Marketplace inválido (shopee, tiktok, mercado_livre ou outro)' });
            data.marketplace = body.marketplace;
          }
          if (body.price_cents !== undefined) {
            if (!Number.isInteger(body.price_cents) || body.price_cents < 0) return send(res, 400, { error: 'Preço inválido (centavos, >= 0)' });
            data.price_cents = body.price_cents;
          }
          if (body.commission_base_cents !== undefined) {
            if (body.commission_base_cents === null) data.commission_base_cents = null;
            else if (!Number.isInteger(body.commission_base_cents) || body.commission_base_cents < 0) return send(res, 400, { error: 'Base de comissão inválida (centavos, >= 0)' });
            else data.commission_base_cents = body.commission_base_cents;
          }
          if (body.active !== undefined) data.active = body.active === true;
          if (body.category !== undefined) data.category = body.category === null ? null : String(body.category).trim().slice(0, 80) || null;
          if (body.post_text !== undefined) data.post_text = body.post_text === null ? null : String(body.post_text).slice(0, 2000);
          if (method === 'POST') {
            if (!data.title) return send(res, 400, { error: 'Título do anúncio obrigatório' });
            const keys = Object.keys(data);
            const r = await query(`INSERT INTO ad_catalog (${keys.join(',')},tenant_id) VALUES (${keys.map((_, i) => '$' + (i + 1)).join(',')},$${keys.length + 1}) RETURNING *`, [...keys.map((k) => data[k]), tid]);
            return send(res, 201, r.rows[0]);
          }
          if (!Object.keys(data).length) return send(res, 400, { error: 'Nenhum campo válido' });
          const keys = Object.keys(data);
          const r = await query(`UPDATE ad_catalog SET ${keys.map((k, i) => k + '=$' + (i + 1)).join(',')} WHERE id=$${keys.length + 1} AND tenant_id=$${keys.length + 2} RETURNING *`, [...keys.map((k) => data[k]), id, tid]);
          if (!r.rows.length) return send(res, 404, { error: 'Anúncio não encontrado' });
          return send(res, 200, r.rows[0]);
        }
        if (method === 'DELETE' && id) {
          const r = await query('DELETE FROM ad_catalog WHERE id=$1 AND tenant_id=$2 RETURNING id', [id, tid]);
          if (!r.rows.length) return send(res, 404, { error: 'Anúncio não encontrado' });
          return send(res, 200, { deleted: true });
        }
      }

      // Vendas do afiliado (manual hoje; importação depois pelo external_order_id)
      const saleMatch = p.match(/^\/api\/affiliate-sales(?:\/(\d+))?$/);
      if (saleMatch) {
        const id = saleMatch[1];
        if (method === 'GET' && !id) {
          const where = ['s.tenant_id=$1']; const vals = [tid];
          if (url.searchParams.get('affiliate_id')) { vals.push(url.searchParams.get('affiliate_id')); where.push('s.affiliate_id=$' + vals.length); }
          if (url.searchParams.get('status')) { vals.push(url.searchParams.get('status')); where.push('s.status=$' + vals.length); }
          if (url.searchParams.get('marketplace')) { vals.push(url.searchParams.get('marketplace')); where.push('s.marketplace=$' + vals.length); }
          const r = await query(
            `SELECT s.*, a.name AS affiliate_name, a.group_number FROM affiliate_sales s
               JOIN affiliates a ON a.id=s.affiliate_id
              WHERE ${where.join(' AND ')} ORDER BY s.sold_at DESC, s.id DESC LIMIT 200`, vals);
          return send(res, 200, r.rows.map((row) => Object.assign({}, row, { commission_pct: Number(row.commission_pct) })));
        }
        if (method === 'POST' && !id) {
          const body = await readJson(req, 256 * 1024);
          let affiliate = null;
          if (body.affiliate_id !== undefined && body.affiliate_id !== null) {
            if (!isInt(body.affiliate_id)) return send(res, 400, { error: 'affiliate_id inválido' });
            const r = await query('SELECT * FROM affiliates WHERE id=$1 AND tenant_id=$2', [body.affiliate_id, tid]);
            affiliate = r.rows[0] || null;
          } else if (body.group_number !== undefined && body.group_number !== null) {
            if (!Number.isInteger(body.group_number) || body.group_number <= 0) return send(res, 400, { error: 'group_number inválido (inteiro > 0)' });
            const r = await query('SELECT * FROM affiliates WHERE tenant_id=$1 AND group_number=$2', [tid, body.group_number]);
            affiliate = r.rows[0] || null;
          } else {
            return send(res, 400, { error: 'Informe affiliate_id ou group_number' });
          }
          if (!affiliate) return send(res, 404, { error: 'Afiliado não encontrado nesta conta' });
          let ad = null;
          if (body.ad_id !== undefined && body.ad_id !== null) {
            if (!isInt(body.ad_id)) return send(res, 400, { error: 'ad_id inválido' });
            const r = await query('SELECT * FROM ad_catalog WHERE id=$1 AND tenant_id=$2', [body.ad_id, tid]);
            ad = r.rows[0] || null;
            if (!ad) return send(res, 404, { error: 'Anúncio não encontrado nesta conta' });
          }
          const amount = Number.isInteger(body.sale_amount_cents) ? body.sale_amount_cents : (ad ? ad.price_cents : null);
          if (amount === null || amount < 0) return send(res, 400, { error: 'Informe sale_amount_cents (centavos, >= 0) ou um anúncio com preço' });
          const title = (typeof body.product_title === 'string' && body.product_title.trim()) ? body.product_title.trim().slice(0, 200) : (ad ? ad.title : null);
          if (!title) return send(res, 400, { error: 'Informe product_title ou ad_id' });
          const marketplace = body.marketplace !== undefined ? body.marketplace : (ad ? ad.marketplace : 'outro');
          if (!AFFILIATE_MARKETPLACES.includes(marketplace)) return send(res, 400, { error: 'Marketplace inválido (shopee, tiktok, mercado_livre ou outro)' });
          const status = body.status !== undefined ? body.status : 'pending';
          if (!['pending', 'confirmed', 'paid', 'cancelled'].includes(status)) return send(res, 400, { error: 'Status inválido' });
          const paidViaBalance = status === 'paid' && body.paid_via === 'balance';
          if (body.paid_via !== undefined && body.paid_via !== null && !['manual', 'balance'].includes(body.paid_via)) {
            return send(res, 400, { error: 'paid_via inválido (manual ou balance)' });
          }
          if (paidViaBalance) {
            const acct = await affiliatePaymentAccount(affiliate.id, tid);
            if (!acct || acct.status !== 'active') {
              return send(res, 409, { error: 'Este afiliado ainda não ativou o saldo com a chave Pix dele — a comissão segue para acerto manual.' });
            }
          }
          const pct = Number(affiliate.commission_pct);
          const base = Number.isInteger(body.commission_base_cents) ? body.commission_base_cents
            : (ad && ad.commission_base_cents !== null && body.sale_amount_cents === undefined ? ad.commission_base_cents : amount);
          const commissionCents = Math.round(base * pct / 100);
          const externalId = typeof body.external_order_id === 'string' && body.external_order_id.trim() ? body.external_order_id.trim().slice(0, 120) : null;
          const soldAt = typeof body.sold_at === 'string' && !Number.isNaN(Date.parse(body.sold_at)) ? new Date(body.sold_at) : new Date();
          try {
            const r = await query(
              `INSERT INTO affiliate_sales (tenant_id, affiliate_id, ad_id, marketplace, external_order_id, product_title, sale_amount_cents, commission_pct, commission_cents, status, commission_paid_via, commission_paid_at, sold_at)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
              [tid, affiliate.id, ad ? ad.id : null, marketplace, externalId, title, amount, pct, commissionCents, status,
               status === 'paid' ? (paidViaBalance ? 'balance' : 'manual') : null,
               status === 'paid' ? new Date() : null, soldAt]);
            if (paidViaBalance) {
              await query(
                'INSERT INTO affiliate_payouts (tenant_id, affiliate_id, amount_cents, method, note) VALUES ($1,$2,$3,$4,$5)',
                [tid, affiliate.id, commissionCents, 'balance',
                 'Comissão da venda #' + r.rows[0].id + ' marcada como paga pelo saldo (registro de conciliação, sem transferência nova)']);
            }
            return send(res, 201, Object.assign({}, r.rows[0], {
              commission_pct: Number(r.rows[0].commission_pct), affiliate_name: affiliate.name, group_number: affiliate.group_number,
              note: paidViaBalance ? 'Marcada como paga pelo saldo do afiliado. Nenhuma transferência nova foi feita — é o registro de conciliação.' : undefined,
            }));
          } catch (e) {
            if (e && e.code === '23505') return send(res, 409, { error: 'Já existe venda com esse external_order_id nesta conta' });
            throw e;
          }
        }
        if ((method === 'PUT' || method === 'PATCH') && id) {
          const body = await readJson(req, 256 * 1024);
          if (!['pending', 'confirmed', 'paid', 'cancelled'].includes(body.status)) return send(res, 400, { error: 'Status inválido (pending, confirmed, paid ou cancelled)' });
          if (body.paid_via !== undefined && body.paid_via !== null && !['manual', 'balance'].includes(body.paid_via)) {
            return send(res, 400, { error: 'paid_via inválido (manual ou balance)' });
          }
          const cur = await query('SELECT * FROM affiliate_sales WHERE id=$1 AND tenant_id=$2', [id, tid]);
          if (!cur.rows.length) return send(res, 404, { error: 'Venda não encontrada' });
          const sale = cur.rows[0];
          const paidViaBalance = body.status === 'paid' && body.paid_via === 'balance';
          if (paidViaBalance && !(sale.status === 'paid' && sale.commission_paid_via === 'balance')) {
            const acct = await affiliatePaymentAccount(sale.affiliate_id, tid);
            if (!acct || acct.status !== 'active') {
              return send(res, 409, { error: 'Este afiliado ainda não ativou o saldo com a chave Pix dele — a comissão segue para acerto manual.' });
            }
          }
          const r = await query(
            `UPDATE affiliate_sales SET status=$1,
               commission_paid_via=CASE WHEN $1='paid' THEN $2 ELSE NULL END,
               commission_paid_at=CASE WHEN $1='paid' THEN COALESCE(commission_paid_at, now()) ELSE NULL END
             WHERE id=$3 AND tenant_id=$4 RETURNING *`,
            [body.status,
             body.status === 'paid' ? (paidViaBalance ? 'balance' : (sale.commission_paid_via || 'manual')) : null,
             id, tid]);
          if (paidViaBalance && !(sale.status === 'paid' && sale.commission_paid_via === 'balance')) {
            await query(
              'INSERT INTO affiliate_payouts (tenant_id, affiliate_id, amount_cents, method, note) VALUES ($1,$2,$3,$4,$5)',
              [tid, sale.affiliate_id, sale.commission_cents, 'balance',
               'Comissão da venda #' + sale.id + ' marcada como paga pelo saldo (registro de conciliação, sem transferência nova)']);
          }
          return send(res, 200, Object.assign({}, r.rows[0], {
            commission_pct: Number(r.rows[0].commission_pct),
            note: paidViaBalance ? 'Marcada como paga pelo saldo do afiliado. Nenhuma transferência nova foi feita — é o registro de conciliação.' : undefined,
          }));
        }
      }

      // Pagamentos manuais ao afiliado (registro; transferência é fora daqui)
      if (p === '/api/affiliate-payouts') {
        if (method === 'GET') {
          const where = ['p.tenant_id=$1']; const vals = [tid];
          if (url.searchParams.get('affiliate_id')) { vals.push(url.searchParams.get('affiliate_id')); where.push('p.affiliate_id=$' + vals.length); }
          const r = await query(
            `SELECT p.*, a.name AS affiliate_name, a.group_number FROM affiliate_payouts p
               JOIN affiliates a ON a.id=p.affiliate_id
              WHERE ${where.join(' AND ')} ORDER BY p.paid_at DESC, p.id DESC LIMIT 200`, vals);
          return send(res, 200, r.rows);
        }
        if (method === 'POST') {
          const body = await readJson(req, 256 * 1024);
          if (!isInt(body.affiliate_id)) return send(res, 400, { error: 'affiliate_id inválido' });
          const aff = await query('SELECT id FROM affiliates WHERE id=$1 AND tenant_id=$2', [body.affiliate_id, tid]);
          if (!aff.rows.length) return send(res, 404, { error: 'Afiliado não encontrado nesta conta' });
          if (!Number.isInteger(body.amount_cents) || body.amount_cents <= 0) return send(res, 400, { error: 'Valor do pagamento inválido (centavos, > 0)' });
          const methodPay = body.method !== undefined ? body.method : 'manual';
          if (!['zoop', 'manual', 'pix', 'outro', 'balance'].includes(methodPay)) return send(res, 400, { error: 'Método inválido (zoop, manual, pix, outro ou balance)' });
          const paidAt = typeof body.paid_at === 'string' && !Number.isNaN(Date.parse(body.paid_at)) ? new Date(body.paid_at) : new Date();
          const r = await query(
            'INSERT INTO affiliate_payouts (tenant_id, affiliate_id, amount_cents, method, note, paid_at) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *',
            [tid, body.affiliate_id, body.amount_cents, methodPay, typeof body.note === 'string' ? body.note.slice(0, 500) : null, paidAt]);
          return send(res, 201, r.rows[0]);
        }
      }
      return send(res, 404, { error: 'Não encontrado' });
    } catch (e) { return serverError(res, e); }
  }


  // --- WhatsApp/Evolution: conectar (QR), status, desconectar, grupos ---
  // Sessão + CSRF já garantidos pela guarda /api/*. Mutações: só o dono da
  // conta (ou admin), igual ao checkout. Sem EVOLUTION_API_KEY: 503 honesto.
  const waAction = p.match(/^\/api\/whatsapp-connections\/(\d+)\/(connect|status|disconnect|sync-groups)$/);
  if (waAction && (method === 'POST' || (method === 'GET' && waAction[2] === 'status'))) {
    if (!requireDb(res)) return;
    const connId = waAction[1]; const action = waAction[2];
    try {
      await ensureWhatsappSchema();
      const cr = await query('SELECT id, tenant_id, label, phone, provider, status, instance_name FROM whatsapp_connections WHERE id=$1 AND tenant_id=$2', [connId, req.session.tenantId]);
      if (!cr.rows.length) return send(res, 404, { error: 'Conexão não encontrada ou de outra conta' });
      const conn = cr.rows[0];
      if (action === 'status') {
        if (!evolutionConfigured()) return send(res, 200, { id: conn.id, status: conn.status, provider_configured: false });
        try {
          const status = await refreshConnectionStatus(conn);
          return send(res, 200, { id: conn.id, status, provider_configured: true });
        } catch (e) {
          if (e.unreachable) return send(res, 200, { id: conn.id, status: conn.status, provider_configured: true, provider_reachable: false });
          throw e;
        }
      }
      if (req.session.role !== 'owner' && !req.session.is_admin) return send(res, 403, { error: 'Só o dono da conta pode gerenciar a conexão de WhatsApp' });
      if (!evolutionConfigured()) return send(res, 503, { error: 'Provedor de WhatsApp não configurado (EVOLUTION_API_KEY) — a conexão segue aguardando provedor.', provider_configured: false });
      if (action === 'connect') {
        const { instanceName, qr } = await ensureEvolutionInstance(conn);
        conn.instance_name = instanceName;
        const current = await refreshConnectionStatus(conn).catch((e) => { if (e.unreachable) throw e; return 'disconnected'; });
        if (current === 'connected') return send(res, 200, { id: conn.id, status: 'connected', qr_base64: null, provider_configured: true });
        let qrBase64 = qr;
        if (!qrBase64) {
          const data = await evolutionRequest('GET', '/instance/connect/' + encodeURIComponent(instanceName));
          qrBase64 = extractQrBase64(data);
          const st = mapEvolutionState(data);
          if (st === 'connected') {
            await query("UPDATE whatsapp_connections SET status='connected' WHERE id=$1", [conn.id]);
            return send(res, 200, { id: conn.id, status: 'connected', qr_base64: null, provider_configured: true });
          }
        }
        await query("UPDATE whatsapp_connections SET status='connecting' WHERE id=$1", [conn.id]);
        return send(res, 200, { id: conn.id, status: 'connecting', qr_base64: qrBase64, provider_configured: true });
      }
      if (action === 'disconnect') {
        if (conn.instance_name) {
          // Logout + delete, melhor esforço: mesmo se a Evolution falhar,
          // o status local volta para desconectado (nada finge conectado).
          try { await evolutionRequest('DELETE', '/instance/logout/' + encodeURIComponent(conn.instance_name)); } catch (e) { /* segue */ }
          try { await evolutionRequest('DELETE', '/instance/delete/' + encodeURIComponent(conn.instance_name)); } catch (e) { /* segue */ }
        }
        await query("UPDATE whatsapp_connections SET status='disconnected' WHERE id=$1", [conn.id]);
        return send(res, 200, { id: conn.id, status: 'disconnected', provider_configured: true });
      }
      if (action === 'sync-groups') {
        if (!conn.instance_name) return send(res, 409, { error: 'Conecte o número pelo QR Code antes de sincronizar os grupos.' });
        const status = await refreshConnectionStatus(conn);
        if (status !== 'connected') return send(res, 409, { error: 'Número não conectado — escaneie o QR Code e tente de novo.' });
        // Buscar grupos pode demorar minutos na primeira vez: roda em
        // segundo plano e responde já, senão o nginx corta em 502.
        if (syncingConnections.has(conn.id)) return send(res, 202, { started: true, already: true, groups_limit: req.session.is_admin ? null : planOf(req.session.tenant.plan).groups_limit });
        syncingConnections.add(conn.id);
        const tenantId = req.session.tenantId;
        const limit = req.session.is_admin ? Infinity : planOf(req.session.tenant.plan).groups_limit;
        (async () => {
        try {
        const data = await evolutionRequest('GET', '/group/fetchAllGroups/' + encodeURIComponent(conn.instance_name) + '?getParticipants=false', undefined, 300000);
        const groups = Array.isArray(data) ? data : (data && Array.isArray(data.groups) ? data.groups : []);
        const existing = await query('SELECT id, group_jid FROM whatsapp_groups WHERE tenant_id=$1', [tenantId]);
        const byJid = new Map(existing.rows.filter((g) => g.group_jid).map((g) => [g.group_jid, g.id]));
        let total = existing.rows.length; let imported = 0; let updated = 0; let skipped = 0;
        for (const g of groups) {
          const jid = String(g.id || g.groupJid || '');
          if (!jid.endsWith('@g.us')) continue;
          const name = String(g.subject || g.name || 'Grupo sem nome').slice(0, 200);
          const members = Number.isInteger(g.size) ? g.size : (Array.isArray(g.participants) ? g.participants.length : 0);
          if (byJid.has(jid)) {
            await query('UPDATE whatsapp_groups SET name=$1, member_count=$2, connection_id=$3 WHERE id=$4 AND tenant_id=$5',
              [name, members, conn.id, byJid.get(jid), tenantId]);
            updated++;
          } else if (total < limit) {
            const ins = await query('INSERT INTO whatsapp_groups (tenant_id, connection_id, name, group_jid, member_count) VALUES ($1,$2,$3,$4,$5) RETURNING id',
              [tenantId, conn.id, name, jid, members]);
            byJid.set(jid, ins.rows[0].id);
            total++; imported++;
          } else skipped++;
        }
        console.log('[whatsapp] sync grupos conexão', conn.id, { imported, updated, skipped, total_found: groups.length });
        } catch (e) {
          console.error('[whatsapp] sync grupos falhou conexão', conn.id, e.status || '', e.message);
        } finally { syncingConnections.delete(conn.id); }
        })();
        return send(res, 202, { started: true, groups_limit: Number.isFinite(limit) ? limit : null });
      }
    } catch (e) {
      console.error('[whatsapp] ação falhou:', action, e.status || '', e.message);
      if (e.unreachable) return send(res, 502, { error: 'Evolution API inalcançável no momento — tente novamente em instantes.' });
      if (e.evolution) return send(res, 502, { error: e.message });
      return serverError(res, e);
    }
  }


  // --- Gerenciamento completo do WhatsApp (conversas, grupos, perfil) ---
  const waManage = p.match(/^\/api\/whatsapp-connections\/(\d+)\/manage$/);
  if (waManage && method === 'POST') {
    if (!requireDb(res)) return;
    try {
      await ensureWhatsappSchema();
      const cr = await query('SELECT id, tenant_id, label, phone, status, instance_name FROM whatsapp_connections WHERE id=$1 AND tenant_id=$2', [waManage[1], req.session.tenantId]);
      if (!cr.rows.length) return send(res, 404, { error: 'Conexão não encontrada ou de outra conta' });
      const conn = cr.rows[0];
      const body = await readJson(req, 12 * 1024 * 1024);
      const action = String(body.action || '');
      const readOnly = ['chats','messages','contacts','group-participants','profile','mark-read'].includes(action);
      if (!readOnly && req.session.role !== 'owner' && !req.session.is_admin) return send(res, 403, { error: 'Só o dono da conta pode gerenciar o WhatsApp' });
      if (!evolutionConfigured()) return send(res, 503, { error: 'WhatsApp não configurado no servidor.', provider_configured: false });
      if (!conn.instance_name) return send(res, 409, { error: 'Conecte o número pelo QR Code primeiro.' });
      const inst = encodeURIComponent(conn.instance_name);
      const status = await refreshConnectionStatus(conn).catch((e) => { if (e.unreachable) throw e; return conn.status; });
      if (status !== 'connected') return send(res, 409, { error: 'Número não conectado — escaneie o QR Code e tente de novo.' });
      const jid = typeof body.jid === 'string' ? body.jid.trim() : '';
      const needJid = () => { if (!validWaJid(jid)) { send(res, 400, { error: 'Conversa inválida' }); return false; } return true; };
      const needGroup = () => { if (!jid.endsWith('@g.us') || !validWaJid(jid)) { send(res, 400, { error: 'Grupo inválido' }); return false; } return true; };

      if (action === 'chats') {
        let chats = [];
        try {
          const data = await evolutionRequest('POST', '/chat/findChats/' + inst, {}, 60000);
          const rows = Array.isArray(data) ? data : (data && (data.chats || data.data)) || [];
          chats = rows.map((c) => {
            const cj = c.remoteJid || c.id || (c.key && c.key.remoteJid) || '';
            const last = c.lastMessage || c.message || {};
            return { jid: cj, name: c.pushName || c.name || c.subject || null,
              is_group: String(cj).endsWith('@g.us'),
              unread: Number(c.unreadCount || c.unread || 0) || 0,
              last_text: waTextOf(last) || c.lastMessageText || '',
              last_at: c.updatedAt || c.timestamp || (last && last.messageTimestamp) || null };
          }).filter((c) => validWaJid(c.jid));
        } catch (e) { if (e.unreachable) throw e; /* cai para o histórico local */ }
        if (!chats.length) {
          const r = await query(
            `SELECT chat_jid, MAX(created_at) AS last_at,
                    (ARRAY_AGG(body ORDER BY created_at DESC))[1] AS last_text,
                    (ARRAY_AGG(participant_name ORDER BY created_at DESC))[1] AS name
               FROM whatsapp_messages WHERE tenant_id=$1 AND connection_id=$2
              GROUP BY chat_jid ORDER BY last_at DESC LIMIT 100`, [req.session.tenantId, conn.id]);
          chats = r.rows.map((c) => ({ jid: c.chat_jid, name: c.name, is_group: c.chat_jid.endsWith('@g.us'), unread: 0, last_text: c.last_text || '', last_at: c.last_at }));
        }
        // Nome dos grupos conhecidos localmente quando a Evolution não manda.
        const gr = await query('SELECT group_jid, name FROM whatsapp_groups WHERE tenant_id=$1 AND group_jid IS NOT NULL', [req.session.tenantId]);
        const names = new Map(gr.rows.map((g) => [g.group_jid, g.name]));
        chats.forEach((c) => { if (!c.name && names.has(c.jid)) c.name = names.get(c.jid); });
        return send(res, 200, { chats: chats.slice(0, 100) });
      }
      if (action === 'messages') {
        if (!needJid()) return;
        let messages = [];
        try {
          const data = await evolutionRequest('POST', '/chat/findMessages/' + inst,
            { where: { key: { remoteJid: jid } }, page: 1, offset: 50 }, 60000);
          const rows = Array.isArray(data) ? data : (data && ((data.messages && data.messages.records) || data.records || data.data)) || [];
          messages = rows.map(normalizeWaMessage).filter((m) => m.text || m.mediaType);
        } catch (e) { if (e.unreachable) throw e; }
        if (!messages.length) {
          const r = await query(
            `SELECT wa_message_id AS id, chat_jid AS "remoteJid", participant_jid AS participant,
                    participant_name AS "pushName", direction, body AS text, media_type AS "mediaType", created_at AS timestamp
               FROM whatsapp_messages WHERE tenant_id=$1 AND connection_id=$2 AND chat_jid=$3
              ORDER BY created_at DESC LIMIT 50`, [req.session.tenantId, conn.id, jid]);
          messages = r.rows.reverse().map((m) => Object.assign(m, { fromMe: m.direction === 'out' }));
        } else {
          messages.sort((a, b) => Number(a.timestamp || 0) - Number(b.timestamp || 0));
        }
        return send(res, 200, { messages });
      }
      if (action === 'send') {
        if (!needJid()) return;
        const text = String(body.text || '').trim().slice(0, 4000);
        const media = typeof body.media_base64 === 'string' ? body.media_base64 : '';
        if (!text && !media) return send(res, 400, { error: 'Escreva a mensagem ou anexe uma foto/vídeo.' });
        let result;
        if (media) {
          const m = media.match(/^data:([^;]+);base64,(.+)$/);
          if (!m || m[2].length > 11 * 1024 * 1024) return send(res, 400, { error: 'Arquivo inválido ou grande demais (máx. ~8 MB).' });
          const mediatype = m[1].startsWith('video/') ? 'video' : (m[1].startsWith('audio/') ? 'audio' : (m[1] === 'application/pdf' ? 'document' : 'image'));
          result = await evolutionRequest('POST', '/message/sendMedia/' + inst, {
            number: jid, mediatype, mimetype: m[1], caption: text || undefined,
            media: m[2], fileName: String(body.file_name || 'arquivo').slice(0, 120),
          }, 120000);
        } else {
          result = await evolutionRequest('POST', '/message/sendText/' + inst, { number: jid, text }, 60000);
        }
        const sentId = result && result.key && result.key.id;
        await storeWhatsappMessage(conn.instance_name, { remoteJid: jid, id: sentId, fromMe: true, text, mediaType: media ? 'media' : null }).catch(() => {});
        return send(res, 200, { ok: true, id: sentId || null });
      }
      if (action === 'mark-read') {
        if (!needJid()) return;
        const ids = Array.isArray(body.message_ids) ? body.message_ids.slice(0, 50) : [];
        if (ids.length) {
          await evolutionRequest('POST', '/chat/markMessageAsRead/' + inst, {
            readMessages: ids.map((id) => ({ remoteJid: jid, fromMe: false, id: String(id) })),
          }).catch(() => {});
        }
        return send(res, 200, { ok: true });
      }
      if (action === 'contacts') {
        const data = await evolutionRequest('POST', '/chat/findContacts/' + inst, {}, 60000).catch((e) => { if (e.unreachable) throw e; return []; });
        const rows = Array.isArray(data) ? data : (data && (data.contacts || data.data)) || [];
        return send(res, 200, { contacts: rows.map((c) => ({ jid: c.remoteJid || c.id, name: c.pushName || c.name || null })).filter((c) => validWaJid(c.jid)).slice(0, 200) });
      }
      if (action === 'group-participants') {
        if (!needGroup()) return;
        const data = await evolutionRequest('GET', '/group/participants/' + inst + '?groupJid=' + encodeURIComponent(jid), undefined, 60000);
        const rows = Array.isArray(data) ? data : (data && (data.participants || data.data)) || [];
        return send(res, 200, { participants: rows.map((x) => ({
          jid: x.id || x.jid || x.remoteJid, name: x.pushName || x.name || null,
          admin: x.admin === 'admin' || x.admin === 'superadmin' || x.isAdmin === true ? (x.admin || 'admin') : null,
        })).filter((x) => validWaJid(x.jid)) });
      }
      if (action === 'group-participant') {
        if (!needGroup()) return;
        const op = String(body.op || '');
        if (!['add','remove','promote','demote'].includes(op)) return send(res, 400, { error: 'Ação inválida' });
        const target = waNumberToJid(body.number) || (validWaJid(String(body.participant || '')) ? String(body.participant) : null);
        if (!target) return send(res, 400, { error: 'Informe o número com DDD.' });
        const payload = { groupJid: jid, action: op, participants: [target.replace('@s.whatsapp.net', '')] };
        try { await evolutionRequest('POST', '/group/updateParticipant/' + inst, payload, 60000); }
        catch (e) {
          if (e.status === 404 || e.status === 405) await evolutionRequest('PUT', '/group/updateParticipant/' + inst, payload, 60000);
          else throw e;
        }
        return send(res, 200, { ok: true });
      }
      if (action === 'group-create') {
        const lim = await checkPlanLimit(req.session, 'groups');
        if (lim) return sendPlanUpgrade(res, lim, 'groups');
        const subject = String(body.subject || '').trim().slice(0, 100);
        if (!subject) return send(res, 400, { error: 'Dê um nome ao grupo.' });
        const participants = (Array.isArray(body.participants) ? body.participants : [])
          .map((n) => String(n).replace(/\D/g, '')).filter((d) => d.length >= 10 && d.length <= 15).slice(0, 50);
        const data = await evolutionRequest('POST', '/group/create/' + inst, {
          subject, description: String(body.description || '').slice(0, 500), participants,
        }, 60000);
        const gjid = (data && (data.id || data.groupJid || (data.group && data.group.id))) || null;
        if (gjid && validWaJid(gjid)) {
          const limit = req.session.is_admin ? Infinity : planOf(req.session.tenant.plan).groups_limit;
          const cnt = await query('SELECT COUNT(*)::int AS n FROM whatsapp_groups WHERE tenant_id=$1', [req.session.tenantId]);
          if (cnt.rows[0].n < limit) {
            await query('INSERT INTO whatsapp_groups (tenant_id, connection_id, name, group_jid, member_count) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING',
              [req.session.tenantId, conn.id, subject, gjid, participants.length + 1]).catch(() => {});
          }
        }
        return send(res, 201, { ok: true, group_jid: gjid });
      }
      if (action === 'group-update') {
        if (!needGroup()) return;
        if (typeof body.subject === 'string' && body.subject.trim()) {
          await evolutionRequest('POST', '/group/updateGroupSubject/' + inst, { groupJid: jid, subject: body.subject.trim().slice(0, 100) }, 60000);
          await query('UPDATE whatsapp_groups SET name=$1 WHERE tenant_id=$2 AND group_jid=$3', [body.subject.trim().slice(0, 200), req.session.tenantId, jid]).catch(() => {});
        }
        if (typeof body.description === 'string' && body.description.trim()) {
          await evolutionRequest('POST', '/group/updateGroupDescription/' + inst, { groupJid: jid, description: body.description.slice(0, 500) }, 60000);
        }
        if (typeof body.picture_base64 === 'string' && body.picture_base64) {
          await evolutionRequest('POST', '/group/updateGroupPicture/' + inst, { groupJid: jid, image: body.picture_base64 }, 60000);
        }
        if (['announcement','not_announcement','locked','unlocked'].includes(body.setting)) {
          await evolutionRequest('POST', '/group/updateSetting/' + inst + '?groupJid=' + encodeURIComponent(jid), { action: body.setting }, 60000);
        }
        return send(res, 200, { ok: true });
      }
      if (action === 'group-leave') {
        if (!needGroup()) return;
        await evolutionRequest('DELETE', '/group/leaveGroup/' + inst + '?groupJid=' + encodeURIComponent(jid), undefined, 60000);
        await query('DELETE FROM whatsapp_groups WHERE tenant_id=$1 AND group_jid=$2', [req.session.tenantId, jid]).catch(() => {});
        return send(res, 200, { ok: true });
      }
      if (action === 'profile') {
        const data = await evolutionRequest('POST', '/chat/fetchProfile/' + inst, {}, 60000).catch((e) => { if (e.unreachable) throw e; return {}; });
        const prof = (data && (data.profile || data)) || {};
        return send(res, 200, { profile: {
          name: prof.name || prof.pushName || null,
          status: prof.status || prof.about || null,
          picture: prof.profilePictureUrl || prof.picture || prof.profilePicUrl || null,
          number: prof.wuid || prof.number || conn.phone || null,
        } });
      }
      if (action === 'profile-update') {
        if (typeof body.name === 'string' && body.name.trim()) {
          await evolutionRequest('POST', '/chat/updateProfileName/' + inst, { name: body.name.trim().slice(0, 80) }, 60000);
        }
        if (typeof body.status === 'string' && body.status.trim()) {
          await evolutionRequest('POST', '/chat/updateProfileStatus/' + inst, { status: body.status.slice(0, 140) }, 60000);
        }
        if (typeof body.picture_base64 === 'string' && body.picture_base64) {
          await evolutionRequest('POST', '/chat/updateProfilePicture/' + inst, { picture: body.picture_base64 }, 60000);
        }
        return send(res, 200, { ok: true });
      }
      return send(res, 400, { error: 'Ação inválida' });
    } catch (e) {
      console.error('[whatsapp] gerenciamento falhou:', e.status || '', e.message);
      if (e.unreachable) return send(res, 502, { error: 'WhatsApp inalcançável no momento — tente novamente em instantes.' });
      if (e.evolution) return send(res, 502, { error: 'O WhatsApp recusou a ação. Verifique se o número está conectado e se você é administrador do grupo.' });
      return serverError(res, e);
    }
  }

  // --- CRUD genérico (whitelist, tenant isolado, limites de plano no create) ---
  const TABLES = {
    products: { cols: ['name', 'description', 'price_cents', 'type', 'image_url', 'active', 'category', 'post_text'], read: ['id', 'name', 'description', 'price_cents', 'type', 'image_url', 'active', 'category', 'post_text', 'payment_link_url', 'payment_correlation_id', 'created_at'] },
    'affiliate-ids': { table: 'affiliate_ids', cols: ['marketplace', 'affiliate_id', 'sub_id'], read: ['id', 'marketplace', 'affiliate_id', 'sub_id', 'created_at'] },
    'whatsapp-connections': { table: 'whatsapp_connections', cols: ['label', 'phone', 'provider'], read: ['id', 'label', 'phone', 'provider', 'status', 'instance_name', 'created_at'] },
    'whatsapp-groups': { table: 'whatsapp_groups', cols: ['connection_id', 'name', 'group_jid', 'niche', 'member_count'], read: ['id', 'connection_id', 'name', 'group_jid', 'niche', 'member_count', 'created_at'] },
    resellers: { cols: ['user_id', 'name', 'email', 'whatsapp'], read: ['id', 'user_id', 'name', 'email', 'whatsapp', 'created_at'] },
  };
  const crud = p.match(/^\/api\/([a-z-]+)(?:\/(\d+))?$/);
  if (crud && TABLES[crud[1]]) {
    const spec = TABLES[crud[1]];
    const table = spec.table || crud[1];
    if (!requireDb(res)) return;
    const id = crud[2];
    const tid = req.session.tenantId;
    try {
      if (table === 'whatsapp_connections') await ensureWhatsappSchema();
      if (table === 'products') await ensurePhotoAdSchema();
      if (method === 'GET' && !id) {
        const rawLimit = Number(url.searchParams.get('limit') || 100);
        const limit = Number.isFinite(rawLimit) ? Math.min(200, Math.max(1, rawLimit)) : 100;
        const r = await query(`SELECT ${spec.read.join(',')} FROM ${table} WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT $2`, [tid, limit]);
        return send(res, 200, r.rows);
      }
      if (method === 'GET' && id) {
        if (!isInt(id)) return send(res, 400, { error: 'id inválido' });
        const r = await query(`SELECT ${spec.read.join(',')} FROM ${table} WHERE id=$1 AND tenant_id=$2`, [id, tid]);
        if (!r.rows.length) return send(res, 404, { error: 'Não encontrado' });
        return send(res, 200, r.rows[0]);
      }
      if (method === 'POST') {
        const body = await readJson(req);
        const data = pick(body, spec.cols);
        if (!Object.keys(data).length) return send(res, 400, { error: 'Nenhum campo válido' });
        // Validações por recurso
        if (table === 'products') {
          if (!data.name || String(data.name).trim().length < 1) return send(res, 400, { error: 'Nome do produto obrigatório' });
          if (data.price_cents !== undefined && (!Number.isInteger(data.price_cents) || data.price_cents < 0)) return send(res, 400, { error: 'Preço inválido (centavos, >= 0)' });
          if (data.type !== undefined && !['physical', 'course', 'service', 'mentorship'].includes(data.type)) return send(res, 400, { error: 'Tipo inválido' });
          if (data.image_url !== undefined && data.image_url !== null && data.image_url !== '' && !isHttpUrl(data.image_url)) return send(res, 400, { error: 'URL da imagem inválida — use http:// ou https://' });
        }
        if (table === 'affiliate_ids') {
          if (!MARKETPLACES.includes(data.marketplace)) return send(res, 400, { error: 'Marketplace inválido' });
          if (!data.affiliate_id || !String(data.affiliate_id).trim()) return send(res, 400, { error: 'ID de afiliado obrigatório' });
        }
        if (table === 'whatsapp_connections') {
          const lim = await checkPlanLimit(req.session, 'connections');
          if (lim) return send(res, 403, { error: lim });
          if (!data.label || !String(data.label).trim()) return send(res, 400, { error: 'Nome da conexão obrigatório' });
          await ensureWhatsappSchema(); // status é do servidor (Evolution), nunca do cliente
        }
        if (table === 'whatsapp_groups') {
          const lim = await checkPlanLimit(req.session, 'groups');
          if (lim) return send(res, 403, { error: lim });
          if (!data.name || !String(data.name).trim()) return send(res, 400, { error: 'Nome do grupo obrigatório' });
          if (data.connection_id !== undefined && !(await refBelongs('whatsapp_connections', data.connection_id, tid))) return send(res, 400, { error: 'Conexão não encontrada ou de outra conta' });
          if (data.member_count !== undefined && (!Number.isInteger(data.member_count) || data.member_count < 0)) return send(res, 400, { error: 'Quantidade de membros inválida' });
        }
        if (table === 'resellers') {
          const lim = await checkPlanLimit(req.session, 'resellers');
          if (lim) return send(res, 403, { error: lim });
          if (!data.name || !String(data.name).trim()) return send(res, 400, { error: 'Nome do revendedor obrigatório' });
          if (data.email !== undefined && data.email !== null && data.email !== '' && !validEmail(data.email)) return send(res, 400, { error: 'E-mail inválido' });
          if (data.whatsapp !== undefined && data.whatsapp !== null && data.whatsapp !== '') {
            const w = digits(data.whatsapp);
            if (w.length < 10 || w.length > 11) return send(res, 400, { error: 'WhatsApp inválido (10 ou 11 dígitos com DDD)' });
            data.whatsapp = w;
          }
        }
        const keys = Object.keys(data);
        const vals = keys.map((k) => data[k]);
        try {
          const r = await query(`INSERT INTO ${table} (${keys.join(',')},tenant_id) VALUES (${keys.map((_, i) => '$' + (i + 1)).join(',')},$${keys.length + 1}) RETURNING ${spec.read.join(',')}`, [...vals, tid]);
          return send(res, 201, r.rows[0]);
        } catch (e) {
          if (e && e.code === '23505') return send(res, 409, { error: 'Já existe um registro igual para este marketplace' });
          throw e;
        }
      }
      if ((method === 'PUT' || method === 'PATCH') && id) {
        if (!isInt(id)) return send(res, 400, { error: 'id inválido' });
        const body = await readJson(req);
        const data = pick(body, spec.cols);
        if (!Object.keys(data).length) return send(res, 400, { error: 'Nenhum campo válido' });
        if (table === 'whatsapp_groups' && data.connection_id !== undefined && !(await refBelongs('whatsapp_connections', data.connection_id, tid))) return send(res, 400, { error: 'Conexão não encontrada ou de outra conta' });
        if (table === 'affiliate_ids' && data.marketplace !== undefined && !MARKETPLACES.includes(data.marketplace)) return send(res, 400, { error: 'Marketplace inválido' });
        const keys = Object.keys(data);
        const vals = keys.map((k) => data[k]);
        try {
          const r = await query(`UPDATE ${table} SET ${keys.map((k, i) => k + '=$' + (i + 1)).join(',')} WHERE id=$${keys.length + 1} AND tenant_id=$${keys.length + 2} RETURNING ${spec.read.join(',')}`, [...vals, id, tid]);
          if (!r.rows.length) return send(res, 404, { error: 'Não encontrado' });
          return send(res, 200, r.rows[0]);
        } catch (e) {
          if (e && e.code === '23505') return send(res, 409, { error: 'Já existe um registro igual para este marketplace' });
          throw e;
        }
      }
      if (method === 'DELETE' && id) {
        if (!isInt(id)) return send(res, 400, { error: 'id inválido' });
        if (table === 'whatsapp_connections' && evolutionConfigured()) {
          const cr = await query('SELECT instance_name FROM whatsapp_connections WHERE id=$1 AND tenant_id=$2', [id, tid]);
          const inst = cr.rows.length && cr.rows[0].instance_name;
          if (inst) {
            try { await evolutionRequest('DELETE', '/instance/logout/' + encodeURIComponent(inst)); } catch (e) { /* melhor esforço */ }
            try { await evolutionRequest('DELETE', '/instance/delete/' + encodeURIComponent(inst)); } catch (e) { /* melhor esforço */ }
          }
        }
        const r = await query(`DELETE FROM ${table} WHERE id=$1 AND tenant_id=$2 RETURNING id`, [id, tid]);
        if (!r.rows.length) return send(res, 404, { error: 'Não encontrado' });
        return send(res, 200, { deleted: true, id: Number(id) });
      }
      return send(res, 405, { error: 'Método não permitido' });
    } catch (e) { return serverError(res, e); }
  }

  // --- Fila de envios ---
  if (p === '/api/queue' && method === 'GET') {
    if (!requireDb(res)) return;
    try {
      const status = url.searchParams.get('status');
      const where = ['tenant_id=$1'];
      const params = [req.session.tenantId];
      if (status && ['queued', 'sent', 'failed', 'skipped', 'cancelled'].includes(status)) { where.push('status=$2'); params.push(status); }
      await ensurePhotoAdSchema();
      const r = await query(`SELECT id, group_id, post_id, media_id, content, link_url, scheduled_at, interval_minutes, priority, status, sent_at, last_error, created_at FROM queue_items WHERE ${where.join(' AND ')} ORDER BY priority DESC, scheduled_at ASC LIMIT 200`, params);
      return send(res, 200, r.rows);
    } catch (e) { return serverError(res, e); }
  }
  if (p === '/api/queue' && method === 'POST') {
    if (!requireDb(res)) return;
    try {
      const body = await readJson(req);
      const groupId = body.group_id;
      const content = typeof body.content === 'string' ? body.content.trim() : '';
      const interval = body.interval_minutes === undefined ? 5 : Number(body.interval_minutes);
      if (!isInt(groupId) || !(await refBelongs('whatsapp_groups', groupId, req.session.tenantId))) return send(res, 400, { error: 'Grupo não encontrado ou de outra conta' });
      if (!(await groupWithinPlanLimit(req.session, groupId))) return sendPlanUpgrade(res, groupLimitUpgradeError(req.session), 'groups');
      if (body.post_id !== undefined && body.post_id !== null && !(await refBelongs('posts', body.post_id, req.session.tenantId))) return send(res, 400, { error: 'Post não encontrado ou de outra conta' });
      if (content.length < 1 || content.length > 4000) return send(res, 400, { error: 'Conteúdo inválido (1 a 4000 caracteres)' });
      if (!Number.isInteger(interval) || interval < 1 || interval > 30) return send(res, 400, { error: 'Intervalo inválido (1 a 30 minutos)' });
      if (body.link_url !== undefined && body.link_url !== null && body.link_url !== '' && !isHttpUrl(body.link_url)) return send(res, 400, { error: 'URL do link inválida — use http:// ou https://' });
      const mediaCheck = await validateQueueMedia(req.session.tenantId, body.media_id);
      if (mediaCheck.error) return send(res, 400, { error: mediaCheck.error });
      let scheduled = new Date();
      if (body.scheduled_at) { const d = new Date(body.scheduled_at); if (!Number.isNaN(d.getTime())) scheduled = d; }
      const r = await query('INSERT INTO queue_items (tenant_id, group_id, post_id, media_id, content, link_url, scheduled_at, interval_minutes, priority) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id, group_id, post_id, media_id, content, link_url, scheduled_at, interval_minutes, priority, status, sent_at, created_at',
        [req.session.tenantId, groupId, body.post_id || null, mediaCheck.media ? mediaCheck.media.id : null, content, body.link_url || null, scheduled, interval, body.priority === 1 ? 1 : 0]);
      return send(res, 201, r.rows[0]);
    } catch (e) { return serverError(res, e); }
  }
  // Fura-fila: a oferta urgente passa na frente (priority=1), sem descartar as outras.
  const furaMatch = p.match(/^\/api\/queue\/(\d+)\/fura-fila$/);
  if (furaMatch && method === 'POST') {
    if (!requireDb(res)) return;
    try {
      const r = await query("UPDATE queue_items SET priority=1 WHERE id=$1 AND tenant_id=$2 AND status='queued' RETURNING id, priority, status", [furaMatch[1], req.session.tenantId]);
      if (!r.rows.length) return send(res, 404, { error: 'Item não encontrado ou já processado' });
      return send(res, 200, r.rows[0]);
    } catch (e) { return serverError(res, e); }
  }
  const cancelMatch = p.match(/^\/api\/queue\/(\d+)\/cancel$/);
  if (cancelMatch && method === 'POST') {
    if (!requireDb(res)) return;
    try {
      const r = await query("UPDATE queue_items SET status='cancelled' WHERE id=$1 AND tenant_id=$2 AND status='queued' RETURNING id, status", [cancelMatch[1], req.session.tenantId]);
      if (!r.rows.length) return send(res, 404, { error: 'Item não encontrado ou já processado' });
      return send(res, 200, r.rows[0]);
    } catch (e) { return serverError(res, e); }
  }

  // --- Posts (lista) ---
  if (p === '/api/posts' && method === 'GET') {
    if (!requireDb(res)) return;
    try {
      const r = await query('SELECT id, kind, title, content, product_id, marketplace, link_url, tone, ai_generated, status, created_at FROM posts WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 100', [req.session.tenantId]);
      return send(res, 200, r.rows);
    } catch (e) { return serverError(res, e); }
  }
  // --- Links de pagamento (lista) ---
  if (p === '/api/payment-links' && method === 'GET') {
    if (!requireDb(res)) return;
    try {
      const r = await query('SELECT id, seller_user_id, product_name, amount_cents, method, installments, type, tone, manual_url, status, provider, zoop_ref, zoop_url, ref_code, created_at FROM payment_links WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 100', [req.session.tenantId]);
      return send(res, 200, r.rows);
    } catch (e) { return serverError(res, e); }
  }

  // --- IA de grupos: configuração, posts, atividade ---
  if (p === '/api/ai/groups' && method === 'GET') {
    if (!requireDb(res)) return;
    try {
      await ensureWhatsappSchema();
      const groups = await query('SELECT ' + AI_GROUP_COLS + ' FROM whatsapp_groups WHERE tenant_id=$1 ORDER BY name', [req.session.tenantId]);
      const conns = await query('SELECT id, label, phone, status, ai_daily_reply_limit FROM whatsapp_connections WHERE tenant_id=$1 ORDER BY id', [req.session.tenantId]);
      const counters = await query(
        "SELECT (SELECT count(*)::int FROM group_messages WHERE tenant_id=$1 AND direction='out' AND created_at >= date_trunc('day', now())) AS replies_today,"
        + " (SELECT count(*)::int FROM group_messages WHERE tenant_id=$1 AND direction='in' AND created_at >= date_trunc('day', now())) AS messages_today,"
        + " (SELECT count(*)::int FROM moderation_events WHERE tenant_id=$1 AND created_at >= date_trunc('day', now())) AS moderations_today",
        [req.session.tenantId]);
      const ai = await tenantAi(req.session.tenantId);
      return send(res, 200, { groups: groups.rows, connections: conns.rows, counters: counters.rows[0], ai_configured: !!ai, ai_groups_allowed: !isFreePlanSession(req.session), plan: req.session.tenant && req.session.tenant.plan });
    } catch (e) { return serverError(res, e); }
  }
  const aiGroupMatch = p.match(/^\/api\/ai\/groups\/(\d+)$/);
  if (aiGroupMatch && (method === 'PUT' || method === 'PATCH')) {
    if (!requireDb(res)) return;
    if (req.session.role !== 'owner' && !req.session.is_admin) return send(res, 403, { error: 'Só o dono da conta pode configurar a IA dos grupos' });
    try {
      await ensureWhatsappSchema();
      const body = await readJson(req);
      const action = body.ai_moderation_action === undefined ? undefined : String(body.ai_moderation_action);
      if (action !== undefined && !['flag', 'delete', 'remove'].includes(action)) {
        return send(res, 400, { error: 'Ação de moderação inválida (flag, delete ou remove)' });
      }
      const cooldown = body.ai_reply_cooldown_minutes === undefined ? undefined : Number(body.ai_reply_cooldown_minutes);
      if (cooldown !== undefined && (!Number.isInteger(cooldown) || cooldown < 1 || cooldown > 1440)) {
        return send(res, 400, { error: 'Intervalo entre respostas inválido (1 a 1440 minutos)' });
      }
      const cur = await query('SELECT ' + AI_GROUP_COLS + ' FROM whatsapp_groups WHERE id=$1 AND tenant_id=$2', [aiGroupMatch[1], req.session.tenantId]);
      if (!cur.rows.length) return send(res, 404, { error: 'Grupo não encontrado' });
      const g = cur.rows[0];
      const pick = (key, fallback) => (body[key] === undefined ? fallback : body[key]);
      // Grátis não liga a IA dos grupos (desligar continua permitido, para
      // quem fez downgrade com a IA ligada conseguir desligar).
      if (isFreePlanSession(req.session)
        && (!!pick('ai_posts_enabled', g.ai_posts_enabled)
          || !!pick('ai_replies_enabled', g.ai_replies_enabled)
          || !!pick('ai_moderation_enabled', g.ai_moderation_enabled))) {
        return sendPlanUpgrade(res, AI_GROUPS_UPGRADE_ERROR, 'ai_groups');
      }
      const r = await query(
        'UPDATE whatsapp_groups SET ai_posts_enabled=$1, ai_replies_enabled=$2, ai_moderation_enabled=$3, ai_instructions=$4, ai_forbidden_words=$5, ai_moderation_action=$6, ai_reply_cooldown_minutes=$7 WHERE id=$8 AND tenant_id=$9 RETURNING ' + AI_GROUP_COLS,
        [!!pick('ai_posts_enabled', g.ai_posts_enabled), !!pick('ai_replies_enabled', g.ai_replies_enabled),
         !!pick('ai_moderation_enabled', g.ai_moderation_enabled),
         body.ai_instructions === undefined ? g.ai_instructions : String(body.ai_instructions || '').slice(0, 2000) || null,
         body.ai_forbidden_words === undefined ? g.ai_forbidden_words : String(body.ai_forbidden_words || '').slice(0, 2000) || null,
         action === undefined ? g.ai_moderation_action : action,
         cooldown === undefined ? g.ai_reply_cooldown_minutes : cooldown,
         aiGroupMatch[1], req.session.tenantId]);
      // Garante webhook com MESSAGES_UPSERT na conexão do grupo.
      if (r.rows[0].connection_id && (r.rows[0].ai_replies_enabled || r.rows[0].ai_moderation_enabled)) {
        const c = await query('SELECT instance_name FROM whatsapp_connections WHERE id=$1 AND tenant_id=$2', [r.rows[0].connection_id, req.session.tenantId]);
        if (c.rows.length && c.rows[0].instance_name && evolutionConfigured()) {
          setEvolutionWebhook(c.rows[0].instance_name).catch(() => {});
        }
      }
      return send(res, 200, r.rows[0]);
    } catch (e) { return serverError(res, e); }
  }
  const aiConnMatch = p.match(/^\/api\/ai\/connections\/(\d+)$/);
  if (aiConnMatch && (method === 'PUT' || method === 'PATCH')) {
    if (!requireDb(res)) return;
    if (req.session.role !== 'owner' && !req.session.is_admin) return send(res, 403, { error: 'Só o dono da conta pode configurar a IA' });
    if (isFreePlanSession(req.session)) return sendPlanUpgrade(res, AI_GROUPS_UPGRADE_ERROR, 'ai_groups');
    try {
      await ensureWhatsappSchema();
      const body = await readJson(req);
      const limit = Number(body.ai_daily_reply_limit);
      if (!Number.isInteger(limit) || limit < 0 || limit > 10000) return send(res, 400, { error: 'Teto diário inválido (0 a 10000)' });
      const r = await query('UPDATE whatsapp_connections SET ai_daily_reply_limit=$1 WHERE id=$2 AND tenant_id=$3 RETURNING id, ai_daily_reply_limit',
        [limit, aiConnMatch[1], req.session.tenantId]);
      if (!r.rows.length) return send(res, 404, { error: 'Conexão não encontrada' });
      return send(res, 200, r.rows[0]);
    } catch (e) { return serverError(res, e); }
  }
  if (p === '/api/ai/posts/preview' && method === 'POST') {
    if (!requireDb(res)) return;
    if (isFreePlanSession(req.session)) return sendPlanUpgrade(res, AI_GROUPS_UPGRADE_ERROR, 'ai_groups');
    try {
      await ensureWhatsappSchema();
      const body = await readJson(req);
      const groupIds = Array.isArray(body.group_ids) ? body.group_ids.filter(isInt).slice(0, 50) : [];
      if (!groupIds.length) return send(res, 400, { error: 'Escolha ao menos um grupo' });
      await ensurePhotoAdSchema();
      let item = null;
      if (body.source_type === 'ad' && isInt(body.source_id)) {
        const r = await query('SELECT id, title AS name, description, price_cents, product_url, payment_link_url, post_text FROM ad_catalog WHERE id=$1 AND tenant_id=$2', [body.source_id, req.session.tenantId]);
        if (r.rows.length) item = Object.assign({}, r.rows[0], { link: r.rows[0].payment_link_url || r.rows[0].product_url });
      } else if (body.source_type === 'product' && isInt(body.source_id)) {
        const r = await query('SELECT id, name, description, price_cents, payment_link_url AS link, post_text FROM products WHERE id=$1 AND tenant_id=$2', [body.source_id, req.session.tenantId]);
        if (r.rows.length) item = r.rows[0];
      }
      if (!item && typeof body.product_name === 'string' && body.product_name.trim()) {
        item = { name: body.product_name.trim(), description: body.description || '', price_cents: Number.isInteger(body.amount_cents) ? body.amount_cents : 0, link: body.link_url || null };
      }
      if (!item) return send(res, 400, { error: 'Escolha um anúncio/produto válido' });
      const link = (typeof body.link_url === 'string' && body.link_url.trim()) ? body.link_url.trim() : (item.link || '');
      if (link && !isHttpUrl(link)) return send(res, 400, { error: 'URL do link inválida' });
      // Mídia do post: a escolhida, ou o criativo/vídeo pronto do anúncio.
      let media = null;
      if (body.media_id !== undefined && body.media_id !== null) {
        const check = await validateQueueMedia(req.session.tenantId, body.media_id);
        if (check.error) return send(res, 400, { error: check.error });
        media = check.media;
      } else if (body.source_type === 'ad' && item.id) {
        media = await latestReadyMedia(req.session.tenantId, item.id);
      }
      const groups = await query('SELECT ' + AI_GROUP_COLS + ' FROM whatsapp_groups WHERE tenant_id=$1 AND id = ANY($2::int[])', [req.session.tenantId, groupIds]);
      if (groups.rows.length !== groupIds.length) return send(res, 400, { error: 'Algum grupo não foi encontrado nesta conta' });
      const disabled = groups.rows.filter((g) => !g.ai_posts_enabled);
      if (disabled.length) return send(res, 409, { error: 'Posts com IA desligados nestes grupos: ' + disabled.map((g) => g.name).join(', ') + '. Ligue na configuração do grupo.' });
      const priceStr = 'R$ ' + (item.price_cents / 100).toFixed(2).replace('.', ',');
      const ai = await tenantAi(req.session.tenantId);
      const drafts = [];
      for (const g of groups.rows) {
        let content = null;
        if (ai) {
          try {
            content = await callAiProvider(ai.conn, ai.apiKey,
              'Você escreve posts curtos de oferta para grupo de WhatsApp, em português brasileiro. Use SOMENTE os dados fornecidos; não invente preço, desconto, estoque ou prazo. Inclua o link exatamente como fornecido, se houver. Adapte ao nicho do grupo.'
              + (g.ai_instructions ? ' Instruções do lojista: ' + String(g.ai_instructions).slice(0, 1000) : ''),
              'Grupo: ' + g.name + '\nNicho: ' + (g.niche || '') + '\nProduto: ' + item.name + '\nPreço: ' + priceStr
              + '\nDescrição: ' + String(item.description || '').slice(0, 500) + '\nLink: ' + link, 30000);
          } catch (e) {
            return send(res, 502, { error: 'Falha ao chamar a IA do cliente — ' + e.message });
          }
        } else {
          content = templatePost('shop', { produto: item.name, preco: priceStr, link, tom: 'friendly', parcelas: '' });
        }
        drafts.push({ group_id: g.id, group_name: g.name, content, link_url: link || null, media_id: media ? media.id : null, media_kind: media ? media.kind : null });
      }
      return send(res, 200, {
        drafts, ai: !!ai, fallback: !ai,
        note: ai ? undefined : 'Sem conexão de IA configurada — textos do modelo local (não é IA). Conecte sua IA na seção IA para gerar de verdade.',
      });
    } catch (e) { return serverError(res, e); }
  }
  if (p === '/api/ai/posts/schedule' && method === 'POST') {
    if (!requireDb(res)) return;
    if (isFreePlanSession(req.session)) return sendPlanUpgrade(res, AI_GROUPS_UPGRADE_ERROR, 'ai_groups');
    try {
      await ensureWhatsappSchema();
      const body = await readJson(req);
      const items = Array.isArray(body.items) ? body.items.slice(0, 50) : [];
      if (!items.length) return send(res, 400, { error: 'Nada para agendar' });
      const interval = body.interval_minutes === undefined ? 5 : Number(body.interval_minutes);
      if (!Number.isInteger(interval) || interval < 1 || interval > 30) return send(res, 400, { error: 'Intervalo inválido (1 a 30 minutos)' });
      const created = [];
      for (const it of items) {
        const content = typeof it.content === 'string' ? it.content.trim() : '';
        if (!isInt(it.group_id) || content.length < 1 || content.length > 4000) {
          return send(res, 400, { error: 'Item inválido: confira grupo e texto (1 a 4000 caracteres)' });
        }
        if (it.link_url && !isHttpUrl(it.link_url)) return send(res, 400, { error: 'URL do link inválida' });
        const mediaCheck = await validateQueueMedia(req.session.tenantId, it.media_id);
        if (mediaCheck.error) return send(res, 400, { error: mediaCheck.error });
        const g = await query('SELECT id, ai_posts_enabled FROM whatsapp_groups WHERE id=$1 AND tenant_id=$2', [it.group_id, req.session.tenantId]);
        if (!g.rows.length) return send(res, 400, { error: 'Grupo não encontrado nesta conta' });
        if (!(await groupWithinPlanLimit(req.session, it.group_id))) return sendPlanUpgrade(res, groupLimitUpgradeError(req.session), 'groups');
        if (!g.rows[0].ai_posts_enabled) return send(res, 409, { error: 'Posts com IA desligados neste grupo' });
        let scheduled = new Date();
        if (it.scheduled_at) { const d = new Date(it.scheduled_at); if (!Number.isNaN(d.getTime())) scheduled = d; }
        const r = await query('INSERT INTO queue_items (tenant_id, group_id, media_id, content, link_url, scheduled_at, interval_minutes, priority) VALUES ($1,$2,$3,$4,$5,$6,$7,0) RETURNING id, group_id, media_id, scheduled_at, status',
          [req.session.tenantId, it.group_id, mediaCheck.media ? mediaCheck.media.id : null, content, it.link_url || null, scheduled, interval]);
        created.push(r.rows[0]);
      }
      return send(res, 201, { scheduled: created });
    } catch (e) { return serverError(res, e); }
  }
  if (p === '/api/ai/activity' && method === 'GET') {
    if (!requireDb(res)) return;
    try {
      await ensureWhatsappSchema();
      const messages = await query(
        'SELECT m.id, m.group_id, g.name AS group_name, m.participant_name, m.participant_jid, m.direction, m.body, m.status, m.created_at'
        + ' FROM group_messages m LEFT JOIN whatsapp_groups g ON g.id=m.group_id WHERE m.tenant_id=$1 ORDER BY m.created_at DESC LIMIT 100',
        [req.session.tenantId]);
      const moderations = await query(
        'SELECT e.id, e.group_id, g.name AS group_name, e.participant_jid, e.reason, e.action, e.detail, e.created_at'
        + ' FROM moderation_events e LEFT JOIN whatsapp_groups g ON g.id=e.group_id WHERE e.tenant_id=$1 ORDER BY e.created_at DESC LIMIT 100',
        [req.session.tenantId]);
      const counters = await query(
        "SELECT (SELECT count(*)::int FROM group_messages WHERE tenant_id=$1 AND direction='out' AND created_at >= date_trunc('day', now())) AS replies_today,"
        + " (SELECT count(*)::int FROM moderation_events WHERE tenant_id=$1 AND created_at >= date_trunc('day', now())) AS moderations_today",
        [req.session.tenantId]);
      return send(res, 200, { messages: messages.rows, moderations: moderations.rows, counters: counters.rows[0] });
    } catch (e) { return serverError(res, e); }
  }

  // --- Gerar post (IA do cliente ou fallback local honesto) ---
  if (p === '/api/posts/generate' && method === 'POST') {
    if (!requireDb(res)) return;
    try {
      const body = await readJson(req);
      const kind = String(body.kind || '');
      if (!['affiliate', 'shop', 'payment'].includes(kind)) return send(res, 400, { error: 'Tipo de post inválido (affiliate, shop ou payment)' });
      const tone = ['urgent', 'friendly', 'professional'].includes(body.tone) ? body.tone : 'friendly';
      const tonePt = { urgent: 'Urgente', friendly: 'Amigável', professional: 'Profissional' }[tone];
      let product = null;
      if (body.product_id !== undefined && body.product_id !== null) {
        if (!isInt(body.product_id)) return send(res, 400, { error: 'product_id inválido' });
        const pr = await query('SELECT id, name, price_cents, type FROM products WHERE id=$1 AND tenant_id=$2', [body.product_id, req.session.tenantId]);
        if (!pr.rows.length) return send(res, 400, { error: 'Produto não encontrado ou de outra conta' });
        product = pr.rows[0];
      }
      const productName = product ? product.name : (typeof body.product_name === 'string' ? body.product_name.trim() : '');
      const amountCents = product ? product.price_cents : (Number.isInteger(body.amount_cents) ? body.amount_cents : null);
      if (!productName) return send(res, 400, { error: 'Informe o produto (product_id ou product_name)' });
      if (amountCents === null || amountCents < 0) return send(res, 400, { error: 'Valor inválido' });
      const priceStr = 'R$ ' + (amountCents / 100).toFixed(2).replace('.', ',');
      const link = typeof body.link === 'string' && body.link.trim() ? body.link.trim() : (typeof body.link_url === 'string' ? body.link_url.trim() : '');
      if (link && !isHttpUrl(link)) return send(res, 400, { error: 'URL do link inválida — use http:// ou https://' });
      const marketplace = typeof body.marketplace === 'string' ? body.marketplace : null;
      if (marketplace && !MARKETPLACES.includes(marketplace)) return send(res, 400, { error: 'Marketplace inválido' });
      const vars = {
        produto: productName, preco: priceStr, marketplace: marketplace || '',
        link: link || '', subid: typeof body.subid === 'string' ? body.subid : '',
        tom: tonePt, tipo: product ? product.type : (body.type || 'physical'),
        forma: body.method || '', parcelas: body.installments ? String(body.installments) + 'x' : '',
        oferta_original: typeof body.oferta_original === 'string' ? body.oferta_original : '',
      };
      const promptKey = PROMPT_BY_KIND[kind];
      const pr = await query('SELECT system_prompt FROM ai_prompts WHERE key=$1', [promptKey]);
      const systemPrompt = pr.rows.length ? pr.rows[0].system_prompt : '';
      const userText = Object.entries(vars).filter(([, v]) => v !== '').map(([k, v]) => k + ': ' + v).join('\n');
      let content = null; let aiUsed = false;
      const conn = await query('SELECT provider, model, base_url, api_key_encrypted, api_key_iv, api_key_tag FROM ai_connections WHERE tenant_id=$1', [req.session.tenantId]);
      if (conn.rows.length && conn.rows[0].api_key_encrypted) {
        try {
          const apiKey = decryptSecret(conn.rows[0].api_key_encrypted, conn.rows[0].api_key_iv, conn.rows[0].api_key_tag);
          content = await callAiProvider(conn.rows[0], apiKey, fillPrompt(systemPrompt, vars), userText, 30000);
          aiUsed = true;
        } catch (e) {
          console.error('[ia] falha ao gerar com a conexão do cliente:', e && e.message ? e.message : e);
          return send(res, 502, { error: 'Falha ao chamar a IA do cliente — ' + e.message });
        }
      }
      if (!aiUsed) {
        // Sem conexão de IA: modelo local fixo. A resposta diz fallback:true.
        content = templatePost(kind, { produto: productName, preco: priceStr, link, tom: tone, parcelas: vars.parcelas ? 'ou ' + vars.parcelas + ' de R$ ' + (amountCents / (Number(body.installments) || 1) / 100).toFixed(2).replace('.', ',') : '' });
      }
      const title = productName.slice(0, 120);
      const ins = await query('INSERT INTO posts (tenant_id, kind, title, content, product_id, marketplace, link_url, tone, ai_generated, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id, kind, title, content, product_id, marketplace, link_url, tone, ai_generated, status, created_at',
        [req.session.tenantId, kind, title, content, product ? product.id : null, marketplace, link || null, tone, aiUsed, 'draft']);
      return send(res, 201, Object.assign({}, ins.rows[0], { ai: aiUsed, fallback: !aiUsed, note: aiUsed ? undefined : 'Sem conexão de IA configurada — texto gerado pelo modelo local (não é IA). Conecte sua IA em /api/ai/connection.' }));
    } catch (e) { return serverError(res, e); }
  }

  // --- Conexão de IA do cliente (BYOK) ---
  if (p === '/api/ai/connection' && method === 'GET') {
    if (!requireDb(res)) return;
    try {
      await ensurePhotoAdSchema();
      const r = await query('SELECT provider, model, vision_model, base_url, api_key_encrypted IS NOT NULL AS configured, video_provider, video_model, video_base_url, video_api_key_encrypted IS NOT NULL AS video_configured, updated_at FROM ai_connections WHERE tenant_id=$1', [req.session.tenantId]);
      const defaults = aiProviderDefaults('anthropic');
      if (!r.rows.length) return send(res, 200, { configured: false, provider: defaults.provider, model: defaults.model, vision_model: null, base_url: defaults.base_url, video_provider: null, video_model: null, video_base_url: null, video_configured: false });
      const row = r.rows[0];
      // Linha criada só com os padrões antigos e sem chave = nada configurado:
      // apresenta o novo padrão Claude sem apagar escolha de quem já usa IA.
      if (!row.configured && normalizeAiProvider(row.provider) === 'openai-compatible'
          && row.model === AI_PROVIDER_DEFAULTS['openai-compatible'].model
          && row.base_url === AI_PROVIDER_DEFAULTS['openai-compatible'].base_url) {
        return send(res, 200, Object.assign({}, row, {
          provider: defaults.provider, model: defaults.model, base_url: defaults.base_url,
        }));
      }
      return send(res, 200, Object.assign({}, row, normalizeAiConnection(row))); // chaves NUNCA devolvidas
    } catch (e) { return serverError(res, e); }
  }
  if (p === '/api/ai/connection' && (method === 'PUT' || method === 'POST')) {
    if (!requireDb(res)) return;
    try {
      const body = await readJson(req);
      const providerRaw = typeof body.provider === 'string' && body.provider.trim()
        ? body.provider.trim().toLowerCase().slice(0, 64) : 'anthropic';
      if (!['anthropic', 'claude', 'gemini', 'google', 'google-gemini', 'openai', 'openai-compatible'].includes(providerRaw)) {
        return send(res, 400, { error: 'Provedor de IA inválido (anthropic, gemini ou openai-compatible)' });
      }
      const provider = normalizeAiProvider(providerRaw);
      const defaults = aiProviderDefaults(provider);
      const modelInput = typeof body.model === 'string' && body.model.trim() ? body.model.trim().slice(0, 128) : '';
      const baseInput = typeof body.base_url === 'string' && body.base_url.trim() ? body.base_url.trim() : '';
      const normalizedInput = normalizeAiConnection({ provider, model: modelInput, base_url: baseInput });
      const model = normalizedInput.model || defaults.model;
      const baseUrl = normalizedInput.base_url || defaults.base_url;
      if (!isHttpUrl(baseUrl)) return send(res, 400, { error: 'base_url inválida — use http:// ou https://' });
      await ensurePhotoAdSchema();
      const visionModel = body.vision_model === undefined ? undefined
        : (String(body.vision_model || '').trim().slice(0, 128) || null);
      const videoProvider = body.video_provider === undefined ? undefined
        : (String(body.video_provider || '').trim() || null);
      if (videoProvider && !VIDEO_PROVIDERS.includes(videoProvider)) {
        return send(res, 400, { error: 'Provedor de vídeo inválido (gemini-omni, gemini-veo ou openai-compatible)' });
      }
      const videoModel = body.video_model === undefined ? undefined
        : (String(body.video_model || '').trim().slice(0, 128) || null);
      const videoBase = body.video_base_url === undefined ? undefined
        : (String(body.video_base_url || '').trim() || null);
      if (videoBase && !isHttpUrl(videoBase)) return send(res, 400, { error: 'video_base_url inválida — use http:// ou https://' });
      const cur = await query('SELECT api_key_encrypted, api_key_iv, api_key_tag, vision_model, video_provider, video_model, video_base_url, video_api_key_encrypted, video_api_key_iv, video_api_key_tag FROM ai_connections WHERE tenant_id=$1', [req.session.tenantId]);
      const curRow = cur.rows[0] || {};
      let enc = curRow.api_key_encrypted || null;
      let iv = curRow.api_key_iv || null;
      let tag = curRow.api_key_tag || null;
      let venc = curRow.video_api_key_encrypted || null;
      let viv = curRow.video_api_key_iv || null;
      let vtag = curRow.video_api_key_tag || null;
      if (body.api_key !== undefined && body.api_key !== null && String(body.api_key).trim() !== '') {
        if (!encryptionKey()) return send(res, 400, { error: 'ENCRYPTION_KEY não configurado no servidor — não é possível guardar a chave de IA com segurança' });
        const e = encryptSecret(String(body.api_key).trim());
        enc = e.enc; iv = e.iv; tag = e.tag;
      }
      if (body.video_api_key !== undefined && body.video_api_key !== null && String(body.video_api_key).trim() !== '') {
        if (!encryptionKey()) return send(res, 400, { error: 'ENCRYPTION_KEY não configurado no servidor — não é possível guardar a chave de vídeo com segurança' });
        const e = encryptSecret(String(body.video_api_key).trim());
        venc = e.enc; viv = e.iv; vtag = e.tag;
      }
      let finalVision = visionModel === undefined ? (curRow.vision_model || null) : visionModel;
      if (finalVision && Object.values(AI_PROVIDER_DEFAULTS).some((d) => d.model === finalVision)
          && finalVision !== defaults.model) finalVision = null;
      const finalVideoProvider = videoProvider === undefined ? (curRow.video_provider || null) : videoProvider;
      const finalVideoModel = videoModel === undefined ? (curRow.video_model || null) : videoModel;
      const finalVideoBase = videoBase === undefined ? (curRow.video_base_url || null) : videoBase;
      await query(
        'INSERT INTO ai_connections (tenant_id, provider, model, vision_model, base_url, api_key_encrypted, api_key_iv, api_key_tag, video_provider, video_model, video_base_url, video_api_key_encrypted, video_api_key_iv, video_api_key_tag, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,now())' +
        ' ON CONFLICT (tenant_id) DO UPDATE SET provider=EXCLUDED.provider, model=EXCLUDED.model, vision_model=EXCLUDED.vision_model, base_url=EXCLUDED.base_url, api_key_encrypted=EXCLUDED.api_key_encrypted, api_key_iv=EXCLUDED.api_key_iv, api_key_tag=EXCLUDED.api_key_tag, video_provider=EXCLUDED.video_provider, video_model=EXCLUDED.video_model, video_base_url=EXCLUDED.video_base_url, video_api_key_encrypted=EXCLUDED.video_api_key_encrypted, video_api_key_iv=EXCLUDED.video_api_key_iv, video_api_key_tag=EXCLUDED.video_api_key_tag, updated_at=now()',
        [req.session.tenantId, provider, model, finalVision, baseUrl, enc, iv, tag,
         finalVideoProvider, finalVideoModel, finalVideoBase, venc, viv, vtag]);
      return send(res, 200, { saved: true, configured: !!enc, provider, model, vision_model: finalVision, base_url: baseUrl, video_provider: finalVideoProvider, video_model: finalVideoModel, video_base_url: finalVideoBase, video_configured: !!venc });
    } catch (e) { return serverError(res, e); }
  }
  if (p === '/api/ai/connection' && method === 'DELETE') {
    if (!requireDb(res)) return;
    try {
      await query('DELETE FROM ai_connections WHERE tenant_id=$1', [req.session.tenantId]);
      return send(res, 200, { deleted: true, configured: false });
    } catch (e) { return serverError(res, e); }
  }
  if (p === '/api/ai/connection/test' && method === 'POST') {
    if (!requireDb(res)) return;
    try {
      const r = await query('SELECT provider, model, base_url, api_key_encrypted, api_key_iv, api_key_tag FROM ai_connections WHERE tenant_id=$1', [req.session.tenantId]);
      if (!r.rows.length || !r.rows[0].api_key_encrypted) return send(res, 400, { error: 'Nenhuma conexão de IA configurada' });
      let apiKey;
      try { apiKey = decryptSecret(r.rows[0].api_key_encrypted, r.rows[0].api_key_iv, r.rows[0].api_key_tag); }
      catch (e) { return send(res, 500, { error: 'Não foi possível descriptografar a chave — confira ENCRYPTION_KEY no servidor' }); }
      const out = await callAiProvider(r.rows[0], apiKey, 'Você é um assistente que responde de forma curta.', 'Responda apenas: ok', 15000);
      return send(res, 200, { ok: true, provider: normalizeAiProvider(r.rows[0].provider), model: normalizeAiConnection(r.rows[0]).model, reply: out.slice(0, 200) });
    } catch (e) {
      console.error('[ia] teste falhou:', e && e.message ? e.message : e);
      return send(res, 502, { error: 'Falha ao chamar o provedor de IA — ' + e.message });
    }
  }
  // --- Prompts pré-programados ---
  if (p === '/api/ai/prompts' && method === 'GET') {
    if (!requireDb(res)) return;
    try {
      const r = await query('SELECT key, name, system_prompt, variables, is_default, updated_at FROM ai_prompts ORDER BY key');
      return send(res, 200, r.rows);
    } catch (e) { return serverError(res, e); }
  }
  const promptMatch = p.match(/^\/api\/ai\/prompts\/([a-z_]+)$/);
  if (promptMatch && (method === 'PUT' || method === 'PATCH')) {
    if (!requireDb(res)) return;
    if (req.session.role !== 'owner' && !req.session.is_admin) return send(res, 403, { error: 'Só o dono da conta pode editar os prompts' });
    try {
      const body = await readJson(req);
      const sys = typeof body.system_prompt === 'string' ? body.system_prompt.trim() : '';
      if (sys.length < 10 || sys.length > 8000) return send(res, 400, { error: 'Prompt inválido (10 a 8000 caracteres)' });
      const r = await query('UPDATE ai_prompts SET system_prompt=$1, updated_at=now() WHERE key=$2 RETURNING key, name, system_prompt, variables, updated_at', [sys, promptMatch[1]]);
      if (!r.rows.length) return send(res, 404, { error: 'Prompt não encontrado' });
      return send(res, 200, r.rows[0]);
    } catch (e) { return serverError(res, e); }
  }

  // --- Link de pagamento: PLACEHOLDER MANUAL ---
  // Zoop subagent integration point — o subagent de pagamentos está
  // ESTACIONADO e será formulado depois. Quando isso acontecer, implemente
  // aqui a chamada ao Zoop (zoop/create): receba product_name/amount_cents/
  // method/installments, crie a cobrança no Zoop, grave zoop_ref e zoop_url
  // e devolva status 'active' com a URL real. Mantenha o fallback manual
  // (manual_url) para quem já tem link próprio. NUNCA gere URL falsa.
  if (p === '/api/payment-links' && method === 'POST') {
    if (!requireDb(res)) return;
    try {
      const body = await readJson(req);
      const productName = typeof body.product_name === 'string' ? body.product_name.trim() : '';
      const amountCents = Number(body.amount_cents);
      const methodPay = String(body.method || '');
      const installments = body.installments === undefined ? 1 : Number(body.installments);
      const type = ['physical', 'course', 'service', 'mentorship'].includes(body.type) ? body.type : 'physical';
      const tone = ['urgent', 'friendly', 'professional'].includes(body.tone) ? body.tone : 'friendly';
      if (productName.length < 1 || productName.length > 120) return send(res, 400, { error: 'Nome do produto obrigatório (1 a 120 caracteres)' });
      if (!Number.isInteger(amountCents) || amountCents <= 0) return send(res, 400, { error: 'Valor inválido (centavos, maior que zero)' });
      if (!['pix', 'link', 'boleto'].includes(methodPay)) return send(res, 400, { error: 'Forma de pagamento inválida (pix, link ou boleto)' });
      if (!Number.isInteger(installments) || installments < 1 || installments > 21) return send(res, 400, { error: 'Parcelas inválidas (1 a 21)' });
      if (methodPay === 'pix' && installments !== 1) return send(res, 400, { error: 'PIX é à vista (1 parcela)' });
      const manualUrl = typeof body.manual_url === 'string' && body.manual_url.trim() ? body.manual_url.trim() : null;
      if (manualUrl && !isHttpUrl(manualUrl)) return send(res, 400, { error: 'URL manual inválida — use http:// ou https://' });
      const refCode = crypto.randomBytes(3).toString('hex').toUpperCase();
      const status = manualUrl ? 'active' : 'awaiting_manual_link';
      const r = await query(
        "INSERT INTO payment_links (tenant_id, seller_user_id, product_name, amount_cents, method, installments, type, tone, manual_url, status, provider, ref_code) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'manual',$11) RETURNING id, seller_user_id, product_name, amount_cents, method, installments, type, tone, manual_url, status, provider, zoop_ref, zoop_url, ref_code, created_at",
        [req.session.tenantId, body.seller_user_id || req.session.userId, productName, amountCents, methodPay, installments, type, tone, manualUrl, status, refCode]);
      return send(res, 201, Object.assign({}, r.rows[0], {
        url: manualUrl,
        payment_provider_connected: false,
        note: manualUrl
          ? 'Link manual registrado. O provedor de pagamento (Zoop) ainda não está conectado.'
          : 'Link registrado aguardando o link manual. O provedor de pagamento (Zoop) ainda não está conectado — nenhum link foi gerado automaticamente.',
      }));
    } catch (e) { return serverError(res, e); }
  }
  const payLinkMatch = p.match(/^\/api\/payment-links\/(\d+)$/);
  if (payLinkMatch && method === 'DELETE') {
    if (!requireDb(res)) return;
    try {
      const r = await query("DELETE FROM payment_links WHERE id=$1 AND tenant_id=$2 RETURNING id", [payLinkMatch[1], req.session.tenantId]);
      if (!r.rows.length) return send(res, 404, { error: 'Link não encontrado' });
      return send(res, 200, { deleted: true, id: Number(payLinkMatch[1]) });
    } catch (e) { return serverError(res, e); }
  }
  // --- Vitrine (configuração do tenant) ---
  if (p === '/api/vitrine' && method === 'GET') {
    if (!requireDb(res)) return;
    try {
      const r = await query('SELECT id, title, slug, active FROM vitrine_settings WHERE tenant_id=$1', [req.session.tenantId]);
      return send(res, 200, r.rows[0] || null);
    } catch (e) { return serverError(res, e); }
  }
  if (p === '/api/vitrine' && (method === 'PUT' || method === 'POST')) {
    if (!requireDb(res)) return;
    try {
      const body = await readJson(req);
      const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 120) : 'Minha vitrine';
      const slug = slugify(body.slug || title);
      const active = body.active === undefined ? true : !!body.active;
      const r = await query(
        'INSERT INTO vitrine_settings (tenant_id, title, slug, active) VALUES ($1,$2,$3,$4) ON CONFLICT (tenant_id) DO UPDATE SET title=EXCLUDED.title, slug=EXCLUDED.slug, active=EXCLUDED.active RETURNING id, title, slug, active',
        [req.session.tenantId, title, slug, active]);
      return send(res, 200, r.rows[0]);
    } catch (e) {
      if (e && e.code === '23505') return send(res, 409, { error: 'Este endereço de vitrine (slug) já está em uso' });
      return serverError(res, e);
    }
  }

  // Favicon embutido (o push via API não aceita binário; serve o PNG 32px)
  if (method === 'GET' && p === '/favicon.ico') {
    const buf = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAIFElEQVR4nI1Wa4yV1RVda5/vPubOnRlmYIZhgMIwqG1ExCItirUQSlIUq6ZifYX6INo2bWxaG3/YtNrWaFOMJtVqidpGTZu2UfvQ+iAGfFAIRpSHAbTDWxAEZoZ53Jl7v7NXf3wXbWLSdOckX/IlZ+991l5nncVp590HACaIEECYSQ4BEGGgJAA0kYSMqtYsQDSJNNApgnQJApygRDcSosMAgCCzDxRMCAAJgRRZr+QI8sQ8jZzc1NeYH6WQIMKdUYguCRAJUCDMQQGAIUQAQCAFQpILEgAAojtIkDLUZMO1wuGTzd+au/aCqe8dGGwbqJZcRhLM+gQgyEgHBIG0RKIBiACdhAmQ0aQMMRgJEqmzJT/ymZbjldawpGf76eOP9I3lO8uDr+yePVQtBnOBEoFAEDCaA4SU0A3myvKCgEgHABkAmkOA1dFeMWf9VWe/GWuY0tJ3Xnfv3euWDdWKSeJykhLdJUOAk6QABlkdKqIeAsA6lBAAJ91DoA9VSzc+e8P9ry8OjY4yHt5w4V1rL82FmO1XfZTMdgEQKFkCOOqpIApEhqiZu5tkNEDZgTSpZbC75chrO2YcHOxYOKO3u/Vo1XNGrzMEoEK9HGUySCZBp/oXCcAd7pCCYAQYRXgNSWuxeln3y+s/mj+UmzlUCbe/fPnExoHogaBgAiECkgmUQCdAJUYCIeMPYwaQAybRDHA5kDMdHyn9ZP6Ts8+dkyz47dziY1qz8tGtS/acaCtaJUWSS4IUXVnbDgWJoiRYllqqMx7Mhi9IkIOeT9ITlealU1/95pKhL1798Ny2jUOVdk6afvPsfzpyXR0N+TyPHR8aqcQQrD5IOiBTRm8RQHYJSBCUG7JZSYFxuNYwvWnf/Zc9l7vw6bHhD8eev6iw/9E4+cZLejb1dJy8946Ln3/86j8+ePnp3c39A5WEJjfVcwKCZfSvTwgQRAoUzYOlY17Mc2T1xQ91XfpUlW185csF77PDr4wm0yZ2tyzqfPWHv9xw28+f277r6N8fv/aihTP6T46GEOp9EhE0KMtLKFsCHWKgKrGR6ehjFz1w7opfj7I7vPT53NBuz+dtbCQ5ukZdy5f3rDlrRnHVT5f9avWGW+968ZF7lk2f0pymMQSv8xSZFklZmYy7Rs8F7x9tadLhp5avXnzLPZXRpuSlc5LKYeQCYpV55g4+M5afde4sVvc+mxTHrbxqzhO/2bBuw74brzxn/8ETY7X0lCZ5ImT6ECnSBHC4VhodixdOWn/fte+ftuj2yt4thV0PWA4IRkUCoNnYiI5txKRF131uzffvfCHxwW/cMK8yWlt4Xvd1V5x98NDAe3sGCgVFj5x+/qpImkVGO1ltCKrO6ehdMX/X8iXNhZYZY//+R2FgJ4ohu2zw7M4QgltDreem3N5H5q5a+d0ffOemK2ZlUkdw9R82/ujuV9rHl2ppLZEYoFotyVnl8jO2Xjln+4WzKsXW9rT//dj7dCEAxQD4xxKgLD3NqiPx+DuFjtOvP+f1d3ZdIyl6pqBqn1BOQiZrTEi5rCU3/MTXH53bcwDWGCuWntiREMhbdhucMEHKqEwBoizHYt/GaLOvOXfnsj+v++CjOZM7yjF6CNY1sTmXNxdImJkPVvM9bUfmTtsXhxAHBkNtIMkZEoPqsg5BEslTalj/baqlfbvaOyvzx7/xu2ffI5C9fp0TGkulXEwBmfVXGpafuWnxjO07Dk2ygjMYzMCMURTMBckiQurm0VJnTRbd3Om0JB3WqK+ct+XFlzZVxmpJCAAmtJZbW4qpR8BsLM19aWrvou7edbtnMg8XHXLIHS6QbgWFUkwaY9IUQ5MnTZ4vx1w5hpJb3kOidNTOnHZ0QnX9M2v2kYhRjaVCe1s5jSKRNOSrf9151nVz1/9+87y+vnJTcaQWrcCIAiCMjBXfP9Tx7tGuA/2tB08kUUnOqi354Y5Sf3db34wJg1NbB8vlGppx64J/PfTCtmuXzZQEsLOjMd0mkklzofLavs9u3Ntzzdmb/7J1zs2L30hGMFZNtu6fvPOjzifeXrD5cE8aY2tL6We3LWws5YeHq8dOjHxwbGjz0WMn3jpaPXmwzN7zp+zcdyTXNj0AcAnA1IlNnp3APeQTXf/sDV897d1NB6ZNKI82NYwc6m9uKo5+5YydE8ojd60t7z5S+sIZTSsu6cGn4tBHlXd7B9a/ub84dfSOG86paxwwdfI4SRASibkQK7HhyS0Likn67eeuI/TI1566bO47GMCk2dve+mDmnbsvmNw1LkZF92CZqIBkMHa1N3S1NyyZ3/lxSSMBTOlsSYwSksxYEWptGHWhwZR68r3nrp7ZdvTMzgMaJSEHpk8ZFwIFfiL6GV3rNkcAgjELAJM7mwr54K6sXgQ8jXRndEuYVmLhF+uWyozCzfNeby8N9fRM+W9r8HFk50iCJcGy1BlE7ePL5VIhyk1CvWpdTz26WhuGX+6d9betc5ioven4jxe9vHbjnuiifbrEp4MA2loaxjXn0jRmLxrl9rHUAHRZQz7e+/rSgaFGFDGrbcemTdvGqtGj0ujxfy53T1PPJcnEjnIakQBQ3RlEUCQlRLeCxf0DHVf96ZbPjDsSupY99eDSUjH5P9r/JCZOKEVPk7qVI+BGoG5LBScb8rUtH3a/sWfaTT1Nb2/fv/7NNMMXzDwIAWSm6ZTXyrbKyOP9Ixs3f9BYSjh9wSrAAeiUAagDaQ6AoplO9FfTqBBM8mywWRpIlOpOJDPwjJaZebKpMZ8P/A8FEWtdvy79jwAAAABJRU5ErkJggg==', 'base64');
    res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=604800' });
    return res.end(buf);
  }

  // --- Arquivos estáticos (front) ---
  if (method === 'GET') {
    let rawPath;
    try { rawPath = decodeURIComponent(p); } catch (e) { return send(res, 400, { error: 'URL inválida' }); }
    let filePath = path.join(PUBLIC_DIR, rawPath === '/' ? 'index.html' : rawPath);
    if (!filePath.startsWith(PUBLIC_DIR)) return send(res, 403, { error: 'Proibido' });
    if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) filePath = path.join(filePath, 'index.html');
    if (!fs.existsSync(filePath)) return send(res, 404, 'Não encontrado', 'text');
    const ext = path.extname(filePath).toLowerCase();
    if (ext === '.html' && !parseCookies(req).md_lang) {
      const hint = String(req.headers['accept-language'] || '').toLowerCase();
      const hinted = hint.startsWith('en') ? 'en' : (hint.startsWith('es') ? 'es' : (hint.startsWith('pt') ? 'pt' : null));
      if (hinted) res.setHeader('Set-Cookie', 'md_lang_hint=' + hinted + '; Path=/; Max-Age=' + (30 * 24 * 60 * 60) + '; SameSite=Lax');
    }
    const mime = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' }[ext] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': mime });
    return fs.createReadStream(filePath).pipe(res);
  }
  return send(res, 404, { error: 'Não encontrado' });
}

// ---------- Worker da fila (a cada 60s) ----------
// Respeita o horário de funcionamento do tenant e o intervalo entre envios
// de cada grupo. Envio real via Evolution API (sendText para o group_jid);
// sem EVOLUTION_API_KEY cai no provedor genérico antigo
// (WHATSAPP_PROVIDER_URL) e, sem nenhum dos dois, os itens ficam em
// "queued" e nada é marcado como enviado. Sem conexão conectada o item
// continua na fila (não falha à toa); erro respondido pela Evolution marca
// failed com motivo resumido; Evolution inalcançável mantém queued.
let workerRunning = false;
let providerWarnedAt = 0;
async function runQueueWorker() {
  if (workerRunning || !pool) return;
  workerRunning = true;
  try {
    const useEvolution = evolutionConfigured();
    if (!useEvolution && !WHATSAPP_PROVIDER_URL) {
      if (Date.now() - providerWarnedAt > 60 * 60 * 1000) {
        console.warn('[fila] WhatsApp não configurado (EVOLUTION_API_KEY) — itens da fila seguem em "queued", nada é marcado como enviado.');
        providerWarnedAt = Date.now();
      }
      return;
    }
    if (useEvolution) { await ensureWhatsappSchema(); await ensurePhotoAdSchema(); }
    const due = await query("SELECT q.*, g.group_jid, g.connection_id, c.instance_name, c.status AS conn_status, t.operating_days, t.operating_start, t.operating_end FROM queue_items q JOIN tenants t ON t.id=q.tenant_id LEFT JOIN whatsapp_groups g ON g.id=q.group_id LEFT JOIN whatsapp_connections c ON c.id=g.connection_id WHERE q.status='queued' AND q.scheduled_at <= now() ORDER BY q.priority DESC, q.scheduled_at ASC LIMIT 20");
    const stateCache = new Map(); // instance_name -> status nesta volta
    for (const item of due.rows) {
      const now = new Date();
      const days = String(item.operating_days || '1,2,3,4,5').split(',').map(Number);
      if (!days.includes(now.getDay())) { await query("UPDATE queue_items SET status='skipped' WHERE id=$1", [item.id]); continue; }
      const hhmm = now.toTimeString().slice(0, 5);
      const start = String(item.operating_start).slice(0, 5);
      const end = String(item.operating_end).slice(0, 5);
      if (hhmm < start || hhmm >= end) continue; // fora do horário: tenta na próxima volta
      const last = await query("SELECT sent_at FROM queue_items WHERE group_id=$1 AND status='sent' ORDER BY sent_at DESC LIMIT 1", [item.group_id]);
      if (last.rows.length && last.rows[0].sent_at) {
        const gapMin = (Date.now() - new Date(last.rows[0].sent_at).getTime()) / 60000;
        if (gapMin < item.interval_minutes) {
          const next = new Date(new Date(last.rows[0].sent_at).getTime() + item.interval_minutes * 60000);
          await query('UPDATE queue_items SET scheduled_at=$1 WHERE id=$2', [next, item.id]);
          continue;
        }
      }
      try {
        if (useEvolution) {
          if (!item.group_jid) {
            await query("UPDATE queue_items SET status='failed', last_error='Grupo sem ID do WhatsApp — sincronize os grupos da conexão' WHERE id=$1", [item.id]);
            continue;
          }
          if (!item.instance_name) continue; // grupo sem conexão: espera conectar
          let connStatus = stateCache.get(item.instance_name);
          if (!connStatus) {
            try {
              connStatus = await refreshConnectionStatus({ id: item.connection_id, instance_name: item.instance_name });
            } catch (e) {
              if (e.unreachable) return; // Evolution fora: tenta na próxima volta, sem falhar itens
              connStatus = 'disconnected';
            }
            stateCache.set(item.instance_name, connStatus);
          }
          if (connStatus !== 'connected') continue; // sem conexão conectada: continua queued
          const text = item.link_url && !String(item.content).includes(item.link_url)
            ? item.content + '\n' + item.link_url : item.content;
          try {
            if (item.media_id) {
              const mr = await query('SELECT kind, mime_type, status, data FROM ad_media WHERE id=$1 AND tenant_id=$2',
                [item.media_id, item.tenant_id]);
              const media = mr.rows[0];
              if (!media || media.status !== 'ready' || !media.data) {
                await query("UPDATE queue_items SET status='failed', last_error='Mídia do post não está pronta ou foi removida — gere o criativo/vídeo de novo' WHERE id=$1", [item.id]);
                continue;
              }
              const isVideo = media.kind === 'video' || String(media.mime_type).startsWith('video/');
              const captionFits = text.length <= 1024;
              await evolutionRequest('POST', '/message/sendMedia/' + encodeURIComponent(item.instance_name), {
                number: item.group_jid,
                mediatype: isVideo ? 'video' : 'image',
                mimetype: media.mime_type,
                media: Buffer.from(media.data).toString('base64'),
                caption: captionFits ? text : '',
                fileName: 'anuncio-' + item.media_id + (isVideo ? '.mp4' : '.jpg'),
              }, 120000);
              if (!captionFits) {
                await evolutionRequest('POST', '/message/sendText/' + encodeURIComponent(item.instance_name),
                  { number: item.group_jid, text });
              }
            } else {
              await evolutionRequest('POST', '/message/sendText/' + encodeURIComponent(item.instance_name),
                { number: item.group_jid, text });
            }
          } catch (e) {
            if (e.unreachable) return; // idem: não marca falha por queda do provedor
            await query('UPDATE queue_items SET status=$1, last_error=$2 WHERE id=$3',
              ['failed', ('WhatsApp recusou o envio: ' + e.message).slice(0, 300), item.id]);
            continue;
          }
          await query("UPDATE queue_items SET status='sent', sent_at=now(), last_error=NULL WHERE id=$1", [item.id]);
          if (item.post_id) await query("UPDATE posts SET status='sent' WHERE id=$1", [item.post_id]);
        } else {
          const payload = JSON.stringify({ group_jid: item.group_jid || null, group_id: item.group_id, content: item.content, link_url: item.link_url, media_id: item.media_id || null });
          const ok = await new Promise((resolve) => {
            const u = new URL(WHATSAPP_PROVIDER_URL + '/send');
            const lib = u.protocol === 'http:' ? http : https;
            const pr = lib.request(u, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload), ...(WHATSAPP_PROVIDER_TOKEN ? { Authorization: 'Bearer ' + WHATSAPP_PROVIDER_TOKEN } : {}) }, timeout: 15000 }, (rs) => {
              rs.resume();
              rs.on('end', () => resolve(rs.statusCode >= 200 && rs.statusCode < 300));
            });
            pr.on('timeout', () => { pr.destroy(); resolve(false); });
            pr.on('error', () => resolve(false));
            pr.write(payload); pr.end();
          });
          if (ok) {
            await query("UPDATE queue_items SET status='sent', sent_at=now() WHERE id=$1", [item.id]);
            if (item.post_id) await query("UPDATE posts SET status='sent' WHERE id=$1", [item.post_id]);
          } else {
            await query("UPDATE queue_items SET status='failed', last_error='Provedor de WhatsApp não confirmou o envio' WHERE id=$1", [item.id]);
          }
        }
      } catch (e) {
        console.error('[fila] erro ao enviar item', item.id, e && e.message ? e.message : e);
        await query("UPDATE queue_items SET status='failed', last_error='Erro interno ao enviar' WHERE id=$1", [item.id]);
      }
    }
  } catch (e) {
    console.error('[fila] erro do worker:', e && e.message ? e.message : e);
  } finally { workerRunning = false; }
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((e) => serverError(res, e));
});
server.timeout = 180000;
server.headersTimeout = 10000;
server.listen(PORT, HOST, () => {
  console.log(`Multi Divulgadora ouvindo em http://${HOST}:${PORT} (banco: ${pool ? 'configurado' : 'não configurado — /api/health e /api/plans funcionam sem ele'})`);
  setInterval(runQueueWorker, Math.max(250, Number(process.env.QUEUE_WORKER_MS || 60000) || 60000));
  resumeVideoJobs();
});

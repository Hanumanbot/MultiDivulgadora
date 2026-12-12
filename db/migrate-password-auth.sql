-- Multi Divulgadora — migração: auth por formulário (e-mail + senha)
-- Idempotente. O servidor também garante esta coluna sozinho
-- (ensurePasswordColumn em server/index.js), então rodar isto é opcional;
-- serve para deixar o banco explícito/documentado.
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_hash TEXT;

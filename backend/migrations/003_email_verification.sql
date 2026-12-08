BEGIN;
-- Verificação de e-mail no cadastro público (aditiva e compatível com o código anterior).
-- Contas existentes ficam verificadas (DEFAULT true): nenhuma conta legítima é bloqueada.
-- O cadastro novo, quando a verificação está ativa, grava email_verified=false explicitamente.
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified boolean NOT NULL DEFAULT true;
-- Só o hash SHA-256 do token é guardado; uso único (used_at) e expiração (expires_at).
CREATE TABLE IF NOT EXISTS email_verifications (
  id bigserial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);
CREATE INDEX IF NOT EXISTS email_verifications_user_idx ON email_verifications (user_id, created_at DESC);
COMMIT;

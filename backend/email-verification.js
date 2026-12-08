// Verificação de e-mail no cadastro público (Brevo, API transacional, sem dependência nova).
// A chave vem só de variável de ambiente; nada sensível vai a log, resposta ou repositório.
import { createHash, randomBytes } from 'node:crypto';

export const TOKEN_TTL_MINUTES = 24 * 60;
export const RESEND_COOLDOWN_SECONDS = 60;

export function verificationEnabled(env = process.env) {
  return Boolean((env.BREVO_API_KEY || '').trim() && (env.MAIL_FROM || '').trim());
}

export function hashToken(token) { return createHash('sha256').update(String(token)).digest('hex'); }
export function newToken() { return randomBytes(32).toString('base64url'); }

/** Origem do link vem da configuração, nunca do cabeçalho Host. */
export function verificationLink(token, env = process.env) {
  const base = (env.PUBLIC_APP_URL || String(env.FRONTEND_URL || '').split(',')[0] || '').trim().replace(/\/$/, '');
  return `${base}/?verificar=${encodeURIComponent(token)}`;
}

async function sendBrevo({ to, subject, text }, env = process.env) {
  const url = env.BREVO_API_URL || 'https://api.brevo.com/v3/smtp/email';
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'api-key': env.BREVO_API_KEY.trim(), accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify({ sender: { name: env.MAIL_FROM_NAME || 'TaskFlow', email: env.MAIL_FROM.trim() }, to: [{ email: to }], subject, textContent: text }),
      signal: AbortSignal.timeout(8000)
    });
    if (!res.ok) console.warn(`envio de e-mail recusado pelo provedor (HTTP ${res.status})`);
    return res.ok;
  } catch (err) {
    console.warn(`envio de e-mail falhou (${err?.name || 'erro'})`);
    return false;
  }
}

export function sendVerificationMail(to, link, appName, env = process.env) {
  return sendBrevo({
    to,
    subject: `Confirme seu e-mail no ${appName}`,
    text: `Você criou uma conta no ${appName}.\n\nAbra o link abaixo para confirmar este e-mail. Ele vale por 24 horas e funciona uma única vez:\n\n${link}\n\nSe não foi você, ignore esta mensagem: a conta não será ativada.`
  }, env);
}

export function sendExistingAccountNotice(to, appName, env = process.env) {
  return sendBrevo({
    to,
    subject: `Tentativa de cadastro no ${appName}`,
    text: `Alguém tentou criar uma conta no ${appName} com este e-mail, que já tem cadastro.\n\nSe foi você, basta entrar com a sua senha. Se não foi, ignore esta mensagem: nada mudou na sua conta.`
  }, env);
}

/** Emite um token novo (invalida os anteriores ainda não usados) e devolve o token em claro, só para o e-mail. */
export async function issueToken(pool, userId) {
  const token = newToken();
  await pool.query('UPDATE email_verifications SET used_at=now() WHERE user_id=$1 AND used_at IS NULL', [userId]);
  await pool.query(
    `INSERT INTO email_verifications (user_id, token_hash, expires_at) VALUES ($1,$2, now() + make_interval(mins => $3))`,
    [userId, hashToken(token), TOKEN_TTL_MINUTES]
  );
  return token;
}

/** Consumo atômico: só um uso válido. Devolve o user_id ou null. */
export async function consumeToken(pool, token) {
  const { rows } = await pool.query(
    `UPDATE email_verifications SET used_at=now() WHERE token_hash=$1 AND used_at IS NULL AND expires_at > now() RETURNING user_id`,
    [hashToken(token)]
  );
  if (!rows[0]) return null;
  await pool.query('UPDATE users SET email_verified=true WHERE id=$1', [rows[0].user_id]);
  return rows[0].user_id;
}

export async function recentlyIssued(pool, userId) {
  const { rows } = await pool.query(
    `SELECT 1 FROM email_verifications WHERE user_id=$1 AND created_at > now() - make_interval(secs => $2) LIMIT 1`,
    [userId, RESEND_COOLDOWN_SECONDS]
  );
  return rows.length > 0;
}

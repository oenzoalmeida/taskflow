// Verificação de e-mail no cadastro público (Brevo, API transacional, sem dependência nova).
// A chave vem só de variável de ambiente; nada sensível vai a log, resposta ou repositório.
import { createHash, randomBytes } from 'node:crypto';
import { emailProviderUrl } from './email-provider-url.js';

// Nenhuma senha escolhida no cadastro público pode autenticar uma conta pendente.
const PENDING_PASSWORD_MARKER = '!pending-email-verification!';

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
  const url = emailProviderUrl(env);
  if (!url) {
    console.warn('envio de e-mail bloqueado: destino do provedor inválido');
    return false;
  }
  try {
    const res = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      headers: { 'api-key': env.BREVO_API_KEY.trim(), accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify({ sender: { name: env.MAIL_FROM_NAME || 'NexoPlan', email: env.MAIL_FROM.trim() }, to: [{ email: to }], subject, textContent: text }),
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
    text: `Foi solicitado um cadastro no ${appName}.\n\nAbra o link abaixo para definir sua senha e confirmar este e-mail. Ele vale por 24 horas e funciona uma única vez:\n\n${link}\n\nSe não foi você, ignore esta mensagem: a conta não será ativada.`
  }, env);
}

export function sendExistingAccountNotice(to, appName, env = process.env) {
  return sendBrevo({
    to,
    subject: `Tentativa de cadastro no ${appName}`,
    text: `Alguém tentou criar uma conta no ${appName} com este e-mail, que já tem cadastro.\n\nSe foi você, basta entrar com a sua senha. Se não foi, ignore esta mensagem: nada mudou na sua conta.`
  }, env);
}

async function inTransaction(pool, work) {
  const client = await pool.connect();
  let discard;
  try {
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      discard = rollbackError;
    }
    throw error;
  } finally {
    client.release(discard);
  }
}

async function lockUserByEmail(client, email) {
  const { rows } = await client.query(
    'SELECT id, email_verified, active, role FROM users WHERE lower(email)=lower($1) LIMIT 1 FOR UPDATE',
    [email]
  );
  return rows[0];
}

// Chamado apenas enquanto a transação detém o lock do usuário (ou acabou de inserir o usuário).
// O token em claro só sai para o envio, depois do commit.
async function issueToken(client, userId) {
  const token = newToken();
  await client.query('UPDATE email_verifications SET used_at=statement_timestamp() WHERE user_id=$1 AND used_at IS NULL', [userId]);
  await client.query(
    `INSERT INTO email_verifications (user_id, token_hash, created_at, expires_at)
     VALUES ($1,$2,statement_timestamp(),statement_timestamp() + make_interval(mins => $3))`,
    [userId, hashToken(token), TOKEN_TTL_MINUTES]
  );
  return token;
}

export function registerForVerification(pool, { name, email }) {
  return inTransaction(pool, async client => {
    let user = await lockUserByEmail(client, email);
    if (!user) {
      const { rows } = await client.query(
        `INSERT INTO users (name,email,password_hash,role,active,email_verified) VALUES ($1,$2,$3,'USER',true,false)
         ON CONFLICT (email) DO NOTHING RETURNING id`,
        [name, email, PENDING_PASSWORD_MARKER]
      );
      if (rows[0]) return { token: await issueToken(client, rows[0].id) };

      // Outro cadastro criou o usuário. Uma nova leitura enxerga o estado confirmado após a espera.
      user = await lockUserByEmail(client, email);
    }
    if (!user) return {};
    if (user.email_verified) return { existing: true };
    if (!user.active || user.role !== 'USER') return {};

    // Um novo cadastro pendente atualiza o nome e o link, nunca define a senha.
    await client.query('UPDATE users SET name=$1, password_hash=$2 WHERE id=$3', [name, PENDING_PASSWORD_MARKER, user.id]);
    return { token: await issueToken(client, user.id) };
  });
}

export function resendVerification(pool, email) {
  return inTransaction(pool, async client => {
    const user = await lockUserByEmail(client, email);
    if (!user?.active || user.email_verified || user.role !== 'USER') return null;
    const { rows } = await client.query(
      `SELECT 1 FROM email_verifications
       WHERE user_id=$1 AND created_at > statement_timestamp() - make_interval(secs => $2) LIMIT 1`,
      [user.id, RESEND_COOLDOWN_SECONDS]
    );
    return rows.length ? null : issueToken(client, user.id);
  });
}

export function completeVerification(pool, token, passwordHash) {
  return inTransaction(pool, async client => {
    const tokenHash = hashToken(token);
    // O subselect só identifica a conta. O lock é sempre no usuário antes do token.
    const { rows: [user] } = await client.query(
      `SELECT id, email_verified, active, role FROM users
       WHERE id=(SELECT user_id FROM email_verifications WHERE token_hash=$1)
       FOR UPDATE`,
      [tokenHash]
    );
    if (!user?.active || user.email_verified || user.role !== 'USER') return null;

    // Revalida sob o lock: o cadastro ou reenvio anterior pode ter invalidado o link durante a espera.
    const { rowCount } = await client.query(
      `UPDATE email_verifications SET used_at=statement_timestamp()
       WHERE token_hash=$1 AND user_id=$2 AND used_at IS NULL AND expires_at > statement_timestamp()`,
      [tokenHash, user.id]
    );
    if (!rowCount) return null;
    await client.query(
      'UPDATE users SET password_hash=$1, email_verified=true, must_change_password=false, auth_version=auth_version+1 WHERE id=$2',
      [passwordHash, user.id]
    );
    return user.id;
  });
}

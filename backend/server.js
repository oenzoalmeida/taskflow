import { createRateLimitCleanup } from './maintenance.js';
import { databaseOptions, positiveInteger, proxyHops, createAuthRateLimit } from './security.js';
import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { csrfOriginReferer } from './csrf-origin.js';
import bcrypt from 'bcryptjs';
import { generateTemporaryPassword, isStrongTemporaryPassword } from './temp-password.js';
import jwt from 'jsonwebtoken';
import pg from 'pg';
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path';
import { verificationEnabled, verificationLink, issueToken, consumeToken, recentlyIssued, sendVerificationMail, sendExistingAccountNotice } from './email-verification.js';

const { Pool } = pg;
const app = express();
const port = process.env.PORT || 10000;
// FRONTEND_URL aceita uma ou mais origens separadas por vírgula (transição
// Render -> Cloudflare Pages). Com um único valor (ou o default), o
// comportamento permanece idêntico ao anterior (origin fixa).
const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5500';
const frontendOrigins = frontendUrl.split(',').map(origin => origin.trim()).filter(Boolean);
const jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret) throw new Error('JWT_SECRET is required');

const pool = new Pool(databaseOptions());
pool.on('error', () => console.error('Database pool unavailable'));
app.set('trust proxy', proxyHops());
app.use(cors({ origin: frontendOrigins.length > 1 ? frontendOrigins : frontendUrl, credentials: true }));
app.use(express.json({ limit: '256kb' }));
app.use(cookieParser());
app.use(csrfOriginReferer({ cookieName: 'taskflow_session', allowedOrigins: frontendOrigins }));

const authRateLimit = createAuthRateLimit(pool, {
  max: positiveInteger(process.env.RATE_LIMIT_MAX, 10, 'RATE_LIMIT_MAX'),
  windowMs: positiveInteger(process.env.RATE_LIMIT_WINDOW_MS, 60000, 'RATE_LIMIT_WINDOW_MS')
});

const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  // Interface e API na mesma origem: cookie first-party (funciona no Safari).
  sameSite: 'lax',
  maxAge: 7 * 24 * 60 * 60 * 1000,
  path: '/'
};

function signUser(user) {
  return jwt.sign({ sub: String(user.id), role: user.role, email: user.email, name: user.name, av: user.auth_version ?? 1 }, jwtSecret, { expiresIn: '7d' });
}

// Troca de senha obrigatória: com must_change_password=true a sessão só acessa
// a leitura da própria conta e a troca de senha. A guarda fica no backend
// (requireAuth cobre todas as rotas protegidas), não apenas na interface.
const PASSWORD_CHANGE_ALLOWLIST = new Set(['/api/auth/me', '/api/auth/change-password']);

function requireAuth(req, res, next) {
  let payload;
  try {
    const token = req.cookies.taskflow_session;
    if (!token) return res.status(401).json({ error: 'Não autenticado' });
    payload = jwt.verify(token, jwtSecret);
  } catch {
    return res.status(401).json({ error: 'Sessão inválida ou expirada' });
  }

  // Revalida o usuário a cada requisição: desativação e mudanças de papel
  // devem ter efeito imediato, mesmo para tokens ainda não expirados.
  Promise.resolve()
    .then(() => pool.query('SELECT id, role, active, must_change_password, auth_version FROM users WHERE id=$1', [payload.sub]))
    .then(({ rows }) => {
      const user = rows[0];
      if (!user || !user.active) return res.status(401).json({ error: 'Conta inativa ou inexistente' });
      // Tokens de uma auth_version antiga perdem a validade: trocar a senha
      // revoga todas as sessões anteriores na hora.
      if ((payload.av ?? 1) !== user.auth_version) return res.status(401).json({ error: 'Sessão inválida ou expirada' });
      req.user = { ...payload, sub: user.id, role: user.role, mustChangePassword: user.must_change_password };
      if (user.must_change_password && !PASSWORD_CHANGE_ALLOWLIST.has(req.path)) {
        return res.status(403).json({ error: 'Troca de senha obrigatória no primeiro acesso', code: 'MUST_CHANGE_PASSWORD' });
      }
      next();
    })
    .catch(next);
}

function requireAdmin(req, res, next) {
  if (req.user?.role !== 'ADMIN') return res.status(403).json({ error: 'Acesso restrito ao administrador' });
  next();
}

// Express 4 não captura rejeições em handlers async: sem isto, um erro de DB
// deixa a requisição pendurada até timeout do cliente. Envolve cada handler e
// encaminha o erro ao middleware final, que responde 500 genérico (sem vazar
// detalhes internos) e registra a causa no log do servidor.
const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

app.get('/api/internal/maintenance/rate-limits', createRateLimitCleanup(pool));

app.get('/health', (_req, res) => res.json({ status: 'ok', service: 'taskflow' }));

const APP_NAME = 'TaskFlow';
const NEUTRAL_REGISTER = 'Se o e-mail puder ser usado, enviamos um link de confirmação. Abra a mensagem (confira também o spam) para ativar a conta.';

app.post('/api/auth/register', authRateLimit, asyncHandler(async (req, res) => {
  const name = String(req.body?.name || '').trim();
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  if (name.length < 2 || !email.includes('@') || password.length < 12) {
    return res.status(400).json({ error: 'Preencha nome, e-mail válido e senha com pelo menos 12 caracteres' });
  }
  const verify = verificationEnabled();
  try {
    // Mesmo custo de hash em todos os ramos: o tempo não revela se o e-mail já existe.
    const passwordHash = await bcrypt.hash(password, 12);
    if (!verify) {
      const { rows } = await pool.query(
        `INSERT INTO users (name,email,password_hash,role,active) VALUES ($1,$2,$3,'USER',true)
         RETURNING id,name,email,role,active`,
        [name, email, passwordHash]
      );
      const user = rows[0];
      return res.cookie('taskflow_session', signUser(user), cookieOptions).status(201).json({ user });
    }
    // Verificação ativa: a conta nasce não verificada, sem sessão. Resposta idêntica para e-mail novo e já cadastrado.
    const { rows: found } = await pool.query('SELECT id, email_verified FROM users WHERE lower(email)=lower($1) LIMIT 1', [email]);
    const existing = found[0];
    if (!existing) {
      const { rows } = await pool.query(
        `INSERT INTO users (name,email,password_hash,role,active,email_verified) VALUES ($1,$2,$3,'USER',true,false) RETURNING id`,
        [name, email, passwordHash]
      );
      await sendVerificationMail(email, verificationLink(await issueToken(pool, rows[0].id)), APP_NAME);
    } else if (!existing.email_verified) {
      // Quem cadastra por último e confirma pelo e-mail fica com a conta: um cadastro anterior de terceiro não prende o endereço.
      await pool.query('UPDATE users SET name=$1, password_hash=$2 WHERE id=$3 AND email_verified=false', [name, passwordHash, existing.id]);
      await sendVerificationMail(email, verificationLink(await issueToken(pool, existing.id)), APP_NAME);
    } else {
      await sendExistingAccountNotice(email, APP_NAME);
    }
    return res.status(202).json({ verification: true, message: NEUTRAL_REGISTER });
  } catch (err) {
    if (err.code === '23505') return res.status(verify ? 202 : 400).json(verify ? { verification: true, message: NEUTRAL_REGISTER } : { error: 'Não foi possível criar a conta com esses dados.' });
    console.error(err);
    res.status(500).json({ error: 'Não foi possível criar a conta' });
  }
}));

app.post('/api/auth/verify-email', authRateLimit, asyncHandler(async (req, res) => {
  const token = String(req.body?.token || '');
  if (!token || token.length > 200 || !(await consumeToken(pool, token))) {
    return res.status(400).json({ error: 'Link inválido ou expirado. Peça um novo link de confirmação.' });
  }
  res.json({ ok: true, message: 'E-mail confirmado. Agora você já pode entrar.' });
}));

app.post('/api/auth/resend-verification', authRateLimit, asyncHandler(async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (verificationEnabled() && email.includes('@')) {
    const { rows } = await pool.query('SELECT id, email_verified, active FROM users WHERE lower(email)=lower($1) LIMIT 1', [email]);
    const u = rows[0];
    if (u && u.active && !u.email_verified && !(await recentlyIssued(pool, u.id))) {
      await sendVerificationMail(email, verificationLink(await issueToken(pool, u.id)), APP_NAME);
    }
  }
  res.status(202).json({ message: 'Se houver uma conta aguardando confirmação, enviamos um novo link.' });
}));

app.post('/api/auth/login', authRateLimit, asyncHandler(async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  try {
    const { rows } = await pool.query('SELECT * FROM users WHERE lower(email)=lower($1) LIMIT 1', [email]);
    const user = rows[0];
    if (!user || !user.active || !(await bcrypt.compare(password, user.password_hash))) {
      return res.status(401).json({ error: 'E-mail ou senha inválidos' });
    }
    // Só depois de a senha conferir (não revela cadastro a quem não a conhece).
    if (user.email_verified === false) {
      return res.status(403).json({ error: 'Confirme seu e-mail para entrar. Use o link que enviamos ou peça um novo.', code: 'EMAIL_NOT_VERIFIED' });
    }
    const safeUser = { id: user.id, name: user.name, email: user.email, role: user.role, active: user.active, must_change_password: Boolean(user.must_change_password), auth_version: user.auth_version ?? 1 };
    res.cookie('taskflow_session', signUser(safeUser), cookieOptions).json({ user: safeUser });
  } catch (err) {
    // Erro de DB/inesperado não pode derrubar o processo com unhandled rejection.
    console.error('login error:', err);
    res.status(500).json({ error: 'Erro interno ao autenticar. Tente novamente.' });
  }
}));

app.post('/api/auth/logout', (_req, res) => {
  res.clearCookie('taskflow_session', { ...cookieOptions, maxAge: undefined }).status(204).end();
});

app.post('/api/auth/change-password', authRateLimit, requireAuth, asyncHandler(async (req, res) => {
  const currentPassword = String(req.body?.current_password || '');
  const newPassword = String(req.body?.new_password || '');
  if (newPassword.length < 12) return res.status(400).json({ error: 'A nova senha precisa de pelo menos 12 caracteres' });
  if (newPassword === currentPassword) return res.status(400).json({ error: 'A nova senha precisa ser diferente da senha temporária' });
  const { rows: found } = await pool.query('SELECT id,name,email,role,active,password_hash,auth_version FROM users WHERE id=$1', [req.user.sub]);
  const current = found[0];
  if (!current || !(await bcrypt.compare(currentPassword, current.password_hash))) {
    return res.status(401).json({ error: 'Senha atual incorreta' });
  }
  const passwordHash = await bcrypt.hash(newPassword, 12);
  const { rows: updated } = await pool.query(
    `UPDATE users SET password_hash=$1, must_change_password=false, auth_version=auth_version+1
     WHERE id=$2 RETURNING id,name,email,role,active,must_change_password,auth_version`,
    [passwordHash, current.id]
  );
  const fresh = updated[0];
  // A nova sessão já nasce na auth_version atual; todas as anteriores morrem.
  res.cookie('taskflow_session', signUser(fresh), cookieOptions).json({ user: { id: fresh.id, name: fresh.name, email: fresh.email, role: fresh.role, active: fresh.active, must_change_password: fresh.must_change_password } });
}));

app.get('/api/auth/me', requireAuth, asyncHandler(async (req, res) => {
  const { rows } = await pool.query('SELECT id,name,email,role,active,must_change_password FROM users WHERE id=$1', [req.user.sub]);
  if (!rows[0] || !rows[0].active) return res.status(401).json({ error: 'Conta indisponível' });
  res.json({ user: rows[0] });
}));

app.get('/api/tasks', requireAuth, asyncHandler(async (req, res) => {
  const { rows } = await pool.query('SELECT id,title,completed,created_at,updated_at FROM tasks WHERE user_id=$1 ORDER BY created_at DESC', [req.user.sub]);
  res.json({ tasks: rows });
}));

app.post('/api/tasks', requireAuth, asyncHandler(async (req, res) => {
  const title = String(req.body?.title || '').trim();
  if (!title || title.length > 240) return res.status(400).json({ error: 'Informe uma tarefa válida' });
  const { rows } = await pool.query('INSERT INTO tasks (user_id,title) VALUES ($1,$2) RETURNING id,title,completed,created_at,updated_at', [req.user.sub, title]);
  res.status(201).json({ task: rows[0] });
}));

app.patch('/api/tasks/:id', requireAuth, asyncHandler(async (req, res) => {
  // Aceita title e/ou completed; campos ausentes ficam inalterados.
  // user_id e created_at nunca entram no SET: autoria e data de criação são preservadas.
  const body = req.body ?? {};
  const updates = [];
  const values = [];
  if (Object.prototype.hasOwnProperty.call(body, 'completed')) {
    values.push(Boolean(body.completed));
    updates.push(`completed=$${values.length}`);
  }
  if (Object.prototype.hasOwnProperty.call(body, 'title')) {
    const title = String(body.title || '').trim();
    if (!title || title.length > 240) return res.status(400).json({ error: 'Informe uma tarefa válida' });
    values.push(title);
    updates.push(`title=$${values.length}`);
  }
  if (!updates.length) return res.status(400).json({ error: 'Nada para atualizar' });
  values.push(req.params.id, req.user.sub);
  const { rows } = await pool.query(
    `UPDATE tasks SET ${updates.join(', ')}, updated_at=now() WHERE id=$${values.length - 1} AND user_id=$${values.length} RETURNING id,title,completed,created_at,updated_at`,
    values
  );
  if (!rows[0]) return res.status(404).json({ error: 'Tarefa não encontrada' });
  res.json({ task: rows[0] });
}));

app.delete('/api/tasks/:id', requireAuth, asyncHandler(async (req, res) => {
  const result = await pool.query('DELETE FROM tasks WHERE id=$1 AND user_id=$2', [req.params.id, req.user.sub]);
  if (!result.rowCount) return res.status(404).json({ error: 'Tarefa não encontrada' });
  res.status(204).end();
}));

app.delete('/api/account', requireAuth, asyncHandler(async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM tasks WHERE user_id=$1', [req.user.sub]);
    await client.query('DELETE FROM users WHERE id=$1', [req.user.sub]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  res.clearCookie('taskflow_session', { ...cookieOptions, maxAge: undefined }).status(204).end();
}));

app.get('/api/admin/overview', requireAuth, requireAdmin, asyncHandler(async (_req, res) => {
  const [users, tasks] = await Promise.all([
    pool.query("SELECT COUNT(*)::int total, COUNT(*) FILTER (WHERE active)::int active FROM users WHERE role='USER'"),
    pool.query('SELECT COUNT(*)::int total, COUNT(*) FILTER (WHERE completed)::int completed FROM tasks')
  ]);
  res.json({ users: users.rows[0], tasks: tasks.rows[0] });
}));

app.get('/api/admin/users', requireAuth, requireAdmin, asyncHandler(async (_req, res) => {
  const { rows } = await pool.query('SELECT id,name,email,role,active,created_at FROM users ORDER BY created_at DESC');
  res.json({ users: rows });
}));

app.patch('/api/admin/users/:id', requireAuth, requireAdmin, asyncHandler(async (req, res) => {
  const active = Boolean(req.body?.active);
  if (String(req.params.id) === String(req.user.sub)) {
    return res.status(400).json({ error: 'Sua própria conta não pode ser alterada pelo painel' });
  }
  const { rows: found } = await pool.query('SELECT id,role,active FROM users WHERE id=$1', [req.params.id]);
  const target = found[0];
  if (!target) return res.status(404).json({ error: 'Usuário não encontrado' });
  if (target.role === 'ADMIN' && target.active && !active) {
    const { rows: admins } = await pool.query("SELECT COUNT(*)::int n FROM users WHERE role='ADMIN' AND active");
    if (admins[0].n <= 1) return res.status(409).json({ error: 'Não é possível desativar o último administrador ativo' });
  }
  const { rows } = await pool.query('UPDATE users SET active=$1 WHERE id=$2 RETURNING id,name,email,role,active,created_at', [active, req.params.id]);
  res.json({ user: rows[0] });
}));

// Recuperação segura sem e-mail: o admin gera uma senha temporária exclusiva.
// A conta passa a exigir troca no próximo acesso e as sessões antigas caem.
app.post('/api/admin/users/:id/reset-password', requireAuth, requireAdmin, asyncHandler(async (req, res) => {
  // Auditoria v4 (item 09): um ADMIN não redefine a senha de outro ADMIN
  // (escalação horizontal entre administradores). Self-reset e usuários
  // comuns seguem permitidos.
  const { rows: targetRows } = await pool.query('SELECT role FROM users WHERE id=$1', [req.params.id]);
  if (!targetRows[0]) return res.status(404).json({ error: 'Usuário não encontrado' });
  if (targetRows[0].role === 'ADMIN' && String(req.params.id) !== String(req.user.sub)) {
    return res.status(403).json({ error: 'Não é permitido redefinir a senha de outro administrador' });
  }
  // Senha digitada pelo admin (opcional): nunca é devolvida na resposta.
  const supplied = req.body?.temporary_password;
  if (supplied !== undefined && !isStrongTemporaryPassword(supplied)) {
    return res.status(400).json({ error: 'A senha temporária precisa ter de 16 a 128 caracteres, com maiúscula, minúscula, número e símbolo' });
  }
  const temp = supplied ?? generateTemporaryPassword();
  const { rows } = await pool.query(
    `UPDATE users SET password_hash=$1, must_change_password=true, auth_version=auth_version+1
     WHERE id=$2 RETURNING id,name,email,role,active,must_change_password`,
    [await bcrypt.hash(temp, 12), req.params.id]);
  if (!rows[0]) return res.status(404).json({ error: 'Usuário não encontrado' });
  res.set('Cache-Control', 'no-store').json(supplied === undefined ? { user: rows[0], temporary_password: temp } : { user: rows[0] });
}));
app.post('/api/admin/users/:id/revoke-sessions', requireAuth, requireAdmin, asyncHandler(async (req, res) => {
  const { rows } = await pool.query('UPDATE users SET auth_version=auth_version+1 WHERE id=$1 RETURNING id', [req.params.id]);
  if (!rows[0]) return res.status(404).json({ error: 'Usuário não encontrado' });
  res.status(204).end();
}));
app.post('/api/auth/logout-all', requireAuth, asyncHandler(async (req, res) => {
  await pool.query('UPDATE users SET auth_version=auth_version+1 WHERE id=$1', [req.user.sub]);
  res.clearCookie('taskflow_session', { ...cookieOptions, maxAge: undefined }).status(204).end();
}));

// Interface web servida pela mesma origem da API (cookies first-party, HttpOnly
// + verificação de Origin). Safari bloqueia cookies entre domínios diferentes.
const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  // Auditoria v4 (item 12/P4): CSP compatível com o app — scripts externos do
  // próprio domínio; estilos permitem atributos inline dos skeletons e o CSS
  // do Google Fonts; fontes do gstatic.
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
  next();
});
app.use(express.static(publicDir, {
  setHeaders(res, file) {
    if (/\.(html|js|css)$/.test(file)) res.setHeader('Cache-Control', 'max-age=0, must-revalidate');
  }
}));
app.use((req, res, next) => {
  if (req.method !== 'GET' || req.path.startsWith('/api/') || req.path === '/health') return next();
  res.status(404).sendFile(path.join(publicDir, '404.html'));
});

// Último middleware da cadeia: qualquer erro não tratado (ex.: banco fora do
// ar) recebe resposta 500 genérica em JSON, sem expor stack traces ou detalhas
// de conexão ao cliente. A causa é registrada no log do servidor.
app.use((err, _req, res, _next) => {
  console.error('unhandled route error:', err && err.message ? err.message : err);
  if (res.headersSent) return;
  res.status(500).json({ error: 'Erro interno. Tente novamente em instantes.' });
});

async function bootstrapDemoUsers() {
  if (process.env.BOOTSTRAP_ENABLED !== 'true') return;
  const entries = [
    { name: 'Administrador Demo', email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD, role: 'ADMIN' },
    { name: 'Usuário Demo', email: process.env.USER_EMAIL, password: process.env.USER_PASSWORD, role: 'USER' }
  ];
  for (const entry of entries) {
    if (!entry.email || !entry.password || entry.password.length < 12) throw new Error('Bootstrap credentials are missing or invalid');
    const existing = await pool.query('SELECT id FROM users WHERE lower(email)=lower($1)', [entry.email]);
    if (!existing.rowCount) {
      const hash = await bcrypt.hash(entry.password, 12);
      // Administradores do bootstrap nascem com senha temporária: o primeiro
      // acesso exige a troca antes de qualquer operação.
      await pool.query('INSERT INTO users (name,email,password_hash,role,active,must_change_password) VALUES ($1,$2,$3,$4,true,$5)', [entry.name, entry.email.toLowerCase(), hash, entry.role, entry.role === 'ADMIN']);
    }
  }
  console.log('TaskFlow bootstrap completed');
}

export default app;

// O servidor só sobe quando o arquivo é executado diretamente (node server.js,
// modo Render/local). Detecção pela comparação canônica entre import.meta.url e
// process.argv[1] via pathToFileURL (padrão do Node para "main module" em ESM,
// portável entre SOs). Quando o módulo é apenas importado, caso do handler
// serverless api/index.js na Vercel, nada escuta porta; o app só é exportado.
const isDirectRun = typeof process.argv[1] === 'string'
  && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  bootstrapDemoUsers()
    .then(() => app.listen(port, '0.0.0.0', () => console.log(`TaskFlow backend listening on ${port}`)))
    .catch(err => { console.error(err); process.exit(1); });
}

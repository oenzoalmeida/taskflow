// Verificação de e-mail no cadastro público: Postgres real descartável + provedor (Brevo) simulado.
// Sem rede, sem chave real. Migrations 001-003 aplicadas antes.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import pg from 'pg';
import bcrypt from 'bcryptjs';
import { homologEmailDecision } from './homolog-email.js';

const received = []; // { key, body }
const provider = await new Promise(resolve => {
  const s = http.createServer((req, res) => {
    let data = '';
    req.on('data', c => { data += c; });
    req.on('end', () => { received.push({ key: req.headers['api-key'], body: JSON.parse(data) }); res.statusCode = 201; res.end('{}'); });
  }).listen(0, '127.0.0.1', () => resolve(s));
});
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-secret';
process.env.DATABASE_SSL_MODE = process.env.DATABASE_SSL_MODE || 'disable';
process.env.FRONTEND_URL = 'https://app.exemplo.test';
process.env.RATE_LIMIT_MAX = '1000';
process.env.BREVO_API_KEY = 'chave-falsa-so-de-teste';
process.env.MAIL_FROM = 'remetente@verificado.example';
process.env.BREVO_API_URL = `http://127.0.0.1:${provider.address().port}/v3/smtp/email`;

const { default: app } = await import('./server.js');
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, ssl: false });
let server, base;
const emails = [];

test.before(async () => {
  server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => {
  server.close(); provider.close();
  await pool.query('DELETE FROM users WHERE email = ANY($1::text[])', [emails]);
  await pool.query("DELETE FROM auth_rate_limit WHERE key IN ('127.0.0.1','::1','::ffff:127.0.0.1','localhost')");
  await pool.end();
});

async function post(path, body) {
  const res = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  let json = null; try { json = await res.json(); } catch {}
  return { status: res.status, json, cookie: res.headers.get('set-cookie') };
}
const novoEmail = () => { const e = `verif-${randomUUID()}@example.com`; emails.push(e); return e; };
const PW = 'senha-super-longa-123';
const tokenDoEmail = (message = received.at(-1)) => {
  const m = message.body.textContent.match(/\?verificar=([A-Za-z0-9_-]{40,})/);
  assert.ok(m, 'o e-mail traz o link com o token');
  return m[1];
};

test('cadastro não cria sessão, envia link com origem da configuração e guarda só o hash', async () => {
  const email = novoEmail();
  const antes = received.length;
  const r = await post('/api/auth/register', { name: 'Pessoa Nova', email, password: PW });
  assert.equal(r.status, 202);
  assert.equal(r.cookie, null);
  assert.equal(received.length, antes + 1);
  assert.equal(received.at(-1).key, 'chave-falsa-so-de-teste');
  assert.equal(received.at(-1).body.to[0].email, email);
  assert.match(received.at(-1).body.textContent, /^[\s\S]*https:\/\/app\.exemplo\.test\/\?verificar=/m);
  const token = tokenDoEmail();
  const { rows } = await pool.query('SELECT count(*)::int n FROM email_verifications WHERE token_hash=$1', [token]);
  assert.equal(rows[0].n, 0, 'o token em claro não está no banco');
  const { rows: ttl } = await pool.query("SELECT round(extract(epoch FROM (expires_at-created_at))/3600)::int h FROM email_verifications ORDER BY id DESC LIMIT 1");
  assert.equal(ttl[0].h, 24, 'expira em 24 horas');
});

test('login só depois de confirmar; link de uso único; reuso falha', async () => {
  const email = novoEmail();
  await post('/api/auth/register', { name: 'Pessoa Dois', email, password: PW });
  const token = tokenDoEmail();
  assert.equal((await post('/api/auth/login', { email, password: 'senha-errada-qualquer-1' })).status, 401, 'senha errada não revela estado da conta');
  const bloqueado = await post('/api/auth/login', { email, password: PW });
  assert.equal(bloqueado.status, 403);
  assert.equal(bloqueado.json.code, 'EMAIL_NOT_VERIFIED');
  assert.equal(bloqueado.cookie, null);
  const ok = await post('/api/auth/verify-email', { token });
  assert.equal(ok.status, 200);
  assert.equal((await post('/api/auth/login', { email, password: PW })).status, 200);
  const reuso = await post('/api/auth/verify-email', { token });
  assert.equal(reuso.status, 400);
});

test('confirmação armazena e aceita um ID de usuário acima do limite de integer', async () => {
  const email = novoEmail();
  const userId = '2147483648';
  const hash = await bcrypt.hash(PW, 12);
  await pool.query(
    "INSERT INTO users (id,name,email,password_hash,role,active,email_verified) VALUES ($1,'Pessoa Bigint',$2,$3,'USER',true,false)",
    [userId, email, hash]
  );
  const before = received.length;
  assert.equal((await post('/api/auth/resend-verification', { email })).status, 202);
  assert.equal(received.length, before + 1);
  const { rows } = await pool.query(
    'SELECT user_id::text AS user_id, pg_typeof(user_id)::text AS user_id_type FROM email_verifications WHERE user_id=$1',
    [userId]
  );
  assert.deepEqual(rows, [{ user_id: userId, user_id_type: 'bigint' }]);
  assert.equal((await post('/api/auth/verify-email', { token: tokenDoEmail() })).status, 200);
  assert.equal((await post('/api/auth/login', { email, password: PW })).status, 200);
});

test('link expirado e link inventado são recusados', async () => {
  const email = novoEmail();
  await post('/api/auth/register', { name: 'Pessoa Tres', email, password: PW });
  const token = tokenDoEmail();
  await pool.query("UPDATE email_verifications SET created_at=now()-interval '25 hours', expires_at=now()-interval '1 hour' WHERE user_id=(SELECT id FROM users WHERE email=$1)", [email]);
  assert.equal((await post('/api/auth/verify-email', { token })).status, 400);
  assert.equal((await post('/api/auth/verify-email', { token: 'x'.repeat(43) })).status, 400);
  assert.equal((await post('/api/auth/login', { email, password: PW })).status, 403, 'segue sem confirmar');
});

test('e-mail já cadastrado recebe a mesma resposta (sem sessão) e um aviso, nunca um link', async () => {
  const email = novoEmail();
  await post('/api/auth/register', { name: 'Pessoa Quatro', email, password: PW });
  await post('/api/auth/verify-email', { token: tokenDoEmail() });
  const nova = await post('/api/auth/register', { name: 'Outra', email: novoEmail(), password: PW });
  const antes = received.length;
  const repetida = await post('/api/auth/register', { name: 'Outra', email: email.toUpperCase(), password: PW });
  assert.equal(repetida.status, nova.status);
  assert.deepEqual(repetida.json, nova.json);
  assert.equal(repetida.cookie, null);
  assert.equal(received.length, antes + 1);
  assert.doesNotMatch(received.at(-1).body.textContent, /verificar=/);
  // a senha da conta confirmada não foi trocada pelo cadastro repetido
  assert.equal((await post('/api/auth/login', { email, password: PW })).status, 200);
});

test('reenvio: neutro para e-mail desconhecido, invalida o link anterior e respeita o intervalo', async () => {
  const antes0 = received.length;
  const desconhecido = await post('/api/auth/resend-verification', { email: `nao-existe-${randomUUID()}@example.com` });
  assert.equal(desconhecido.status, 202);
  assert.equal(received.length, antes0, 'nada enviado para conta inexistente');
  const email = novoEmail();
  await post('/api/auth/register', { name: 'Pessoa Cinco', email, password: PW });
  const primeiro = tokenDoEmail();
  const n = received.length;
  assert.equal((await post('/api/auth/resend-verification', { email })).status, 202);
  assert.equal(received.length, n, 'dentro do intervalo de 60 s não reenvia');
  await pool.query("UPDATE email_verifications SET created_at=now()-interval '2 minutes' WHERE user_id=(SELECT id FROM users WHERE email=$1)", [email]);
  await post('/api/auth/resend-verification', { email });
  assert.equal(received.length, n + 1);
  const segundo = tokenDoEmail();
  assert.notEqual(primeiro, segundo);
  assert.equal((await post('/api/auth/verify-email', { token: primeiro })).status, 400, 'o link antigo morreu');
  assert.equal((await post('/api/auth/verify-email', { token: segundo })).status, 200);
});

test('quem cadastra por último ao mesmo e-mail não confirmado fica com a conta (terceiro não prende o endereço)', async () => {
  const email = novoEmail();
  await post('/api/auth/register', { name: 'Intruso', email, password: 'senha-do-intruso-123' });
  const tokenIntruso = tokenDoEmail();
  await post('/api/auth/register', { name: 'Dono Real', email, password: PW });
  assert.equal((await post('/api/auth/verify-email', { token: tokenIntruso })).status, 400);
  await post('/api/auth/verify-email', { token: tokenDoEmail() });
  assert.equal((await post('/api/auth/login', { email, password: 'senha-do-intruso-123' })).status, 401);
  assert.equal((await post('/api/auth/login', { email, password: PW })).status, 200);
});

test('conta legítima que já existia continua entrando (verificada por padrão)', async () => {
  const email = novoEmail();
  const hash = await bcrypt.hash(PW, 12);
  await pool.query("INSERT INTO users (name,email,password_hash,role,active) VALUES ('Antiga',$1,$2,'USER',true)", [email, hash]);
  const r = await post('/api/auth/login', { email, password: PW });
  assert.equal(r.status, 200);
});

test('cadastros simultâneos deixam um único link pendente para as credenciais salvas', async () => {
  const email = novoEmail();
  const before = received.length;
  const names = ['Cadastro Um', 'Cadastro Dois'];
  const passwords = [PW, 'outro-exemplo-de-senha-123'];
  const responses = await Promise.all(names.map((name, i) =>
    post('/api/auth/register', { name, email, password: passwords[i] })
  ));
  for (const response of responses) {
    assert.equal(response.status, 202);
    assert.equal(response.cookie, null);
    assert.deepEqual(response.json, responses[0].json);
  }
  const { rows } = await pool.query(
    `SELECT u.name, u.password_hash, ev.token_hash FROM users u JOIN email_verifications ev ON ev.user_id=u.id
     WHERE u.email=$1 AND NOT u.email_verified AND ev.used_at IS NULL`,
    [email]
  );
  assert.equal(rows.length, 1);
  const active = received.slice(before).find(message =>
    createHash('sha256').update(tokenDoEmail(message)).digest('hex') === rows[0].token_hash
  );
  assert.ok(active, 'o único link válido foi enviado');
  const selectedPassword = passwords[names.indexOf(rows[0].name)];
  assert.ok(await bcrypt.compare(selectedPassword, rows[0].password_hash));
  assert.equal((await post('/api/auth/verify-email', { token: tokenDoEmail(active) })).status, 200);
  assert.equal((await post('/api/auth/login', { email, password: selectedPassword })).status, 200);
});

test('reenvios simultâneos respeitam um único intervalo e deixam um único link válido', async () => {
  const email = novoEmail();
  await post('/api/auth/register', { name: 'Reenvio', email, password: PW });
  const before = received.length;
  await pool.query("UPDATE email_verifications SET created_at=now()-interval '2 minutes' WHERE user_id=(SELECT id FROM users WHERE email=$1)", [email]);
  const responses = await Promise.all(Array.from({ length: 4 }, () => post('/api/auth/resend-verification', { email })));
  for (const response of responses) {
    assert.equal(response.status, 202);
    assert.deepEqual(response.json, responses[0].json);
  }
  assert.equal(received.length, before + 1);
  const { rows } = await pool.query(
    'SELECT token_hash FROM email_verifications WHERE user_id=(SELECT id FROM users WHERE email=$1) AND used_at IS NULL', [email]
  );
  assert.deepEqual(rows, [{ token_hash: createHash('sha256').update(tokenDoEmail()).digest('hex') }]);
});

test('confirmações simultâneas do mesmo link ativam a conta uma vez', async () => {
  const email = novoEmail();
  await post('/api/auth/register', { name: 'Confirmação', email, password: PW });
  const token = tokenDoEmail();
  const responses = await Promise.all(Array.from({ length: 3 }, () => post('/api/auth/verify-email', { token })));
  assert.deepEqual(responses.map(response => response.status).sort(), [200, 400, 400]);
  const { rows } = await pool.query('SELECT email_verified FROM users WHERE email=$1', [email]);
  assert.deepEqual(rows, [{ email_verified: true }]);
});

test('confirmação e atualização do cadastro em paralelo mantêm a senha vinculada ao link aceito', async () => {
  const email = novoEmail();
  await post('/api/auth/register', { name: 'Versão Inicial', email, password: PW });
  const token = tokenDoEmail();
  const before = received.length;
  const updatedPassword = 'novo-exemplo-de-senha-123';
  const [confirmation, update] = await Promise.all([
    post('/api/auth/verify-email', { token }),
    post('/api/auth/register', { name: 'Versão Atualizada', email, password: updatedPassword })
  ]);
  assert.equal(update.status, 202);
  assert.equal(update.cookie, null);
  assert.equal(received.length, before + 1);
  if (confirmation.status === 200) {
    assert.equal((await post('/api/auth/login', { email, password: PW })).status, 200);
    assert.doesNotMatch(received.at(-1).body.textContent, /verificar=/);
  } else {
    assert.equal(confirmation.status, 400);
    assert.equal((await post('/api/auth/verify-email', { token: tokenDoEmail() })).status, 200);
    assert.equal((await post('/api/auth/login', { email, password: updatedPassword })).status, 200);
  }
});

function changePreviewEnv(next) {
  const saved = Object.fromEntries(Object.keys(next).map(key => [key, process.env[key]]));
  Object.assign(process.env, next);
  return () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
}

test('Preview isolado bloqueia cadastro e reenvio se configuração estiver incompleta', async () => {
  const email = novoEmail();
  const previous = received.length;
  const changes = { VERCEL_ENV: 'preview', HOMOLOG_EMAIL_RECIPIENT: email, REGISTRATION_PAUSED: 'true', BREVO_API_KEY: '' };
  const restore = changePreviewEnv(changes);
  try {
    const register = await post('/api/auth/register', { name: 'Homologação', email, password: PW });
    assert.equal(register.status, 503);
    assert.equal(register.cookie, null);
    assert.equal((await post('/api/auth/resend-verification', { email })).status, 503);
    const { rows } = await pool.query('SELECT id FROM users WHERE email=$1', [email]);
    assert.equal(rows.length, 0);
    assert.equal(received.length, previous);
  } finally {
    restore();
  }
});

test('Preview isolado usa só a caixa autorizada e mantém login dependente de confirmação', async t => {
  const allowed = novoEmail();
  const disallowed = novoEmail();
  const origin = 'https://nexoplan-homolog-teste.vercel.app';
  const officialEndpoint = 'https://api.brevo.com/v3/smtp/email';
  const nativeFetch = globalThis.fetch;
  const fakeProvider = process.env.BREVO_API_URL;
  t.mock.method(globalThis, 'fetch', (url, options) => nativeFetch(url === officialEndpoint ? fakeProvider : url, options));
  const restore = changePreviewEnv({
    VERCEL_ENV: 'preview',
    VERCEL_URL: 'nexoplan-homolog-teste.vercel.app',
    HOMOLOG_EMAIL_MODE: 'true',
    HOMOLOG_EMAIL_RECIPIENT: allowed.toUpperCase(),
    REGISTRATION_PAUSED: 'false',
    PUBLIC_APP_URL: origin,
    FRONTEND_URL: origin,
    BREVO_API_URL: officialEndpoint
  });
  try {
    const before = received.length;
    const blocked = await post('/api/auth/register', { name: 'Outra caixa', email: disallowed, password: PW });
    assert.equal(blocked.status, 202);
    assert.equal(blocked.cookie, null);
    assert.equal((await post('/api/auth/resend-verification', { email: disallowed })).status, 202);
    const { rows } = await pool.query('SELECT id FROM users WHERE email=$1', [disallowed]);
    assert.equal(rows.length, 0);
    assert.equal(received.length, before);
    const accepted = await post('/api/auth/register', { name: 'Caixa de teste', email: allowed, password: PW });
    assert.equal(accepted.status, 202);
    assert.deepEqual(accepted.json, blocked.json);
    assert.equal(accepted.cookie, null);
    assert.equal(received.length, before + 1);
    assert.deepEqual(received.at(-1).body.to, [{ email: allowed }]);
    assert.ok(received.at(-1).body.textContent.includes(origin + '/?verificar='));
    assert.equal((await post('/api/auth/login', { email: allowed, password: PW })).status, 403);
    const token = tokenDoEmail();
    assert.equal((await post('/api/auth/verify-email', { token })).status, 200);
    assert.equal((await post('/api/auth/login', { email: allowed, password: PW })).status, 200);
    assert.equal((await post('/api/auth/verify-email', { token })).status, 400);
  } finally {
    restore();
  }
});

test('guard preserves other environments and enforces protected Preview parameters', () => {
  const env = {
    VERCEL_ENV: 'preview', VERCEL_URL: 'preview-test.vercel.app',
    PUBLIC_APP_URL: 'https://preview-test.vercel.app', FRONTEND_URL: 'https://preview-test.vercel.app/',
    HOMOLOG_EMAIL_MODE: 'true', HOMOLOG_EMAIL_RECIPIENT: 'allowed@example.test',
    REGISTRATION_PAUSED: 'false', BREVO_API_KEY: 'test-key', MAIL_FROM: 'from@example.test'
  };
  assert.equal(homologEmailDecision('anything', {}), 'allow');
  assert.equal(homologEmailDecision('anything', { VERCEL_ENV: 'preview' }), 'allow');
  assert.equal(homologEmailDecision('anything', { ...env, VERCEL_ENV: 'production' }), 'allow');
  assert.equal(homologEmailDecision(' ALLOWED@example.test ', env), 'allow');
  assert.equal(homologEmailDecision('other@example.test', env), 'ignore');
  for (const missing of ['HOMOLOG_EMAIL_MODE', 'HOMOLOG_EMAIL_RECIPIENT', 'REGISTRATION_PAUSED', 'BREVO_API_KEY', 'MAIL_FROM', 'PUBLIC_APP_URL', 'FRONTEND_URL']) {
    assert.equal(homologEmailDecision('allowed@example.test', { ...env, [missing]: '' }), 'paused', missing);
  }
  for (const invalid of [
    { HOMOLOG_EMAIL_RECIPIENT: 'allowed@example.test,other@example.test' },
    { PUBLIC_APP_URL: 'https://other-site.vercel.app' },
    { PUBLIC_APP_URL: 'https://preview-test.vercel.app/subpath' },
    { FRONTEND_URL: 'https://other-site.vercel.app' },
    { BREVO_API_URL: 'https://other-api.example.test' }
  ]) assert.equal(homologEmailDecision('allowed@example.test', { ...env, ...invalid }), 'paused');
});

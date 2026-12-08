// Verificação de e-mail no cadastro público: Postgres real descartável + provedor (Brevo) simulado.
// Sem rede, sem chave real. Migrations 001-003 aplicadas antes.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import bcrypt from 'bcryptjs';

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
const tokenDoUltimoEmail = () => {
  const m = received.at(-1).body.textContent.match(/\?verificar=([A-Za-z0-9_-]{40,})/);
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
  const token = tokenDoUltimoEmail();
  const { rows } = await pool.query('SELECT count(*)::int n FROM email_verifications WHERE token_hash=$1', [token]);
  assert.equal(rows[0].n, 0, 'o token em claro não está no banco');
  const { rows: ttl } = await pool.query("SELECT round(extract(epoch FROM (expires_at-created_at))/3600)::int h FROM email_verifications ORDER BY id DESC LIMIT 1");
  assert.equal(ttl[0].h, 24, 'expira em 24 horas');
});

test('login só depois de confirmar; link de uso único; reuso falha', async () => {
  const email = novoEmail();
  await post('/api/auth/register', { name: 'Pessoa Dois', email, password: PW });
  const token = tokenDoUltimoEmail();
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

test('link expirado e link inventado são recusados', async () => {
  const email = novoEmail();
  await post('/api/auth/register', { name: 'Pessoa Tres', email, password: PW });
  const token = tokenDoUltimoEmail();
  await pool.query("UPDATE email_verifications SET created_at=now()-interval '25 hours', expires_at=now()-interval '1 hour' WHERE user_id=(SELECT id FROM users WHERE email=$1)", [email]);
  assert.equal((await post('/api/auth/verify-email', { token })).status, 400);
  assert.equal((await post('/api/auth/verify-email', { token: 'x'.repeat(43) })).status, 400);
  assert.equal((await post('/api/auth/login', { email, password: PW })).status, 403, 'segue sem confirmar');
});

test('e-mail já cadastrado recebe a mesma resposta (sem sessão) e um aviso, nunca um link', async () => {
  const email = novoEmail();
  await post('/api/auth/register', { name: 'Pessoa Quatro', email, password: PW });
  await post('/api/auth/verify-email', { token: tokenDoUltimoEmail() });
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
  const primeiro = tokenDoUltimoEmail();
  const n = received.length;
  assert.equal((await post('/api/auth/resend-verification', { email })).status, 202);
  assert.equal(received.length, n, 'dentro do intervalo de 60 s não reenvia');
  await pool.query("UPDATE email_verifications SET created_at=now()-interval '2 minutes' WHERE user_id=(SELECT id FROM users WHERE email=$1)", [email]);
  await post('/api/auth/resend-verification', { email });
  assert.equal(received.length, n + 1);
  const segundo = tokenDoUltimoEmail();
  assert.notEqual(primeiro, segundo);
  assert.equal((await post('/api/auth/verify-email', { token: primeiro })).status, 400, 'o link antigo morreu');
  assert.equal((await post('/api/auth/verify-email', { token: segundo })).status, 200);
});

test('quem cadastra por último ao mesmo e-mail não confirmado fica com a conta (terceiro não prende o endereço)', async () => {
  const email = novoEmail();
  await post('/api/auth/register', { name: 'Intruso', email, password: 'senha-do-intruso-123' });
  const tokenIntruso = tokenDoUltimoEmail();
  await post('/api/auth/register', { name: 'Dono Real', email, password: PW });
  assert.equal((await post('/api/auth/verify-email', { token: tokenIntruso })).status, 400);
  await post('/api/auth/verify-email', { token: tokenDoUltimoEmail() });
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

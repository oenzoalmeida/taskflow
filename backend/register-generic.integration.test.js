// Cadastro público não pode revelar se um e-mail já existe (as contas oficiais
// de homologação não podem ser sondadas). Roda contra o Postgres de teste.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const { default: app } = await import('./server.js');
const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
const BASE = `http://127.0.0.1:${server.address().port}`;
test.after(() => new Promise(resolve => server.close(resolve)));

async function register(email) {
  const res = await fetch(BASE + '/api/auth/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Teste Generico', email, password: 'senha-super-longa-123' })
  });
  let json = null; try { json = await res.json(); } catch {}
  return { status: res.status, json, setCookie: res.headers.get('set-cookie') };
}

test('e-mail repetido recebe resposta genérica, sem sessão e sem citar o e-mail', async () => {
  const email = `generico-${randomUUID()}@example.com`;
  const first = await register(email);
  assert.equal(first.status, 201);
  const second = await register(email.toUpperCase());
  assert.equal(second.status, 400);
  assert.equal(second.setCookie, null);
  assert.doesNotMatch(JSON.stringify(second.json), /cadastrad|existe|already|e-mail/i);
  assert.equal(second.json.error, 'Não foi possível criar a conta com esses dados.');
});

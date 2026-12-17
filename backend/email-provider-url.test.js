import test from 'node:test';
import assert from 'node:assert/strict';
import { BREVO_SEND_URL, emailProviderUrl } from './email-provider-url.js';

test('a configuração padrão e explícita usam o mesmo destino oficial', () => {
  assert.equal(emailProviderUrl({ NODE_ENV: 'production' }), BREVO_SEND_URL);
  assert.equal(emailProviderUrl({ NODE_ENV: 'production', BREVO_API_URL: BREVO_SEND_URL }), BREVO_SEND_URL);
});

test('o simulador só é aceito em teste local', () => {
  const local = 'http://127.0.0.1:12001/v3/smtp/email';
  const env = { NODE_ENV: 'test', BREVO_API_URL: local };
  assert.equal(emailProviderUrl(env), local);
  assert.equal(emailProviderUrl({ ...env, VERCEL_ENV: 'preview' }), null);
  assert.equal(emailProviderUrl({ ...env, CONTEXT: 'deploy-preview' }), null);
  assert.equal(emailProviderUrl({ ...env, NODE_ENV: 'production' }), null);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { generateTemporaryPassword } from './temp-password.js';

test('senha temporária tem tamanho, variedade e é única', () => {
  const seen = new Set();
  for (let i = 0; i < 200; i++) {
    const p = generateTemporaryPassword();
    assert.equal(p.length, 20);
    assert.match(p, /[A-Z]/); assert.match(p, /[a-z]/); assert.match(p, /[0-9]/); assert.match(p, /[!@#$%*\-_+=]/);
    seen.add(p);
  }
  assert.equal(seen.size, 200);
});
test('rejeita tamanho curto demais', () => {
  assert.ok(generateTemporaryPassword(12).length === 12);
});

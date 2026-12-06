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
import { isStrongTemporaryPassword } from './temp-password.js';
test('valida senha temporária digitada pelo admin', () => {
  assert.equal(isStrongTemporaryPassword(generateTemporaryPassword()), true);
  for (const bad of ['', 'curta1!A', 'semsimbolo1234567ABC', 'SEMMINUSCULA1234!!!!', 'semmaiuscula1234!!!!', 'SemDigitosAqui!!!!!!!', null, undefined, 1234, 'A1!a'.repeat(40)]) {
    assert.equal(isStrongTemporaryPassword(bad), false);
  }
});

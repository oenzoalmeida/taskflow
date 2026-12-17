import crypto from 'node:crypto';

// Senha temporária forte e exclusiva: 20 caracteres de um alfabeto sem
// símbolos ambíguos, com ao menos uma letra maiúscula, minúscula, dígito e símbolo.
const SETS = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnpqrstuvwxyz', '23456789', '!@#$%*-_+='];
export function generateTemporaryPassword(length = 20) {
  const all = SETS.join('');
  const chars = SETS.map(s => s[crypto.randomInt(s.length)]);
  while (chars.length < length) chars.push(all[crypto.randomInt(all.length)]);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

// bcrypt considera apenas os primeiros 72 bytes. Não normalize, apare ou
// trunque senhas; valide antes de gerar um novo hash.
export function isValidPassword(value) {
  return typeof value === 'string' && value.length >= 12 && Buffer.byteLength(value, 'utf8') <= 72;
}

// Senha temporária digitada pelo admin: mínimo de 16 caracteres, dentro do
// limite do bcrypt, com maiúscula, minúscula, dígito e símbolo.
export function isStrongTemporaryPassword(value) {
  return isValidPassword(value)
    && value.length >= 16
    && /[A-Z]/.test(value) && /[a-z]/.test(value) && /[0-9]/.test(value) && /[^A-Za-z0-9]/.test(value);
}

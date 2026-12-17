const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

const source = readFileSync(join(__dirname, '../backend/public/script.js'), 'utf8');

function loadConfirmation() {
  const nodes = new Map();
  const requests = [];
  const replacements = [];
  function element(id) {
    if (!nodes.has(id)) {
      const classes = new Set(['hidden']);
      nodes.set(id, {
        classList: { add: (name) => classes.add(name), remove: (name) => classes.delete(name), contains: (name) => classes.has(name), toggle: (name, state) => state ? classes.add(name) : classes.delete(name) },
        addEventListener(type, fn) { this[type] = fn; },
        querySelector: () => ({}),
        closest: () => null,
        reset() { this.wasReset = true; },
        focus() { this.focused = true; },
      });
    }
    return nodes.get(id);
  }
  runInNewContext(source, {
    document: { getElementById: element, querySelectorAll: () => [], addEventListener() {} },
    location: { search: '?verificar=token-de-teste', pathname: '/' },
    history: { replaceState: (_state, _title, path) => replacements.push(path) },
    URLSearchParams,
    fetch: async (url, options) => {
      requests.push([url, options.method, options.body]);
      return { ok: true, json: async () => ({ message: 'E-mail confirmado.' }) };
    },
  });
  return { element, requests, replacements };
}

test('carregar o link com JavaScript oculta o token e não envia nenhum pedido', async () => {
  const { element, requests, replacements } = loadConfirmation();
  await new Promise(setImmediate);
  assert.deepEqual(replacements, ['/']);
  assert.deepEqual(requests, []);
  assert.equal(element('emailConfirmView').classList.contains('hidden'), false);
  assert.equal(element('emailConfirmPassword').focused, true);
});

test('confirmação com a senha escolhida é enviada uma vez e volta ao login', async () => {
  const { element, requests } = loadConfirmation();
  const form = element('emailConfirmForm');
  const event = { preventDefault() {} };
  element('emailConfirmPassword').value = 'senha-final-exemplo';
  element('emailConfirmPasswordAgain').value = 'outra-senha-exemplo';
  await form.submit(event);
  assert.deepEqual(requests, []);
  assert.equal(element('emailConfirmMessage').textContent, 'As senhas não conferem.');
  element('emailConfirmPasswordAgain').value = 'senha-final-exemplo';
  await Promise.all([form.submit(event), form.submit(event)]);
  assert.deepEqual(requests, [['/api/auth/verify-email', 'POST', '{"token":"token-de-teste","password":"senha-final-exemplo"}']]);
  assert.equal(form.wasReset, true);
  assert.equal(element('emailConfirmView').classList.contains('hidden'), true);
  assert.equal(element('authMessage').textContent, 'E-mail confirmado.');
  assert.equal(element('emailInput').focused, true);
});

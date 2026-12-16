const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const root = join(__dirname, '..');
const html = (path) => readFileSync(join(root, path), 'utf8');

test('NexoPlan aparece no título, no login, no painel e nos metadados', () => {
  const s = html('backend/public/index.html');
  assert.match(s, /<title>NexoPlan \| Gerenciador de Tarefas<\/title>/);
  assert.match(s, />NEXOPLAN<\/span>/);
  assert.match(s, /<h1>NexoPlan<\/h1>/);
  assert.match(s, /property="og:site_name" content="NexoPlan"/);
  assert.match(s, /https:\/\/taskflow-backend-rosy\.vercel\.app\/og-image\.png\?v=nexoplan/);
});
test('Marca nova nas páginas auxiliares, sem alterar domínio, sessão ou API', () => {
  for (const route of ['404.html', 'privacidade.html', 'termos.html']) {
    const s = html('backend/public/' + route);
    assert.match(s, /NexoPlan/);
    assert.doesNotMatch(s, /TaskFlow|TASKFLOW/);
  }
  const redirect = html('redirect/index.html');
  assert.match(redirect, /NexoPlan/);
  assert.match(redirect, /https:\/\/taskflow-backend-rosy\.vercel\.app\//);
  assert.match(html('backend/public/privacidade.html'), /<code>taskflow_session<\/code>/);
  assert.match(html('backend/public/script.js'), /^const API = '';/m);
});

// Proteções do ensaio com Brevo. Não mudam produção, ambiente local nem
// Previews comuns que não têm a configuração de homologação.
const MODE_KEYS = ['HOMOLOG_EMAIL_MODE', 'HOMOLOG_EMAIL_RECIPIENT', 'REGISTRATION_PAUSED'];
const BREVO_SEND_URL = 'https://api.brevo.com/v3/smtp/email';
const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;
const VERCEL_HOST = /^[a-z0-9-]+\.vercel\.app$/;

function validPreviewOrigin(env) {
  const origins = [env.VERCEL_URL, env.VERCEL_BRANCH_URL]
    .filter(host => VERCEL_HOST.test(host || ''))
    .map(host => 'https://' + host);
  const app = (env.PUBLIC_APP_URL || '').trim().replace(/\/$/, '');
  const frontend = (env.FRONTEND_URL || '').trim().replace(/\/$/, '');
  return origins.includes(app) && app === frontend;
}

export function homologEmailDecision(rawEmail, env = process.env) {
  if (env.VERCEL_ENV !== 'preview' || !MODE_KEYS.some(key => Object.hasOwn(env, key))) return 'allow';
  const recipient = (env.HOMOLOG_EMAIL_RECIPIENT || '').trim().toLowerCase();
  const provider = env.BREVO_API_URL || BREVO_SEND_URL;
  if (
    env.HOMOLOG_EMAIL_MODE !== 'true' ||
    env.REGISTRATION_PAUSED !== 'false' ||
    !EMAIL.test(recipient) ||
    !(env.BREVO_API_KEY || '').trim() ||
    !(env.MAIL_FROM || '').trim() ||
    provider !== BREVO_SEND_URL ||
    !validPreviewOrigin(env)
  ) return 'paused';
  return typeof rawEmail === 'string' && rawEmail.trim().toLowerCase() === recipient ? 'allow' : 'ignore';
}

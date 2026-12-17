export const BREVO_SEND_URL = 'https://api.brevo.com/v3/smtp/email';

// A custom URL is only a transport for the local provider simulation. It
// must never receive a key from a hosted environment.
export function emailProviderUrl(env = process.env) {
  const override = env.BREVO_API_URL;
  if (!override || override === BREVO_SEND_URL) return BREVO_SEND_URL;
  if (env.NODE_ENV !== 'test' || env.VERCEL_ENV || env.VERCEL || env.NETLIFY || env.CONTEXT) return null;
  try {
    const url = new URL(override);
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' ||
        !url.port || url.pathname !== '/v3/smtp/email' ||
        url.search || url.hash || url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

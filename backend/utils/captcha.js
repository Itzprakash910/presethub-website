'use strict';
/**
 * Cloudflare Turnstile CAPTCHA for public forms (signup, password reset).
 * Local development may run without it; production must have both keys configured.
 */
const configured = () => Boolean(process.env.TURNSTILE_SITE_KEY && process.env.TURNSTILE_SECRET_KEY);
const enabled = () => configured() || process.env.NODE_ENV === 'production';
const siteKey = () => (configured() ? process.env.TURNSTILE_SITE_KEY : '');

async function verify(token, ip) {
  const body = new URLSearchParams({ secret: process.env.TURNSTILE_SECRET_KEY, response: String(token || '').slice(0, 2048) });
  if (ip) body.set('remoteip', String(ip));
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body, signal: AbortSignal.timeout(8000) });
  const data = await res.json().catch(() => ({}));
  return data && data.success === true;
}

async function requireCaptcha(req, res, next) {
  if (!configured()) {
    if (process.env.NODE_ENV !== 'production') return next();
    return res.status(503).json({ code: 'CAPTCHA_UNAVAILABLE', error: 'The human check is temporarily unavailable. Please try again in a minute.' });
  }
  const token = typeof req.body?.captchaToken === 'string' ? req.body.captchaToken : '';
  if (!token) return res.status(400).json({ code: 'CAPTCHA_REQUIRED', error: 'Please complete the “I am human” check and try again.' });
  try {
    if (await verify(token, req.ip)) return next();
    return res.status(400).json({ code: 'CAPTCHA_FAILED', error: 'The human check failed. Please try again.' });
  } catch (_) {
    return res.status(503).json({ code: 'CAPTCHA_UNAVAILABLE', error: 'The human check is temporarily unavailable. Please try again in a minute.' });
  }
}

module.exports = { enabled, siteKey, requireCaptcha, verify };

'use strict';
/**
 * Super-admin site controls: maintenance (read-only) mode, IP block list and an environment health checklist.
 * State is kept in MongoDB and cached in memory (refreshed every 30 s and right after an admin change).
 * The environment checklist reports only SET / NOT SET - it never returns a value.
 */
const net = require('net');
const state = { maintenance: { on: false, message: '' }, blocked: new Set(), loaded: false };

async function refresh() {
  try {
    const { SiteSetting, BlockedIp } = require('../models');
    const m = await SiteSetting.findOne({ key: 'maintenance' }).lean();
    state.maintenance = m && m.value ? { on: !!m.value.on, message: String(m.value.message || '').slice(0, 300) } : { on: false, message: '' };
    const now = new Date();
    const rows = await BlockedIp.find({ $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }] }).select('ip').limit(5000).lean();
    state.blocked = new Set(rows.map(r => r.ip));
    state.loaded = true;
  } catch (_) { /* keep the last known state */ }
}
const allowlist = () => String(process.env.ADMIN_IP_ALLOWLIST || '').split(',').map(s => s.trim()).filter(Boolean);
const clean = ip => String(ip || '').replace(/^::ffff:/, '');
const validIp = ip => net.isIP(clean(ip)) !== 0;

// Early guard: blocked visitors get a bare 403. IPs on ADMIN_IP_ALLOWLIST and IP_BLOCK=off are never blocked (no self lock-out).
function blockedIpGuard(req, res, next) {
  if (!state.blocked.size || String(process.env.IP_BLOCK || 'on').toLowerCase() === 'off') return next();
  const ip = clean(req.ip);
  if (state.blocked.has(ip) && !allowlist().includes(ip)) return res.status(403).type('text/plain').send('Access denied');
  next();
}

// Read-only mode: browsing works, but changes (POST/PUT/PATCH/DELETE) are refused except login, payment webhooks and the admin panel.
const SAFE_WRITES = [/^\/api\/admin(\/|$)/, /^\/api\/auth\/(login|login\/verify|logout|otp\/resend|refresh-token)$/, /^\/api\/payments\/[^/]+\/(?:webhook|payout-webhook)$/, /^\/api\/csp-report$/];
function maintenanceGuard(req, res, next) {
  if (!state.maintenance.on || !req.path.startsWith('/api/')) return next();
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (SAFE_WRITES.some(re => re.test(req.path))) return next();
  res.status(503).set('Retry-After', '600').json({ error: state.maintenance.message || 'PresetHub is under maintenance. Please try again soon.', maintenance: true });
}

// Environment checklist (names + why). level: required | recommended | optional
const ENV_CHECKS = [
  ['MONGODB_URI', 'Database', 'required', 'Where all data lives'],
  ['JWT_SECRET', 'Security', 'required', 'Signs login sessions (48+ random bytes)'],
  ['PAYOUT_ENC_KEY', 'Security', 'required', 'Encrypts bank details, 2FA secrets and backups'],
  ['ADMIN_EMAIL', 'Admin', 'required', 'Your real admin e-mail'],
  ['ADMIN_REQUIRE_2FA', 'Admin', 'recommended', 'Admins must use an authenticator app'],
  ['ADMIN_ALERT_EMAIL', 'Alerts', 'recommended', 'Gmail that receives security alerts'],
  ['GMAIL_USER', 'E-mail', 'recommended', 'Sends login codes, reset links, alerts'],
  ['GMAIL_APP_PASSWORD', 'E-mail', 'recommended', 'Google App password for that Gmail'],
  ['BOT_TOKEN', 'Telegram', 'recommended', 'Telegram bot + alert messages'],
  ['ADMIN_CHAT_ID', 'Telegram', 'recommended', 'Chat that receives alerts'],
  ['RAZORPAY_KEY_ID', 'Payments', 'recommended', 'Razorpay API key id (rzp_test_... or rzp_live_...)'],
  ['RAZORPAY_KEY_SECRET', 'Payments', 'recommended', 'Razorpay API secret'],
  ['RAZORPAY_WEBHOOK_SECRET', 'Payments', 'recommended', 'Razorpay webhook secret'],
  ['RAZORPAYX_KEY_ID', 'Payouts', 'optional', 'RazorpayX payouts API key ID; enables automatic creator withdrawals'],
  ['RAZORPAYX_KEY_SECRET', 'Payouts', 'optional', 'RazorpayX payouts API secret'],
  ['RAZORPAYX_ACCOUNT_NUMBER', 'Payouts', 'optional', 'RazorpayX account number for creator transfers'],
  ['RAZORPAYX_WEBHOOK_SECRET', 'Payouts', 'optional', 'Signs RazorpayX payout status webhooks'],
  ['LEGAL_ENTITY_NAME', 'Legal', 'recommended', 'Shown on Privacy / Refund pages'],
  ['LEGAL_ADDRESS', 'Legal', 'recommended', 'Business address for legal pages'],
  ['GRIEVANCE_OFFICER_NAME', 'Legal', 'recommended', 'Required for Indian e-commerce rules'],
  ['ADMIN_PATH', 'Admin', 'optional', 'Secret admin URL instead of /admin'],
  ['ADMIN_IP_ALLOWLIST', 'Admin', 'optional', 'Only these IPs may use the admin API'],
  ['TURNSTILE_SITE_KEY', 'Security', 'required', 'Public CAPTCHA site key'],
  ['TURNSTILE_SECRET_KEY', 'Security', 'required', 'CAPTCHA on signup and reset'],
  ['VAPID_PRIVATE_KEY', 'Push', 'optional', 'Browser push notifications'],
  ['GSC_VERIFICATION_TOKEN', 'SEO', 'optional', 'Google Search Console']
];
function envReport() {
  const placeholder = v => /example\.(com|org|net)|^your-|aapka|PASTE_|xxxxx/i.test(v);
  const items = ENV_CHECKS.map(([name, group, level, why]) => {
    const v = String(process.env[name] || '').trim();
    let status = v ? 'set' : 'missing';
    if (v && placeholder(v)) status = 'placeholder';
    if (name === 'JWT_SECRET' && v && v.length < 64) status = 'weak';
    if (name === 'PAYOUT_ENC_KEY' && v && !/^[0-9a-f]{64}$/i.test(v)) status = 'weak';
    if (name === 'ADMIN_REQUIRE_2FA') status = v.toLowerCase() === 'on' ? 'set' : 'missing';
    return { name, group, level, why, status };
  });
  return { items, summary: { required_ok: items.filter(i => i.level === 'required').every(i => i.status === 'set'), problems: items.filter(i => (i.level !== 'optional') && i.status !== 'set').length } };
}
module.exports = { state, refresh, blockedIpGuard, maintenanceGuard, validIp, clean, envReport, ENV_CHECKS, SAFE_WRITES };

'use strict';
// Admin two-step verification gate, mounted on every admin route (routes/admin.js).
// With ADMIN_REQUIRE_2FA=on, BOTH of these must be true:
//   1. the admin account has an authenticator app turned on, and
//   2. the current session passed that authenticator code at sign-in (token claim mfa: true).
// Check 2 stops a session from skipping TOTP. A Telegram bot token never carries the claim,
// so the bot cannot use the admin API while the requirement is on.
const { User } = require('../models');

module.exports = async function requireAdminMfa(req, res, next) {
  if (String(process.env.ADMIN_REQUIRE_2FA || '').toLowerCase() !== 'on') return next();
  try {
    const u = await User.findById(req.user.id).select('mfaEnabled').lean();
    if (!u || !u.mfaEnabled) {
      try { require('../utils/alerts').securityAlert(req, 'Admin API blocked: this admin has no two-step verification', { email: req.user.email }, 'warning', 6 * 60 * 60 * 1000); } catch (_) {}
      return res.status(403).json({ error: 'Turn on two-step verification (authenticator app) before using the admin panel.', code: 'ADMIN_2FA_REQUIRED' });
    }
    if (req.user.mfa !== true) {
      return res.status(403).json({ error: 'Sign out and sign in again with your authenticator code to use the admin panel.', code: 'ADMIN_2FA_SESSION' });
    }
    return next();
  } catch (err) {
    return next(err);
  }
};

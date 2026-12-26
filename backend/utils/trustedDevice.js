'use strict';
/**
 * "Remember this device": after a correct e-mail code, the browser gets a random token (cookie ph_device, TRUSTED_DEVICE_DAYS days).
 * Only its SHA-256 hash is stored on the user (max 10 devices). The next login on that device with the correct password
 * skips the e-mail code, which saves mail quota. The password is always checked. Admin two-step codes are never skipped.
 * Admins trust a device only when ADMIN_TRUST_DEVICE=on. A password change or reset clears every trusted device.
 */
const crypto = require('crypto');
const { User } = require('../models');

const COOKIE = 'ph_device';
const DAYS = Math.max(1, Math.min(90, Number(process.env.TRUSTED_DEVICE_DAYS || 30)));
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_DEVICES = 10;
const hash = t => crypto.createHash('sha256').update(String(t)).digest('hex');
const cookieOptions = () => ({ httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', maxAge: DAYS * DAY_MS, path: '/' });

function canTrust(user) {
  if (!user) return false;
  if (user.role === 'admin') return process.env.ADMIN_TRUST_DEVICE === 'on';
  return true;
}

// True only if this browser's token matches an unexpired device stored on this user.
async function isTrusted(user, req) {
  const raw = req.cookies && req.cookies[COOKIE];
  if (!/^[a-f0-9]{64}$/.test(String(raw || '')) || !canTrust(user)) return false;
  const now = new Date();
  const r = await User.updateOne(
    { _id: user._id, 'trustedDevices.hash': hash(raw), 'trustedDevices.expiresAt': { $gt: now } },
    { $set: { 'trustedDevices.$.lastUsedAt': now } }
  );
  return (r.matchedCount ?? r.n) === 1;
}

// Called after a correct e-mail code (login or signup). Sets the cookie and stores the hash.
async function remember(user, res) {
  if (!canTrust(user)) return false;
  const now = new Date();
  const raw = crypto.randomBytes(32).toString('hex');
  await User.updateOne({ _id: user._id }, { $pull: { trustedDevices: { expiresAt: { $lt: now } } } });
  await User.updateOne({ _id: user._id }, {
    $push: { trustedDevices: { $each: [{ hash: hash(raw), createdAt: now, expiresAt: new Date(now.getTime() + DAYS * DAY_MS), lastUsedAt: now }], $slice: -MAX_DEVICES } }
  });
  res.cookie(COOKIE, raw, cookieOptions());
  return true;
}

// Password changed or reset: every device has to pass an e-mail code again.
async function forgetAll(userId) {
  await User.updateOne({ _id: userId }, { $set: { trustedDevices: [] } });
}

module.exports = { COOKIE, DAYS, canTrust, isTrusted, remember, forgetAll };

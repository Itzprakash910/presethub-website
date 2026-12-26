'use strict';
/**
 * E-mail one-time codes for signup, login, and password recovery.
 *  - 6 characters (letters + digits, no look-alikes such as 0/O or 1/I) from crypto.randomInt; valid 10 minutes; single use.
 *  - Only HMAC-SHA256(JWT_SECRET, purpose|email|code) is stored, never the code itself.
 *  - At most 5 wrong guesses per code (counted atomically), 60 s between sends, 5 sends per hour per address.
 *  - EMAIL_OTP=on keeps OTP mandatory even if mail configuration is broken (issuance then fails closed); off disables it.
 */
const crypto = require('crypto');
const { OtpChallenge } = require('../models');
const { canSendMail, sendUserMail } = require('./mailer');
const emailTemplates = require('./emailTemplates');

const TTL_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const RESEND_COOLDOWN_MS = 60 * 1000;
const MAX_SENDS_PER_HOUR = 5;

const enabled = () => {
  const setting = String(process.env.EMAIL_OTP || '').toLowerCase();
  return setting === 'on' || (setting !== 'off' && canSendMail());
};
const esc = s => String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = e => String(e || '').toLowerCase().trim();
const hashCode = (email, purpose, code) =>
  crypto.createHmac('sha256', String(process.env.JWT_SECRET || '')).update(`${purpose}|${norm(email)}|${String(code).trim().toUpperCase()}`).digest('hex');
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // 31 symbols, no 0 O 1 I L
const CODE_RE = /^[A-Z2-9]{6}$/;
const cleanCode = c => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const newCode = () => Array.from({ length: 6 }, () => CODE_CHARS[crypto.randomInt(0, CODE_CHARS.length)]).join('');


// Daily budget for code e-mails (OTP_DAILY_LIMIT). A flood of sign-ups or resets cannot use up the mail quota.
const todayUtc = () => new Date().toISOString().slice(0, 10);
const dailyLimit = () => Math.max(1, Number(process.env.OTP_DAILY_LIMIT || 150));
async function takeDailySend() {
  try {
    const { SiteSetting } = require('../models');
    const day = todayUtc(), limit = dailyLimit();
    for (let i = 0; i < 2; i++) {
      if (await SiteSetting.findOneAndUpdate({ key: 'otpBudget', 'value.day': day, 'value.count': { $lt: limit } }, { $inc: { 'value.count': 1 } })) return true;
      if (await SiteSetting.findOneAndUpdate({ key: 'otpBudget', 'value.day': { $ne: day } }, { $set: { value: { day, count: 1 } } })) return true;
      if (await SiteSetting.exists({ key: 'otpBudget' })) return false; // today's budget is used up
      try { await SiteSetting.create({ key: 'otpBudget', value: { day, count: 1 } }); return true; } catch (_) { /* created by a parallel request: check again */ }
    }
    return false;
  } catch (e) {
    console.error('OTP budget check failed (sending anyway):', e.message);
    return true;
  }
}
async function otpUsageToday() {
  const day = todayUtc();
  try {
    const { SiteSetting } = require('../models');
    const doc = await SiteSetting.findOne({ key: 'otpBudget' }).lean();
    const sentToday = doc && doc.value && doc.value.day === day ? doc.value.count : 0;
    return { day, sentToday, dailyLimit: dailyLimit() };
  } catch (_) {
    return { day, sentToday: null, dailyLimit: dailyLimit() };
  }
}

/**
 * Creates (or refreshes) a challenge and e-mails the code.
 * payload: signup data to keep until verification. Pass undefined on a resend to keep the stored one.
 * resendOnly: true = only refresh an existing challenge (used by /otp/resend so nobody can mail-bomb an arbitrary address).
 */
async function issue(email, purpose, { payload, name, resendOnly = false } = {}) {
  email = norm(email);
  const now = new Date();
  const existing = await OtpChallenge.findOne({ email, purpose }).select('+payload');
  if (!existing && resendOnly) return { ok: false, reason: 'no_challenge' };
  if (existing) {
    const wait = RESEND_COOLDOWN_MS - (now - existing.lastSentAt);
    if (wait > 0) return { ok: false, reason: 'cooldown', waitSeconds: Math.ceil(wait / 1000) };
    const inHour = now - existing.hourStart < 60 * 60 * 1000;
    if (inHour && existing.sendCount >= MAX_SENDS_PER_HOUR) return { ok: false, reason: 'too_many' };
  }
  if (!(await takeDailySend())) return { ok: false, reason: 'daily_limit' };
  const code = newCode();
  const inHour = existing && (now - existing.hourStart < 60 * 60 * 1000);
  const doc = {
    codeHash: hashCode(email, purpose, code), attempts: 0, lastSentAt: now, expiresAt: new Date(now.getTime() + TTL_MS),
    sendCount: inHour ? existing.sendCount + 1 : 1, hourStart: inHour ? existing.hourStart : now
  };
  if (payload !== undefined) doc.payload = payload;
  await OtpChallenge.updateOne({ email, purpose }, { $set: doc, $setOnInsert: { email, purpose } }, { upsert: true });
  const tpl = emailTemplates.otpEmail({ purpose, code, name: name || (existing && existing.payload && existing.payload.name) });
  const sent = await sendUserMail(email, tpl.subject, tpl.html, tpl.text);
  if (!sent) { await OtpChallenge.deleteOne({ email, purpose }).catch(() => {}); return { ok: false, reason: 'mail_failed' }; }
  return { ok: true };
}

/** Returns { ok:true, payload } on success. Every call spends one of the 5 attempts, atomically. */
async function verify(email, purpose, code) {
  email = norm(email);
  const c = String(code || '').trim().toUpperCase();
  if (!CODE_RE.test(c)) return { ok: false, reason: 'invalid' };
  const doc = await OtpChallenge.findOneAndUpdate(
    { email, purpose, expiresAt: { $gt: new Date() }, attempts: { $lt: MAX_ATTEMPTS } },
    { $inc: { attempts: 1 } }, { new: true }
  ).select('+payload');
  if (!doc) return { ok: false, reason: 'expired' };
  const a = Buffer.from(doc.codeHash, 'hex'), b = Buffer.from(hashCode(email, purpose, c), 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    if (doc.attempts >= MAX_ATTEMPTS) { await OtpChallenge.deleteOne({ _id: doc._id }).catch(() => {}); return { ok: false, reason: 'locked' }; }
    return { ok: false, reason: 'invalid', attemptsLeft: MAX_ATTEMPTS - doc.attempts };
  }
  const del = await OtpChallenge.deleteOne({ _id: doc._id, codeHash: doc.codeHash }); // single use, even with parallel requests
  if (del.deletedCount !== 1) return { ok: false, reason: 'expired' };
  return { ok: true, payload: doc.payload };
}

const MESSAGES = {
  invalid: 'Wrong code. Please check the email and try again.',
  expired: 'This code has expired. Request a new one.',
  locked: 'Too many wrong codes. Request a new one.',
  cooldown: 'Please wait a minute before requesting another code.',
  too_many: 'Too many codes requested. Try again in an hour.',
  mail_failed: 'We could not send the email right now. Please try again in a moment.',
  daily_limit: 'We cannot send a new code right now. Please try again tomorrow.',
  no_challenge: 'Please start again from the login or signup form.'
};
module.exports = { enabled, issue, verify, MESSAGES, TTL_MS, newCode, CODE_RE, cleanCode, otpUsageToday };

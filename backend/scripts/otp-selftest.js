'use strict';
// Self-test for utils/emailOtp.js using an in-memory stand-in for the OtpChallenge collection (no database, no network).
process.env.JWT_SECRET = 'x'.repeat(48);
process.env.RESEND_API_KEY = 'test'; process.env.MAIL_FROM = 'PresetHub <noreply@example.com>';
const path = require('path');
const Module = require('module');

const rows = [];
const sent = [];
let mailAvailable = true;
let budget = null;
const q = r => ({ select: () => Promise.resolve(r), then: (a, b) => Promise.resolve(r).then(a, b) });
const match = (d, f) => Object.entries(f).every(([k, v]) => {
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    if ('$gt' in v) return d[k] > v.$gt;
    if ('$lt' in v) return d[k] < v.$lt;
  }
  return String(d[k]) === String(v);
});
const OtpChallenge = {
  findOne: f => q(rows.find(d => match(d, f)) || null),
  updateOne: async (f, u) => {
    let d = rows.find(x => match(x, f));
    if (!d) { d = { _id: rows.length + 1, ...(u.$setOnInsert || {}) }; rows.push(d); }
    Object.assign(d, u.$set || {}); return { modifiedCount: 1 };
  },
  findOneAndUpdate: (f, u) => { const d = rows.find(x => match(x, f)); if (d && u.$inc) for (const k in u.$inc) d[k] += u.$inc[k]; return q(d ? { ...d } : null); },
  deleteOne: async f => { const i = rows.findIndex(x => match(x, f)); if (i >= 0) rows.splice(i, 1); return { deletedCount: i >= 0 ? 1 : 0 }; }
};
const SiteSetting = {
  findOneAndUpdate: async (f, u) => {
    if (!budget || budget.key !== f.key) return null;
    if (f['value.day'] && budget.value.day === f['value.day'] && budget.value.count < f['value.count'].$lt) {
      budget.value.count++;
      return budget;
    }
    if (f['value.day']?.$ne && budget.value.day !== f['value.day'].$ne) {
      budget.value = { ...u.$set.value };
      return budget;
    }
    return null;
  },
  exists: async f => budget?.key === f.key ? budget : null,
  create: async doc => {
    if (budget) throw new Error('duplicate key');
    budget = doc;
    return budget;
  }
};
const stubs = {
  [path.resolve(__dirname, '../models/index.js')]: { OtpChallenge, SiteSetting },
  [path.resolve(__dirname, '../utils/mailer.js')]: { canSendMail: () => mailAvailable, sendUserMail: async (to, subj, html) => { sent.push({ to, subj, html }); return true; } }
};
const origLoad = Module._load;
Module._load = function (request, parent, ...r) {
  try { const full = Module._resolveFilename(request, parent); if (stubs[full]) return stubs[full]; } catch (_) {}
  return origLoad.call(this, request, parent, ...r);
};
const otp = require('../utils/emailOtp');

let fail = 0;
const ok = (c, m) => { console.log((c ? 'PASS  ' : 'FAIL  ') + m); if (!c) fail++; };
const lastCode = () => (sent[sent.length - 1].html.match(/>([A-Z2-9]{6})</) || [])[1];

(async () => {
  ok(otp.enabled(), 'enabled when mail is configured');
  let r = await otp.issue('a@b.com', 'signup', { payload: { passwordHash: 'H' }, name: 'Ann' });
  ok(r.ok && sent.length === 1 && /^[A-Z2-9]{6}$/.test(lastCode()), 'issue sends a 6-character letters+digits code');
  ok(!JSON.stringify(rows).includes(lastCode()), 'the code itself is not stored (only an HMAC)');
  r = await otp.issue('a@b.com', 'signup', { payload: {} });
  ok(!r.ok && r.reason === 'cooldown', '60-second resend cooldown');
  r = await otp.verify('a@b.com', 'signup', 'AAAAAA' === lastCode() ? 'BBBBBB' : 'AAAAAA');
  ok(!r.ok && r.reason === 'invalid' && r.attemptsLeft === 4, 'wrong code is rejected and counted');
  r = await otp.verify('a@b.com', 'login', lastCode());
  ok(!r.ok, 'a signup code cannot be used for login');
  r = await otp.verify('A@B.com', 'signup', lastCode());
  ok(r.ok && r.payload.passwordHash === 'H', 'right code works (e-mail case-insensitive) and returns the signup payload');
  r = await otp.verify('a@b.com', 'signup', 'ABC234');
  ok(!r.ok && r.reason === 'expired', 'code is single use');

  const sentBeforeReset = sent.length;
  r = await otp.issue('reset@example.com', 'password-reset', { name: 'Rae' });
  const resetCode = lastCode();
  ok(r.ok && sent.length === sentBeforeReset + 1, 'password-reset purpose issues and sends a code');
  ok(sent[sent.length - 1].subj.includes('password reset') && sent[sent.length - 1].html.includes('reset your PresetHub password'), 'password-reset email has recovery-specific content');
  r = await otp.verify('reset@example.com', 'password-reset', resetCode);
  ok(r.ok && !r.payload, 'password-reset code verifies without storing a password payload');
  ok(!(await otp.verify('reset@example.com', 'password-reset', resetCode)).ok, 'password-reset code is single use');

  mailAvailable = false;
  process.env.EMAIL_OTP = 'on';
  ok(otp.enabled(), 'EMAIL_OTP=on keeps OTP mandatory when mail configuration is unavailable');
  mailAvailable = true;

  await otp.issue('c@d.com', 'login', { name: 'Cy' });
  const good = lastCode(); const bad = good === 'ZZZZZZ' ? 'ZZZZZY' : 'ZZZZZZ';
  let last;
  for (let i = 0; i < 5; i++) last = await otp.verify('c@d.com', 'login', bad);
  ok(last.reason === 'locked', 'locked after 5 wrong guesses');
  r = await otp.verify('c@d.com', 'login', good);
  ok(!r.ok, 'the right code no longer works after lock-out');

  // lower-case typing is accepted; look-alike/short input is refused
  await otp.issue('k@l.com', 'login', {});
  const kc = lastCode();
  r = await otp.verify('k@l.com', 'login', kc.toLowerCase());
  ok(r.ok, 'code typed in lower case still works');
  ok(!(await otp.verify('k@l.com', 'login', 'AB12')).ok, 'short code is refused');
  const sample = Array.from({ length: 300 }, () => otp.newCode()).join('');
  ok(/[A-Z]/.test(sample) && /[2-9]/.test(sample) && !/[01ILO]/.test(sample), 'codes mix letters and digits and avoid 0 1 I L O');

  rows.length = 0;
  r = await otp.issue('e@f.com', 'login', { resendOnly: true });
  ok(!r.ok && r.reason === 'no_challenge', 'resend never creates a challenge for an arbitrary address');

  budget = null;
  process.env.OTP_DAILY_LIMIT = '1';
  const sendsBeforeDailyLimit = sent.length;
  ok((await otp.issue('daily1@example.com', 'login', {})).ok, 'daily budget allows sends below the configured limit');
  r = await otp.issue('daily2@example.com', 'login', {});
  ok(!r.ok && r.reason === 'daily_limit' && sent.length === sendsBeforeDailyLimit + 1, 'daily budget blocks additional OTP emails after the limit');
  delete process.env.OTP_DAILY_LIMIT;

  rows.length = 0;
  await otp.issue('g@h.com', 'login', {});
  rows[0].expiresAt = new Date(Date.now() - 1000);
  r = await otp.verify('g@h.com', 'login', lastCode());
  ok(!r.ok && r.reason === 'expired', 'expired code is refused');

  r = await otp.verify('g@h.com', 'login', 'abc');
  ok(!r.ok && r.reason === 'invalid', 'non-numeric input is refused');

  rows.length = 0;
  for (let i = 0; i < 5; i++) { await otp.issue('s@t.com', 'login', {}); rows[0].lastSentAt = new Date(Date.now() - 61000); }
  r = await otp.issue('s@t.com', 'login', {});
  ok(!r.ok && r.reason === 'too_many', 'max 5 e-mails per hour per address');

  process.env.EMAIL_OTP = 'off';
  ok(!otp.enabled(), 'EMAIL_OTP=off switches the feature off');
  console.log(fail ? `\n${fail} check(s) FAILED` : '\nAll OTP checks passed.');
  process.exit(fail ? 1 : 0);
})();

'use strict';
// Self-test for the session fixes: purpose-bound tokens, the Telegram bot token, the admin two-step
// session gate, the MFA claim issued at login, bot refresh blocking, and the password rule for changing
// an e-mail address. Uses in-memory stand-ins for the User model and the mailer (no database, no real mail).
process.env.JWT_SECRET = 'x'.repeat(48);
process.env.EMAIL_OTP = 'off';
process.env.PAYOUT_ENC_KEY = 'ab'.repeat(32);
process.env.NODE_ENV = 'test';
delete process.env.ADMIN_REQUIRE_2FA;

const path = require('path');
const Module = require('module');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
require('express-async-errors');
const express = require('express');
const cookieParser = require('cookie-parser');

// ---------- in-memory User model (plain objects, chainable like Mongoose) ----------
const store = new Map(); // String(_id) -> plain user
const copy = v => (v ? { ...v } : null);
const matchOne = (u, f) => Object.entries(f).every(([k, v]) => {
  if (v && typeof v === 'object' && '$ne' in v) return String(u[k]) !== String(v.$ne);
  return String(u[k]) === String(v);
});
function docOf(v) {
  if (!v) return null;
  const d = { ...v };
  Object.defineProperty(d, 'save', { value: async function () { store.set(String(this._id), { ...this }); return this; }, enumerable: false });
  Object.defineProperty(d, 'toObject', { value: function () { return { ...this }; }, enumerable: false });
  return d;
}
function chain(get) {
  const c = {
    select() { return c; },
    lean() { return Promise.resolve(copy(get())); },
    then(resolve, reject) { return Promise.resolve(docOf(copy(get()))).then(resolve, reject); }
  };
  return c;
}
const User = {
  findById: id => chain(() => store.get(String(id)) || null),
  findOne: f => chain(() => [...store.values()].find(u => matchOne(u, f)) || null),
  exists: async f => { const u = [...store.values()].find(x => matchOne(x, f)); return u ? { _id: u._id } : null; },
  updateOne: async (f, upd) => {
    const u = store.get(String(f._id));
    if (!u) return { modifiedCount: 0 };
    if (f.mfaLastStep && '$lt' in f.mfaLastStep && !(Number(u.mfaLastStep || 0) < f.mfaLastStep.$lt)) return { modifiedCount: 0 };
    if (f.mfaBackupHashes !== undefined && !(u.mfaBackupHashes || []).includes(f.mfaBackupHashes)) return { modifiedCount: 0 };
    if (upd.$set) Object.assign(u, upd.$set);
    if (upd.$pull && upd.$pull.mfaBackupHashes !== undefined) u.mfaBackupHashes = (u.mfaBackupHashes || []).filter(h => h !== upd.$pull.mfaBackupHashes);
    return { modifiedCount: 1 };
  }
};
const modelsStub = { User, Preset: {}, Download: {}, Share: {}, ShortLink: {}, ShareClick: {}, Comment: {}, Message: {}, Order: {}, TextPost: {}, Collection: {}, SupportRequest: {}, Report: {}, Payout: {}, Coupon: {}, Boost: {}, AuditLogEntry: {}, Notification: {} };

// ---------- in-memory mailer: record what would have been sent ----------
const mails = [];
const mailerStub = { canSendMail: () => true, mailProvider: () => 'test', _stripHtml: s => s,
  sendUserMail: async (to, subject, html) => { mails.push({ to, subject, html }); return true; } };

// Redirect the relative requires of models and mailer to the stand-ins above.
const MODELS = path.resolve(__dirname, '../models');
const MAILER = path.resolve(__dirname, '../utils/mailer');
const realLoad = Module._load;
Module._load = function (request, parent) {
  if (request.startsWith('.') && parent && parent.filename) {
    const abs = path.resolve(path.dirname(parent.filename), request).replace(/\.js$/, '');
    if (abs === MODELS) return modelsStub;
    if (abs === MAILER) return mailerStub;
  }
  return realLoad.apply(this, arguments);
};

const auth = require('../middleware/auth');
const adminMfa = require('../middleware/adminMfa');
const cryptoBox = require('../utils/crypto');
const totpMod = require('../utils/totp');
const usersRouter = require('../routes/users');
const authRouter = require('../routes/auth');

// ---------- small test app mirroring the real mounting order ----------
const app = express();
app.use(express.json());
app.use(cookieParser());
app.get('/whoami', auth, (req, res) => res.json(req.user));
app.get('/admin-probe', auth, adminMfa, (req, res) => res.json({ ok: true }));
app.use('/api/users', usersRouter);
app.use('/api/auth', authRouter);
app.use((err, req, res, next) => res.status(500).json({ error: String(err && err.message) }));

let fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) console.log('PASS ', name);
  else { fail++; console.log('FAIL ', name, extra); }
};
const sign = (claims, opts = { expiresIn: '7d' }) => jwt.sign(claims, process.env.JWT_SECRET, { ...opts, algorithm: 'HS256' });
const sessionTok = (u, extra = {}) => sign({ id: u._id, email: u.email, role: u.role, ver: Number(u.sessionVersion || 0), ...extra });
const botTok = u => sign({ purpose: 'bot', id: u._id, email: u.email, role: u.role, ver: Number(u.sessionVersion || 0) }, { expiresIn: '10m' });
const tokenFromCookie = setCookie => (String(setCookie).match(/ph_auth=([^;]+)/) || [])[1] || '';
const claimsOf = r => jwt.decode(tokenFromCookie(r.setCookie) || r.token || '') || {};

async function call(base, method, p, { token, body, cookie } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (cookie) headers.Cookie = cookie;
  const r = await fetch(base + p, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch (_) {}
  return { status: r.status, body: json, setCookie: r.headers.get('set-cookie') || '', token: tokenFromCookie(r.headers.get('set-cookie') || '') };
}

// ---------- fixtures ----------
const PASS = 'Passw0rd!';
const hash = bcrypt.hashSync(PASS, 4);
const ID = { user: 'a'.repeat(24), admin: 'b'.repeat(24), admin2: 'd'.repeat(24) };
const authenticatorSecret = totpMod.generateSecret();
store.set(ID.user, { _id: ID.user, email: 'user@example.com', name: 'User One', username: 'userone', password: hash, role: 'user', adminRole: '', status: 'active', verified: true, sessionVersion: 0, mfaEnabled: false, mfaLastStep: 0, mfaBackupHashes: [] });
store.set(ID.admin, { _id: ID.admin, email: 'admin@example.com', name: 'Admin', username: 'admin', password: hash, role: 'admin', adminRole: 'super', status: 'active', verified: true, sessionVersion: 0, mfaEnabled: true, mfaSecretEnc: cryptoBox.encrypt(authenticatorSecret), mfaLastStep: 0, mfaBackupHashes: [] });
store.set(ID.admin2, { _id: ID.admin2, email: 'admin2@example.com', name: 'Admin Two', username: 'admintwo', password: hash, role: 'admin', adminRole: 'super', status: 'active', verified: true, sessionVersion: 0, mfaEnabled: false, mfaLastStep: 0, mfaBackupHashes: [] });

(async () => {
  const server = app.listen(0);
  const BASE = `http://127.0.0.1:${server.address().port}`;
  const user = () => store.get(ID.user);
  const admin = () => store.get(ID.admin);
  const admin2 = () => store.get(ID.admin2);

  console.log('-- 1. Which tokens may act as a user');
  let r = await call(BASE, 'GET', '/whoami', { token: sessionTok(user()) });
  check('ordinary session token is accepted', r.status === 200 && r.body.id === ID.user && r.body.viaBot === false && r.body.mfa === false, JSON.stringify(r.body));
  r = await call(BASE, 'GET', '/whoami', { token: sessionTok(admin(), { mfa: true }) });
  check('session token with the mfa claim keeps the claim', r.status === 200 && r.body.mfa === true);
  r = await call(BASE, 'GET', '/whoami', { token: botTok(user()) });
  check('bot token is accepted but flagged as bot, never as MFA', r.status === 200 && r.body.viaBot === true && r.body.mfa === false, JSON.stringify(r.body));
  check('bot token is never copied into a browser cookie', !/ph_auth=/.test(r.setCookie));
  r = await call(BASE, 'GET', '/whoami', { token: sign({ purpose: 'preset-download', presetId: 'c'.repeat(24), userId: ID.user, ver: 0 }, { expiresIn: '2m' }) });
  check('download ticket cannot act as a session', r.status === 401);
  r = await call(BASE, 'GET', '/whoami', { token: sign({ purpose: 'something-else', id: ID.user, ver: 0 }) });
  check('unknown token purpose is refused', r.status === 401);
  r = await call(BASE, 'GET', '/whoami', { token: sign({ id: ID.user, ver: 5 }) });
  check('stale session version is refused', r.status === 401);

  console.log('-- 2. Admin two-step session gate');
  process.env.ADMIN_REQUIRE_2FA = 'off';
  r = await call(BASE, 'GET', '/admin-probe', { token: sessionTok(user()) });
  check('gate off: behaviour unchanged', r.status === 200);
  process.env.ADMIN_REQUIRE_2FA = 'on';
  r = await call(BASE, 'GET', '/admin-probe', { token: sessionTok(admin2()) });
  check('gate on: admin without an authenticator app is blocked', r.status === 403 && r.body.code === 'ADMIN_2FA_REQUIRED', JSON.stringify(r.body));
  r = await call(BASE, 'GET', '/admin-probe', { token: sessionTok(admin()) });
  check('gate on: admin session WITHOUT the mfa claim is blocked', r.status === 403 && r.body.code === 'ADMIN_2FA_SESSION', JSON.stringify(r.body));
  r = await call(BASE, 'GET', '/admin-probe', { token: botTok(admin()) });
  check('gate on: bot token for an admin is blocked even with 2FA enabled', r.status === 403 && r.body.code === 'ADMIN_2FA_SESSION', JSON.stringify(r.body));
  r = await call(BASE, 'GET', '/admin-probe', { token: sessionTok(admin(), { mfa: true }) });
  check('gate on: session with the mfa claim is allowed', r.status === 200);

  console.log('-- 3. Login issues the mfa claim only after the authenticator code');
  const login = (email, password, mfaCode) => call(BASE, 'POST', '/api/auth/login', { body: { email, password, ...(mfaCode ? { mfaCode } : {}) } });
  r = await login('user@example.com', PASS);
  check('normal user login gives a token without the mfa claim', r.status === 200 && claimsOf(r).mfa === undefined, JSON.stringify(r.body));
  r = await login('admin@example.com', PASS);
  check('admin with an authenticator app must send a code', r.status === 401 && r.body && r.body.code === 'MFA_REQUIRED', JSON.stringify(r.body));
  const wrong = String((Number(totpMod.totp(authenticatorSecret)) + 500000) % 1000000).padStart(6, '0');
  r = await login('admin@example.com', PASS, wrong);
  check('wrong authenticator code is refused', r.status === 401 && r.body.code === 'MFA_INVALID', JSON.stringify(r.body));
  r = await login('admin@example.com', PASS, totpMod.totp(authenticatorSecret));
  check('correct authenticator code issues a token WITH the mfa claim', r.status === 200 && claimsOf(r).mfa === true, JSON.stringify(r.body));
  const adminSession = r.token;
  r = await call(BASE, 'GET', '/admin-probe', { token: adminSession });
  check('that session passes the admin gate', r.status === 200, JSON.stringify(r.body));

  console.log('-- 4. Bot token cannot be renewed into a web session');
  r = await call(BASE, 'POST', '/api/auth/refresh-token', { token: botTok(user()) });
  check('refresh-token refuses the bot token', r.status === 403);
  r = await call(BASE, 'POST', '/api/auth/refresh-token', { token: adminSession });
  check('refresh keeps the mfa claim', r.status === 200 && claimsOf(r).mfa === true, JSON.stringify(r.body));
  r = await call(BASE, 'POST', '/api/auth/refresh-token', { token: sessionTok(user()) });
  check('refresh does not invent an mfa claim', r.status === 200 && claimsOf(r).mfa === undefined);

  console.log('-- 5. Changing the sign-in e-mail needs the current password');
  const putMe = (token, body) => call(BASE, 'PUT', '/api/users/me', { token, body });
  r = await putMe(sessionTok(user()), { email: 'new@example.com' });
  check('email change without a password is refused', r.status === 401 && r.body.code === 'PASSWORD_REQUIRED' && user().email === 'user@example.com', JSON.stringify(r.body));
  r = await putMe(sessionTok(user()), { email: 'new@example.com', currentPassword: 'not-the-password' });
  check('email change with a wrong password is refused', r.status === 401 && user().email === 'user@example.com');
  r = await putMe(botTok(user()), { email: 'new@example.com' });
  check('bot token cannot change the e-mail (it has no password)', r.status === 401 && user().email === 'user@example.com');
  const before = mails.length;
  r = await putMe(sessionTok(user()), { email: 'new@example.com', currentPassword: PASS });
  check('email change with the right password succeeds', r.status === 200 && user().email === 'new@example.com' && r.body.password === undefined, JSON.stringify(r.body));
  const notice = mails[mails.length - 1];
  check('the old address is told about the change', mails.length === before + 1 && notice.to === 'user@example.com' && /e-mail changed/i.test(notice.subject));
  r = await putMe(sessionTok(user()), { name: 'Renamed' });
  check('profile edit without an e-mail change needs no password', r.status === 200 && user().name === 'Renamed');
  r = await putMe(sessionTok(user()), { email: 'new@example.com' });
  check('sending the same e-mail again needs no password', r.status === 200);

  server.close();
  console.log(fail ? `\n${fail} check(s) FAILED` : '\nAll session checks passed.');
  process.exit(fail ? 1 : 0);
})().catch(err => { console.error('Self-test crashed:', err); process.exit(1); });

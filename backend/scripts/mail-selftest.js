'use strict';
// Checks the shared mailer with a fake "nodemailer" (no network, no real e-mail is sent).
const Module = require('module');
const sentMail = [];
let failNext = false;
let resendResult = true;
let resendCalls = 0;
const fake = { createTransport: (opts) => { fake.opts = opts; return { sendMail: async (m) => { if (failNext) throw new Error('smtp down'); sentMail.push(m); } }; } };
const origLoad = Module._load;
Module._load = function (req, ...a) { return req === 'nodemailer' ? fake : origLoad.call(this, req, ...a); };
global.fetch = async () => { resendCalls++; return { ok: resendResult, status: resendResult ? 200 : 503 }; };

let fail = 0;
const ok = (c, m) => { console.log((c ? 'PASS  ' : 'FAIL  ') + m); if (!c) fail++; };
const clear = () => ['GMAIL_USER', 'GMAIL_APP_PASSWORD', 'RESEND_API_KEY', 'MAIL_FROM', 'MAIL_FROM_NAME'].forEach(k => delete process.env[k]);

(async () => {
  clear();
  let m = require('../utils/mailer');
  ok(!m.canSendMail() && m.mailProvider() === 'none', 'no provider -> mail disabled');
  ok((await m.sendUserMail('a@b.com', 'x', '<p>x</p>')) === false, 'sending is a no-op when disabled');

  process.env.GMAIL_USER = 'shop@gmail.com'; process.env.GMAIL_APP_PASSWORD = 'abcd efgh ijkl mnop';
  ok(m.canSendMail() && m.mailProvider() === 'gmail', 'Gmail is detected');
  const r = await m.sendUserMail('user@x.com', 'Your PresetHub login code\r\nBcc: evil@x.com', '<p>Code</p><p>K7P4ZB</p>');
  ok(r === true && sentMail.length === 1, 'Gmail send succeeds');
  ok(fake.opts.host === 'smtp.gmail.com' && fake.opts.secure === true && fake.opts.auth.user === 'shop@gmail.com', 'uses smtp.gmail.com over TLS');
  ok(fake.opts.pool === true && fake.opts.maxConnections === 2, 'reuses pooled SMTP connections for faster repeat OTP delivery');
  ok(fake.opts.auth.pass === 'abcdefghijklmnop', 'spaces in the app password are removed');
  ok(!/[\r\n]/.test(sentMail[0].subject), 'newlines in the subject cannot inject headers');
  ok(/K7P4ZB/.test(sentMail[0].text) && sentMail[0].from.includes('shop@gmail.com'), 'plain-text copy included, From is the Gmail account');
  failNext = true;
  ok((await m.sendUserMail('user@x.com', 's', '<p>x</p>')) === false, 'SMTP failure returns false and never throws');
  failNext = false;
  clear();
  process.env.RESEND_API_KEY = 'k'; process.env.MAIL_FROM = 'a@b.com';
  ok(m.mailProvider() === 'resend', 'Resend still works when Gmail is not set');
  process.env.GMAIL_USER = 'shop@gmail.com'; process.env.GMAIL_APP_PASSWORD = 'abcd efgh ijkl mnop';
  failNext = true;
  const callsBeforeFallback = resendCalls;
  ok(await m.sendUserMail('user@x.com', 's', '<p>x</p>'), 'Gmail failure falls back to configured Resend');
  ok(resendCalls === callsBeforeFallback + 1, 'Resend fallback is called exactly once');
  resendResult = false;
  ok(!(await m.sendUserMail('user@x.com', 's', '<p>x</p>')), 'failed Gmail and Resend delivery reports failure');
  console.log(fail ? `\n${fail} check(s) FAILED` : '\nAll mail checks passed.');
  process.exit(fail ? 1 : 0);
})();

'use strict';
/**
 * One mail sender for everything (signup/login codes, password reset, e-mail verification, admin alerts).
 *   1) Gmail SMTP  -> set GMAIL_USER + GMAIL_APP_PASSWORD (16-character Google "App password", needs 2-step verification on that Gmail)
 *   2) Resend API  -> set RESEND_API_KEY + MAIL_FROM (needs a verified domain)
 * Gmail is used first when both are set. Never throws: returns true/false.
 * Gmail limit: about 500 mails per day on a normal account, so keep OTP rate limits on.
 */
let transporter = null;
const gmailOn = () => Boolean(process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD);
const resendOn = () => Boolean(process.env.RESEND_API_KEY && process.env.MAIL_FROM);
function canSendMail() { return gmailOn() || resendOn(); }
function mailProvider() { return gmailOn() ? 'gmail' : resendOn() ? 'resend' : 'none'; }

function getTransporter() {
  if (transporter) return transporter;
  const nodemailer = require('nodemailer'); // loaded lazily so the server still starts if the package is missing
  transporter = nodemailer.createTransport({
    host: 'smtp.gmail.com', port: 465, secure: true,
    auth: { user: String(process.env.GMAIL_USER).trim(), pass: String(process.env.GMAIL_APP_PASSWORD).replace(/\s+/g, '') },
    pool: true, maxConnections: 2, maxMessages: 50, rateLimit: 5,
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000
  });
  return transporter;
}

const stripHtml = h => String(h || '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<br\s*\/?>|<\/p>|<\/div>/gi, '\n').replace(/<[^>]+>/g, '').replace(/\n{3,}/g, '\n\n').trim();

async function sendWithResend(to, subject, html, text) {
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: process.env.MAIL_FROM, to: [to], subject, html, ...(text ? { text } : {}) }),
      signal: AbortSignal.timeout(10000)
    });
    if (!r.ok) console.error('Mail send failed (resend): HTTP', r.status);
    return r.ok;
  } catch (e) {
    console.error('Mail send failed (resend):', String(e && e.message).slice(0, 160));
    return false;
  }
}

async function sendUserMail(to, subject, html, text) {
  if (!canSendMail() || !to) return false;
  if (gmailOn()) {
    try {
      const user = String(process.env.GMAIL_USER).trim();
      const name = String(process.env.MAIL_FROM_NAME || 'PresetHub').replace(/["<>\r\n]/g, '');
      await getTransporter().sendMail({ from: `"${name}" <${user}>`, to, subject: String(subject).replace(/[\r\n]/g, ' '), html, text: text || stripHtml(html) });
      return true;
    } catch (e) {
      console.error('Mail send failed (gmail):', String(e && e.message).slice(0, 160));
      if (!resendOn()) return false;
    }
  }
  return resendOn() ? sendWithResend(to, subject, html, text || stripHtml(html)) : false;
}
module.exports = { canSendMail, sendUserMail, mailProvider, _stripHtml: stripHtml };

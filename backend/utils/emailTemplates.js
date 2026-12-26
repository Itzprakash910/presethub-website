'use strict';
/**
 * PresetHub transactional e-mails: OTP codes (login, signup, password reset) and e-mail verification.
 * Table-based HTML with inline styles, so Gmail, Outlook and phone apps show the same layout.
 * Colours come from the light theme in style.css: background #f3efe7, card #f8f5ef, text #302f2c,
 * muted #706e68, border #e2dcd2, box #ebe6dd, accent #d4a373, accent text #8a5a2b.
 * The code and the user's name are the only variables, and both are escaped.
 * A code never appears in the subject or the preheader (previews and notifications show those).
 */

const esc = s => String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const base = () => (process.env.CLIENT_URL || 'https://presethub.site').replace(/\/+$/, '');
const company = () => process.env.LEGAL_ENTITY_NAME || 'PresetHub';
const year = () => new Date().getFullYear();
const C = { bg: '#f3efe7', card: '#f8f5ef', text: '#302f2c', muted: '#706e68', border: '#e2dcd2', box: '#ebe6dd', accent: '#d4a373', accentText: '#8a5a2b' };
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const MONO = "'SFMono-Regular',Consolas,'Courier New',monospace";

const POLICY = [
  'PresetHub will never ask for your password, OTP, or payment details by email, phone, or chat.',
  'Never share this code. Anyone who has it can use it to sign in as you.',
  'The code works once and expires in 10 minutes. After 5 wrong attempts, request a new one.',
  'Open PresetHub by typing presethub.site in your browser, not by clicking links in emails.'
];

const OTP = {
  login: {
    subject: 'Your PresetHub login code', icon: '🔐', heading: 'Your login code',
    lead: 'Use this code to log in to PresetHub.',
    preheader: 'Your PresetHub login code. Valid for 10 minutes.',
    ignore: 'If you did not try to log in, ignore this email. Nobody can sign in without this code. If you think someone else knows your password, change it.'
  },
  signup: {
    subject: 'Your PresetHub signup code', icon: '✨', heading: 'Confirm your email',
    lead: 'Use this code to finish creating your PresetHub account.',
    preheader: 'Finish creating your PresetHub account. Valid for 10 minutes.',
    ignore: 'If you did not sign up for PresetHub, ignore this email. No account will be created.'
  },
  'password-reset': {
    subject: 'Your PresetHub password reset code', icon: '🔄', heading: 'Reset your password',
    lead: 'Use this code to reset your PresetHub password.',
    preheader: 'Reset your PresetHub password. Valid for 10 minutes.',
    ignore: 'If you did not ask for a reset, ignore this email. Your password stays the same.',
    extra: 'After a reset, you will be signed out on every device.'
  }
};

function layout({ preheader, icon, heading, body, policy = true }) {
  const logo = `${base()}/apple-touch-icon.png`;
  const links = [['Privacy', 'privacy.html'], ['Terms', 'terms.html'], ['Refund policy', 'refund-policy.html'], ['Contact', 'contact.html']]
    .map(([label, page]) => `<a href="${base()}/${page}" style="color:${C.accentText};text-decoration:underline">${label}</a>`).join(' &nbsp;•&nbsp; ');
  const grievance = process.env.GRIEVANCE_OFFICER_EMAIL
    ? `Grievance Officer: ${esc(process.env.GRIEVANCE_OFFICER_NAME || '')} · <a href="mailto:${esc(process.env.GRIEVANCE_OFFICER_EMAIL)}" style="color:${C.accentText}">${esc(process.env.GRIEVANCE_OFFICER_EMAIL)}</a>`
    : '';
  const address = process.env.LEGAL_ADDRESS ? ` · ${esc(process.env.LEGAL_ADDRESS)}` : '';
  const policyBlock = policy ? `<tr><td style="padding:0 28px 24px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.box};border-left:4px solid ${C.accent};border-radius:10px">
    <tr><td style="padding:14px 16px;font-family:${FONT};font-size:13px;line-height:1.55;color:${C.text}">
      <div style="font-weight:700;margin-bottom:6px">🛡️ Security policy</div>
      ${POLICY.map(p => `<div style="margin:0 0 4px">• ${esc(p)}</div>`).join('')}
    </td></tr>
  </table>
</td></tr>` : '';
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(heading)}</title></head>
<body style="margin:0;padding:0;background:${C.bg}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:${C.bg}">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.bg};padding:24px 12px">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:${C.card};border:1px solid ${C.border};border-radius:16px;font-family:${FONT};color:${C.text}">
  <tr><td style="padding:20px 28px;border-bottom:1px solid ${C.border}">
    <table role="presentation" cellpadding="0" cellspacing="0"><tr>
      <td style="vertical-align:middle"><img src="${logo}" width="36" height="36" alt="PresetHub" style="display:block;border-radius:9px"></td>
      <td style="vertical-align:middle;padding-left:12px;font-family:${FONT}">
        <div style="font-size:18px;font-weight:700;color:${C.text}">PresetHub</div>
        <div style="font-size:12px;color:${C.muted}">Lightroom presets &amp; shayari</div>
      </td>
    </tr></table>
  </td></tr>
  <tr><td style="padding:28px">
    <div style="font-size:34px;line-height:1">${icon}</div>
    <h1 style="margin:14px 0 8px;font-size:22px;line-height:1.3;color:${C.text}">${esc(heading)}</h1>
    ${body}
  </td></tr>
  ${policyBlock}
  <tr><td style="padding:18px 28px;border-top:1px solid ${C.border};font-family:${FONT};font-size:12px;line-height:1.6;color:${C.muted}">
    <div>${links}</div>
    <div style="margin-top:10px">${esc(company())}${address}</div>
    ${grievance ? `<div style="margin-top:4px">${grievance}</div>` : ''}
    <div style="margin-top:8px">© ${year()} ${esc(company())}. This is an automated security email; replies are not read.</div>
  </td></tr>
</table>
</td></tr></table>
</body></html>`;
}

const codeBox = code => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:18px 0">
  <tr><td align="center" style="background:${C.box};border:1px solid ${C.border};border-radius:12px;padding:18px 12px">
    <span style="font-family:${MONO};font-size:32px;font-weight:700;letter-spacing:10px;color:${C.text}">${esc(code)}</span>
  </td></tr></table>`;

const button = (href, label) => `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:20px 0">
  <tr><td style="background:${C.accent};border-radius:10px">
    <a href="${esc(href)}" style="display:inline-block;padding:13px 22px;font-family:${FONT};font-size:15px;font-weight:700;color:${C.text};text-decoration:none">${esc(label)}</a>
  </td></tr></table>`;

const para = (html, muted = false) => `<p style="margin:0 0 10px;font-family:${FONT};font-size:${muted ? '14px' : '15px'};line-height:1.6;color:${muted ? C.muted : C.text}">${html}</p>`;

/** OTP e-mail. purpose: 'login' | 'signup' | 'password-reset' (anything else uses the login wording). */
function otpEmail({ purpose, code, name, minutes = 10 }) {
  const p = OTP[purpose] || OTP.login;
  const body = para(`Hi ${esc(name || 'there')},`)
    + para(esc(p.lead))
    + codeBox(String(code))
    + para(`This code expires in ${minutes} minutes and works only once.${p.extra ? ' ' + esc(p.extra) : ''}`, true)
    + para(esc(p.ignore), true);
  const html = layout({ preheader: p.preheader, icon: p.icon, heading: p.heading, body });
  const text = [
    `Hi ${name || 'there'},`, '', p.lead, '', `Your code: ${code}`, '',
    `It expires in ${minutes} minutes and works only once.${p.extra ? ' ' + p.extra : ''}`, '', p.ignore, '',
    'Security policy:', ...POLICY.map(x => `- ${x}`), '',
    `Privacy: ${base()}/privacy.html`, `Terms: ${base()}/terms.html`
  ].join('\n');
  return { subject: p.subject, html, text };
}

/** E-mail verification link (the token is in the URL; 24 hours, single use). */
function verifyEmail({ name, url }) {
  const body = para(`Hi ${esc(name || 'there')},`)
    + para('Please confirm your email address to finish setting up your PresetHub account.')
    + button(url, 'Verify my email')
    + para('The link works once and expires in 24 hours. If the button does not work, copy this address into your browser:', true)
    + `<p style="margin:0;font-family:${FONT};font-size:12px;line-height:1.5;word-break:break-all;color:${C.accentText}">${esc(url)}</p>`;
  const html = layout({ preheader: 'Confirm your email address to finish setting up PresetHub.', icon: '📧', heading: 'Verify your email', body });
  const text = [
    `Hi ${name || 'there'},`, '', 'Confirm your email to finish setting up PresetHub:', url, '',
    'The link works once and expires in 24 hours. If you did not create a PresetHub account, ignore this email.', '',
    ...POLICY.map(x => `- ${x}`)
  ].join('\n');
  return { subject: 'Verify your PresetHub email', html, text };
}

module.exports = { otpEmail, verifyEmail, PURPOSES: Object.keys(OTP) };

// Checks the e-mail templates: code placement, escaping, policy block, legal links, plain-text part, verify link.
const t = require('../utils/emailTemplates');
let pass = 0, fail = 0;
const ok = (cond, name) => { cond ? pass++ : fail++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}`); };
const code = 'K7P4ZB';
for (const purpose of ['login', 'signup', 'password-reset']) {
  const e = t.otpEmail({ purpose, code, name: 'Sample' });
  const blocks = e.html.match(/>([A-Z2-9]{6})</g) || [];
  ok(blocks.length === 1 && blocks[0] === `>${code}<`, `${purpose}: code is the only 6-character block`);
  ok(e.html.split(code).length - 1 === 1, `${purpose}: code appears once in HTML (not in preheader)`);
  ok(!e.subject.includes(code), `${purpose}: code is not in the subject`);
  ok(e.html.includes('Security policy') && e.html.includes('never ask for your password'), `${purpose}: security policy block present`);
  ok(e.html.includes('/privacy.html') && e.html.includes('/terms.html') && e.html.includes('/refund-policy.html'), `${purpose}: legal links present`);
  ok(e.text.includes(code) && !/<[a-z]/i.test(e.text), `${purpose}: plain-text part has the code and no HTML`);
}
ok(t.otpEmail({ purpose: 'password-reset', code, name: 'x' }).html.includes('reset your PresetHub password'), 'password reset wording kept');
ok(t.otpEmail({ purpose: 'password-reset', code, name: 'x' }).subject.includes('password reset'), 'password reset subject kept');
const xss = t.otpEmail({ purpose: 'login', code, name: '<img src=x onerror=alert(1)>' });
ok(!xss.html.includes('<img src=x'), 'user name is HTML-escaped');
const v = t.verifyEmail({ name: 'Sample', url: 'https://presethub.site/?verify=' + 'a'.repeat(64) });
ok(v.subject === 'Verify your PresetHub email' && v.html.includes('Verify my email'), 'verify email renders');
ok(v.html.includes('?verify=' + 'a'.repeat(64)), 'verify link carries the token');
console.log(`\n${pass} passed, ${fail} failed.`);
process.exit(fail ? 1 : 0);

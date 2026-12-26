// Trusted-device rules that need no database: who may skip the e-mail code, and a missing or malformed cookie never skips it.
const { canTrust, isTrusted } = require('../utils/trustedDevice');
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : fail++; console.log(`${c ? 'PASS' : 'FAIL'}  ${n}`); };
(async () => {
  delete process.env.ADMIN_TRUST_DEVICE;
  ok(canTrust({ role: 'user' }) === true, 'normal users may trust a device');
  ok(canTrust({ role: 'admin' }) === false, 'admins never trust a device unless ADMIN_TRUST_DEVICE=on');
  process.env.ADMIN_TRUST_DEVICE = 'on';
  ok(canTrust({ role: 'admin' }) === true, 'admins trust a device when ADMIN_TRUST_DEVICE=on');
  process.env.ADMIN_TRUST_DEVICE = 'off';
  ok((await isTrusted({ _id: 'x', role: 'user' }, { cookies: {} })) === false, 'no cookie: the e-mail code is never skipped');
  ok((await isTrusted({ _id: 'x', role: 'user' }, { cookies: { ph_device: 'not-a-token' } })) === false, 'malformed cookie is ignored');
  ok((await isTrusted({ _id: 'x', role: 'admin' }, { cookies: { ph_device: 'a'.repeat(64) } })) === false, 'admin with trust off is never skipped');
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
})();

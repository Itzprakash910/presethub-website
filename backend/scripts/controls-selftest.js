'use strict';
// Super-admin controls: permissions, IP block guard, maintenance guard, env report (never leaks values).
const sc = require('../utils/siteControls');
const perms = require('../utils/permissions');
let fail = 0;
const ok = (c, m) => { console.log((c ? 'PASS  ' : 'FAIL  ') + m); if (!c) fail++; };
const run = (guard, req) => { const out = { next: false, status: 200 }; const res = { status(c) { out.status = c; return this; }, set() { return this; }, type() { return this; }, send() { return this; }, json(b) { out.body = b; return this; } }; guard(req, res, () => { out.next = true; }); return out; };

ok(perms.permissionFor('GET', '/controls') === 'super' && perms.permissionFor('PUT', '/controls/maintenance') === 'super', 'controls need Super Admin (even to read)');
ok(!perms.canUse('operations', 'super') && !perms.canUse('finance', 'super') && perms.canUse('super', 'super'), 'only the super role passes');
ok(perms.permissionFor('POST', '/users/abc/force-logout') === 'users', 'force-logout needs the users permission');

sc.state.blocked = new Set(['203.0.113.7']);
delete process.env.ADMIN_IP_ALLOWLIST; delete process.env.IP_BLOCK;
ok(run(sc.blockedIpGuard, { ip: '203.0.113.7' }).status === 403, 'blocked IP gets 403');
ok(run(sc.blockedIpGuard, { ip: '::ffff:203.0.113.7' }).status === 403, 'IPv4-mapped IPv6 form is blocked too');
ok(run(sc.blockedIpGuard, { ip: '198.51.100.9' }).next, 'other visitors pass');
process.env.ADMIN_IP_ALLOWLIST = '203.0.113.7';
ok(run(sc.blockedIpGuard, { ip: '203.0.113.7' }).next, 'allow-listed admin IP is never blocked (no lock-out)');
delete process.env.ADMIN_IP_ALLOWLIST; process.env.IP_BLOCK = 'off';
ok(run(sc.blockedIpGuard, { ip: '203.0.113.7' }).next, 'IP_BLOCK=off is the emergency switch');
delete process.env.IP_BLOCK;
ok(sc.validIp('203.0.113.7') && sc.validIp('2001:db8::1') && !sc.validIp('999.1.1.1') && !sc.validIp('a; drop'), 'only real IP addresses are accepted');

sc.state.maintenance = { on: true, message: 'Back soon' };
const m = (method, path) => run(sc.maintenanceGuard, { method, path });
ok(m('POST', '/api/presets').status === 503 && m('DELETE', '/api/comments/1').status === 503, 'maintenance blocks changes');
ok(m('GET', '/api/presets').next, 'browsing (GET) still works in maintenance');
ok(m('POST', '/api/auth/login').next && m('POST', '/api/admin/controls/maintenance').next, 'login and the admin panel still work');
ok(m('POST', '/api/payments/razorpay/webhook').next, 'payment confirmations still arrive');
ok(m('POST', '/api/payments/razorpay/payout-webhook').next, 'RazorpayX payout confirmations still arrive');
ok(m('POST', '/api/auth/signup').status === 503, 'signup is paused in maintenance');
sc.state.maintenance = { on: false, message: '' };
ok(m('POST', '/api/presets').next, 'normal mode lets everything through');

process.env.JWT_SECRET = 'short'; process.env.PAYOUT_ENC_KEY = 'a'.repeat(64);
process.env.MONGODB_URI = 'db-connection-SuperSecretPw'; process.env.ADMIN_EMAIL = 'your-admin-email@example.com';
const rep = sc.envReport(); const flat = JSON.stringify(rep);
ok(!flat.includes('SuperSecretPw') && !flat.includes('short') && !flat.includes('a'.repeat(64)), 'environment report never contains a value');
const st = n => rep.items.find(i => i.name === n).status;
ok(st('JWT_SECRET') === 'weak' && st('ADMIN_EMAIL') === 'placeholder' && st('MONGODB_URI') === 'set' && st('PAYOUT_ENC_KEY') === 'set', 'weak / placeholder / set are told apart');
console.log(fail ? `\n${fail} check(s) FAILED` : '\nAll control checks passed.');
process.exit(fail ? 1 : 0);

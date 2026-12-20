'use strict';
/**
 * Finds "dead" buttons and missing features without running the server:
 *  1) every API path the frontend calls must exist as a backend route (right HTTP method)
 *  2) every data-action="x" button in HTML/JS must have a handler (action === 'x')
 *  3) every id used by admin.js/admin-v32.js ($('#id')) must exist in admin.html or be created by the script
 */
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');
const list = (d, re) => fs.readdirSync(path.join(root, d)).filter(f => re.test(f)).map(f => d + '/' + f);

// ---- backend routes
const server = read('backend/server.js');
const mounts = {};
for (const line of server.split('\n')) {
  const m = line.match(/^app\.use\('(\/api\/[^']*)'(.*)\);/); if (!m) continue;
  const r = m[2].match(/require\('\.\/routes\/(\w+)'\)\s*$/) || m[2].match(/(\w+)\s*$/);
  if (r) mounts[m[1]] = r[1];
}
const varToFile = {};
for (const m of server.matchAll(/const\s+(\w+)\s*=\s*require\('\.\/routes\/(\w+)'\)/g)) varToFile[m[1]] = m[2];
const routes = []; // {method, re}
const toRe = p => new RegExp('^' + p.replace(/:[A-Za-z_]+/g, '[^/]+').replace(/\//g, '\\/') + '\\/?$');
for (const [prefix, ref] of Object.entries(mounts)) {
  const file = varToFile[ref] || ref;
  const fp = path.join(root, 'backend/routes', file + '.js');
  if (!fs.existsSync(fp)) continue;
  for (const m of fs.readFileSync(fp, 'utf8').matchAll(/router\.(get|post|put|patch|delete)\(\s*'([^']*)'/g)) routes.push({ method: m[1].toUpperCase(), re: toRe(prefix + (m[2] === '/' ? '' : m[2])), src: prefix + m[2] });
}
for (const m of server.matchAll(/app\.(get|post|put|patch|delete)\(\s*'(\/api\/[^']*)'/g)) routes.push({ method: m[1].toUpperCase(), re: toRe(m[2]), src: m[2] });
// routes registered through helper functions (registerCheckoutRoutes etc.) are matched by prefix only
const looseExtra = ['/api/payments/cashfree/', '/api/payments/phonepe/'];

// ---- frontend API calls
const missing = [];
let calls = 0;
for (const f of list('frontend', /\.js$/)) {
  if (/sw\.js$|\.min\.js$/.test(f)) continue;
  const s = read(f);
  for (const m of s.matchAll(/\bapi\(\s*([`'])(\/[^`'?]*)/g)) {
    calls++;
    const base = { 'frontend/admin-v32.js': '/api/admin', 'frontend/admin-controls.js': '/api/admin', 'frontend/admin-users.js': '/api/admin', 'frontend/texts.js': '/api/texts' }[f] || '/api';
    const p = base + m[2].replace(/\$\{[^}]*\}/g, 'X');
    let after = s.slice(m.index + 4, m.index + 260);
    const nxt = after.search(/\bapi\(/); if (nxt > 0) after = after.slice(0, nxt);
    const mm = after.match(/method:\s*'(GET|POST|PUT|PATCH|DELETE)'/i);
    const method = (mm ? mm[1] : 'GET').toUpperCase();
    const segs = p.split('/');
    const wild = routes.some(r => r.method === method && r.src.split('/').length === segs.length && r.src.split('/').every((x, i) => x.startsWith(':') || segs[i] === 'X' || x === segs[i]));
    const hit = routes.some(r => r.method === method && r.re.test(p)) || wild || looseExtra.some(x => p.startsWith(x)) || /^\/api\/payments\/X\/(boost|checkout|subscribe|tip|refresh)/.test(p);
    if (!hit) missing.push(`${f}: ${method} ${p}`);
  }
}
console.log(`API calls checked: ${calls}, routes known: ${routes.length}`);

// ---- data-action handlers
const handled = new Set();
const uiFiles = [...list('frontend', /\.js$/), ...list('frontend', /\.html$/)].filter(f => !/sw\.js$/.test(f));
const allUi = uiFiles.map(read).join('\n');
for (const m of allUi.matchAll(/action\s*===\s*'([\w-]+)'/g)) handled.add(m[1]);
for (const m of allUi.matchAll(/case\s+'([\w-]+)'\s*:/g)) handled.add(m[1]);
for (const m of allUi.matchAll(/(?:ACTIONS|actions|handlers)\s*=\s*\{([\s\S]*?)\n\s*\};/g)) for (const k of m[1].matchAll(/['"]?([\w-]+)['"]?\s*:/g)) handled.add(k[1]);
const used = new Map();
for (const f of uiFiles) for (const m of read(f).matchAll(/data-action="([\w-]+)"/g)) { if (!used.has(m[1])) used.set(m[1], f); }
const deadActions = [...used].filter(([a]) => !handled.has(a)).map(([a, f]) => `${f}: data-action="${a}"`);

// ---- admin ids
const adminHtml = read('frontend/admin.html');
const adminJs = ['frontend/admin.js', 'frontend/admin-v32.js'].map(read).join('\n');
const idsHtml = new Set([...adminHtml.matchAll(/\bid="([\w-]+)"/g)].map(m => m[1]));
const idsMadeByJs = new Set([...adminJs.matchAll(/\bid=\\?"([\w-]+)\\?"/g)].map(m => m[1]));
const missingIds = [...new Set([...adminJs.matchAll(/\$\('#([\w-]+)'\)/g)].map(m => m[1]))].filter(i => !idsHtml.has(i) && !idsMadeByJs.has(i));
const handlerLess = [...adminHtml.matchAll(/<button[^>]*\bid="([\w-]+)"/g)].map(m => m[1]).filter(i => !new RegExp(`#${i}\\b|getElementById\\(['"]${i}['"]\\)|['"]${i}['"]`).test(adminJs));

let bad = 0;
const show = (t, a) => { console.log(`${a.length ? 'FAIL' : 'PASS'}  ${t}${a.length ? ':\n   - ' + a.join('\n   - ') : ''}`); if (a.length) bad++; };
show('Every frontend API call has a matching backend route', missing);
show('Every data-action button has a handler', deadActions);
show('Every admin $("#id") exists in admin.html', missingIds);
show('Every admin button id is used by admin JS', handlerLess);
process.exit(bad ? 1 : 0);

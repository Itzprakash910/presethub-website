#!/usr/bin/env node
/**
 * Static security checks for PresetHub. Run: npm run security:check   (also runs in CI).
 * It reads the source only (no database, no network). Exit code 1 = a check failed.
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');
const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok: !!ok, detail });

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.git', 'backups', 'uploads'].includes(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}
const rel = p => path.relative(root, p).replace(/\\/g, '/');
const files = walk(root);
const textFiles = files.filter(f => /\.(js|json|html|md|yaml|yml|txt|css)$/i.test(f) && !/package-lock\.json$/.test(f));

// 1. Secrets must not be committed.
const SECRET_PATTERNS = [
  [/cfsk_[A-Za-z0-9_]{10,}/, 'Cashfree secret key'],
  [/mongodb(\+srv)?:\/\/[^\s:@/<]+:[^\s@<]{4,}@/, 'MongoDB URI with password'],
  [/-----BEGIN (RSA |EC )?PRIVATE KEY-----/, 'private key'],
  [/\b\d{8,10}:[A-Za-z0-9_-]{35}\b/, 'Telegram bot token'],
  [/\bre_[A-Za-z0-9]{20,}\b/, 'Resend API key'],
  [/\b[a-f0-9]{64}\b(?=['"]\s*[,;)])/, '64-hex value in code (possible PAYOUT_ENC_KEY)']
];
const hits = [];
for (const f of textFiles) {
  if (/security-check\.js$/.test(f)) continue;
  const s = fs.readFileSync(f, 'utf8');
  for (const [re, label] of SECRET_PATTERNS) if (re.test(s)) hits.push(`${rel(f)}: ${label}`);
}
check('No secrets committed', hits.length === 0, hits.join('; '));

// 2. .env files are ignored.
const gi = read('.gitignore');
check('.env is git-ignored', /^\.env$/m.test(gi) || /backend\/\.env/.test(gi));
check('No .env file in the project', !files.some(f => /(^|\/)\.env$/.test(rel(f))));

// 3. JWT usage pins the algorithm.
const jsFiles = files.filter(f => f.endsWith('.js') && rel(f).startsWith('backend/'));
const jwtBad = [];
// Returns the full text of each jwt.<fn>( ... ) call by matching parentheses.
function jwtCalls(src, fn) {
  const out = [];
  let i = 0;
  while ((i = src.indexOf(`jwt.${fn}(`, i)) !== -1) {
    let depth = 0, j = i + `jwt.${fn}`.length;
    for (; j < src.length; j++) {
      if (src[j] === '(') depth++;
      else if (src[j] === ')' && --depth === 0) break;
    }
    out.push(src.slice(i, j + 1));
    i = j;
  }
  return out;
}
for (const f of jsFiles) {
  const s = fs.readFileSync(f, 'utf8');
  for (const c of jwtCalls(s, 'verify')) if (!/algorithms/.test(c)) jwtBad.push(rel(f) + ' (verify)');
  for (const c of jwtCalls(s, 'sign')) if (!/algorithm\b/.test(c)) jwtBad.push(rel(f) + ' (sign)');
}
check('JWT verify/sign pin HS256', jwtBad.length === 0, jwtBad.join(', '));

// 4. Auth cookie flags.
const authRoute = read('backend/routes/auth.js');
check('Auth cookie is httpOnly + sameSite + secure(prod)', /httpOnly:\s*true/.test(authRoute) && /sameSite:\s*'(lax|strict)'/.test(authRoute) && /secure:\s*process\.env\.NODE_ENV === 'production'/.test(authRoute));

// 5. CSP: no inline/eval scripts.
const server = read('backend/server.js');
const scriptSrc = (server.match(/scriptSrc:\s*\[([\s\S]*?)\]/) || [])[1] || '';
check('CSP is strict: per-request nonce with strict-dynamic (the AdSense-supported form)', /'nonce-\$\{res\.locals\.cspNonce\}'/.test(server) && /'strict-dynamic'/.test(server));
check('CSP blocks plugins and framing (objectSrc none, frameAncestors)', /objectSrc:\s*\["'none'"\]/.test(server) && /frameAncestors/.test(server));
check('x-powered-by disabled', /app\.disable\('x-powered-by'\)/.test(server));
check('Redirects do not trust the raw Host header', !/redirect\(301, `https:\/\/\$\{req\.headers\.host\}/.test(server));

// 6. Admin router is guarded.
const admin = read('backend/routes/admin.js');
check('Admin router requires auth + admin role', /router\.use\(auth,\s*isAdmin\)/.test(admin));
const authMiddleware = read('backend/middleware/auth.js');
check('Missing or invalid admin roles do not default to Super Admin', /adminRole:\s*adminRoleFor\(user\)/.test(authMiddleware) && /ROLES\.includes\(user\.adminRole\)/.test(read('backend/utils/permissions.js')) && !/user\.adminRole\s*\|\|\s*'super'/.test(authMiddleware));
check('Admin CLI explicitly grants Super Admin to new bootstrap accounts', /role:\s*'admin',\s*adminRole:\s*'super'/.test(read('backend/create-admin.js')));
const adminBootstrap = read('backend/server.js');
check('Startup never promotes an existing account to admin', !/else if \(existing\.role !== 'admin'\)[\s\S]{0,220}existing\.role = 'admin'/.test(adminBootstrap));
check('Startup does not create or modify admin accounts', /Intentionally no startup account creation or privilege escalation/.test(adminBootstrap) && !/User\.(create|findOneAndUpdate|updateOne)\s*\(/.test(adminBootstrap));

// 7. Service worker caches public API data only.
const sw = read('frontend/sw.js');
check('Service worker uses an allowlist for cached API data', /PUBLIC_API_PREFIXES/.test(sw) && !/'\/api\/(creator|admin|auth|payments|users\/me)/.test((sw.match(/PUBLIC_API_PREFIXES = \[[^\]]*\]/) || [''])[0]));

// 8. security.txt is valid and not expired.
const st = read('frontend/security.txt');
const exp = (st.match(/^Expires:\s*(.+)$/m) || [])[1];
check('security.txt has a future Expires date', exp && new Date(exp) > new Date(), exp ? `Expires ${exp}` : 'missing Expires');

// 9. Unauthenticated write routes must be on the known-public list.
const PUBLIC_WRITES = new Set([
  'auth.js POST /signup', 'auth.js POST /signup/verify', 'auth.js POST /login/verify', 'auth.js POST /otp/resend', 'auth.js POST /login', 'auth.js POST /logout', 'auth.js POST /forgot-password', 'auth.js POST /request-reset', 'auth.js POST /reset-password', 'auth.js POST /reset-password/otp',
  'auth.js POST /verify-email', 'razorpay.js POST /webhook', 'razorpay.js POST /payout-webhook', 'payments.js POST /webhook', 'presets.js POST /:id/download', 'presets.js POST /:id/view', 'presets.js POST /:id/ad-impression', 'presets.js POST /:id/share',
  'texts.js POST /:id/view', 'texts.js POST /:id/copy', 'texts.js POST /:id/share',
  'ads.js POST /:id/click', 'features.js POST /track', 'tracking.js POST /', 'legal.js POST /consent', 'visitors.js POST /'
]);
const open = [];
for (const f of files.filter(f => /backend\/routes\/[^/]+\.js$/.test(rel(f)) && !/admin\.js$/.test(f))) {
  const name = path.basename(f);
  for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
    const m = line.match(/router\.(post|put|delete|patch)\(\s*'([^']+)'(.*)/);
    if (!m) continue;
    if (/\b(auth|authenticate|isAdmin|authorize)\b/.test(m[3])) continue;
    const key = `${name} ${m[1].toUpperCase()} ${m[2]}`;
    if (!PUBLIC_WRITES.has(key)) open.push(key);
  }
}
check('Every write route requires login (or is a known public endpoint)', open.length === 0, open.join('; '));

// 10. Dangerous APIs.
const danger = [];
for (const f of jsFiles) {
  const s = fs.readFileSync(f, 'utf8');
  if (/\beval\(|new Function\(|child_process/.test(s) && !/security-check\.js$/.test(f)) danger.push(rel(f));
}
check('No eval / new Function / child_process in backend', danger.length === 0, danger.join(', '));

// 11. v3.25.5 hardening must stay in place (so a later edit cannot silently remove it).
{
  const srv = fs.readFileSync(path.join(root, 'backend', 'server.js'), 'utf8');
  const auth = fs.readFileSync(path.join(root, 'backend', 'routes', 'auth.js'), 'utf8');
  check('Rate limiters use the shared MongoDB store (no plain express-rate-limit in routes/server)',
    !jsFiles.filter(f => !/rateLimit\.js$|security-check\.js$|selftest/.test(f)).some(f => /require\('express-rate-limit'\)/.test(fs.readFileSync(f, 'utf8'))));
  check('Process-level crash handlers are installed', /unhandledRejection/.test(srv) && /uncaughtException/.test(srv));
  const captcha = read('backend/utils/captcha.js');
  check('Public forms have bot protection (honeypot + production CAPTCHA fails closed)',
    /honeypot\(/.test(auth) && /requireCaptcha/.test(auth) && /NODE_ENV !== 'production'\) return next\(\)/.test(captcha) && /CAPTCHA_UNAVAILABLE/.test(captcha));
  check('Weak/common passwords are rejected', /isCommonPassword/.test(auth));
  check('CSP violations are reported to /api/csp-report', /reportUri/.test(srv) && /\/api\/csp-report/.test(srv));
  check('Admin API has the optional IP allowlist middleware', /middleware\/adminIp/.test(srv));
  check('HTTP server has slow-client timeouts', /headersTimeout/.test(srv) && /requestTimeout/.test(srv));
  check('SECURITY.md, security.txt and dependabot config exist',
    fs.existsSync(path.join(root, 'SECURITY.md')) && fs.existsSync(path.join(root, 'frontend', 'security.txt')) && fs.existsSync(path.join(root, '.github', 'dependabot.yml')));
}

// 11. Privacy and compliance (India: DPDP Act 2023 / Rules 2025, e-commerce rules).
const htmlFiles = files.filter(f => /frontend\/[^/]+\.html$/.test(rel(f)));
const placeholders = [];
const missingHomeLinks = [];
const duplicatePresetFooterLinks = [];
const compactFooterIssues = [];
for (const f of htmlFiles) {
  const t = fs.readFileSync(f, 'utf8');
  if (/\[(Name|Your|Postal|postal|Address|Registered|Legal|Business|designated)[^\]]{0,60}\]/.test(t)) placeholders.push(rel(f));
  if (!['index.html', 'googlebd85aa1dfde78f37.html'].includes(path.basename(f)) && !/href="\/(?:["#])/.test(t)) missingHomeLinks.push(rel(f));
  const footer = (t.match(/<footer class="site-footer(?: compact-footer)?">([\s\S]*?)<\/footer>/) || [])[1] || '';
  const completeFooter = t.match(/<footer class="site-footer(?: compact-footer)?">[\s\S]*?<\/footer>/);
  if ((footer.match(/href="\/presets\/"/g) || []).length > 1 || /href="\/#presets"/.test(footer)) duplicatePresetFooterLinks.push(rel(f));
  if (path.basename(f) !== 'index.html' && completeFooter) {
    const links = completeFooter[0].match(/<a\b/g) || [];
    if (!completeFooter[0].includes('compact-footer') || links.length > 10 || !['/privacy.html', '/terms.html', '/.well-known/security.txt'].every(href => completeFooter[0].includes(`href="${href}"`))) compactFooterIssues.push(rel(f));
  }
}
check('No unfilled [placeholders] on legal pages', placeholders.length === 0, placeholders.join(', '));
check('Every content page has a home link', missingHomeLinks.length === 0, missingHomeLinks.join(', '));
check('Footer has no duplicate All Presets links', duplicatePresetFooterLinks.length === 0, duplicatePresetFooterLinks.join(', '));
check('Non-home static pages use compact legal footers', compactFooterIssues.length === 0, compactFooterIssues.join(', '));
const sharedFooter = require('../seo/footer').SITE_FOOTER;
check('Server-rendered pages use the compact legal footer', sharedFooter.includes('compact-footer') && ['/privacy.html', '/terms.html', '/.well-known/security.txt'].every(href => sharedFooter.includes(`href="${href}"`)));
check('Signup legal links stay in the current tab', !/href="\/(?:terms|privacy)\.html" target="_blank"/.test(read('frontend/app.js')));
const inlineTrackers = htmlFiles.filter(f => /googletagmanager\.com|connect\.facebook\.net/.test(fs.readFileSync(f, 'utf8'))).map(rel);
check('No analytics/ad script is hard-coded in HTML (they load only after consent)', inlineTrackers.length === 0, inlineTrackers.join(', '));
const cc = read('frontend/cookie-consent.js'), tr = read('frontend/tracking.js');
check('Cookie banner offers Reject, Customize and per-purpose choices', /data-cookie="reject"/.test(cc) && /data-cookie="customize"/.test(cc) && ['analytics', 'ads', 'marketing'].every(k => cc.includes(`'${k}'`)));
check('Trackers wait for the matching consent (GA=analytics, Pixel=marketing)', /c\.analytics && GA_OK/.test(tr) && /c\.marketing && PX_OK/.test(tr));
check('Consent choices are recorded on the server', /\/api\/legal\/consent/.test(cc) && /router\.post\('\/consent'/.test(read('backend/routes/legal.js')));
const val = read('backend/utils/validators.js');
check('E-mail one-time codes: crypto-random, HMAC-hashed, expiring, attempt-limited', (() => { try { const o = read('backend/utils/emailOtp.js'); return /crypto\.randomInt/.test(o) && /createHmac/.test(o) && /timingSafeEqual/.test(o) && /MAX_ATTEMPTS/.test(o) && !/Math\.random/.test(o) && /expireAfterSeconds/.test(read('backend/models/index.js')); } catch (_) { return false; } })());
check('Share/short codes use crypto-random (not Math.random)', !/Math\.random/.test(read('backend/routes/share.js')));
check('Signup requires Terms/Privacy acceptance and 18+ confirmation, and stores the record', /acceptTerms/.test(val) && /ageConfirmed/.test(val) && /consent:\s*\{\s*termsVersion/.test(authRoute));
const priv = read('frontend/privacy.html');
const claimsMfa = /two-step|two-factor|2fa/i.test(priv);
check('Privacy Policy does not claim admin two-step unless it is implemented', !claimsMfa || (/MFA_REQUIRED/.test(authRoute) && fs.existsSync(path.join(root, 'backend/utils/totp.js'))));
check('Account deletion keeps order records the policy says are retained', !/Order\.deleteMany/.test(authRoute));
check('Database backups are encrypted', /backupCrypto/.test(read('backend/backup.js')));
check('Bot does not store a profile for visitors who have not linked an account', !/User\.create\(/.test(read('backend/bot.js')));
// Every documented environment variable must be used by the code (catches settings that do nothing).
const envKeys = read('backend/.env.example').split('\n').map(l => (l.match(/^([A-Z][A-Z0-9_]+)=/) || [])[1]).filter(Boolean);
const allSrc = jsFiles.map(f => fs.readFileSync(f, 'utf8')).join('\n');
const deadEnv = envKeys.filter(k => !['NODE_VERSION'].includes(k) && !allSrc.includes(k));
check('Every variable in .env.example is used by the code', deadEnv.length === 0, deadEnv.join(', '));
const legalMissing = (read('backend/.env.example').match(/^(LEGAL_ENTITY_NAME|LEGAL_ADDRESS|GRIEVANCE_OFFICER_NAME)=/gm) || []).length === 3;
check('Legal detail variables are documented in .env.example', legalMissing);

// 12. QR codes are generated locally (no share link is sent to a third-party QR service).
const frontJs = files.filter(f => /frontend\/[^/]+\.js$/.test(rel(f)));
const qrLeak = frontJs.filter(f => /quickchart\.io|api\.qrserver\.com|chart\.googleapis\.com\/chart|qr-code-generator\.com/i.test(fs.readFileSync(f, 'utf8'))).map(rel);
check('QR codes come from the local encoder (qr.js), not a third-party service', qrLeak.length === 0 && /PresetHubQR/.test(read('frontend/share-card.js')), qrLeak.join(', '));
check('Short link opens the full website with the preset (?preset=) and counts QR scans', /\?preset=\$\{preset\._id\}/.test(read('backend/server.js')) && /source: req\.query\.src === 'qr'/.test(read('backend/server.js')) && /get\('preset'\)/.test(read('frontend/app.js')));

// v3.26 additions: admin 2FA gate, idle lock, payment wording, FAQ schema, code scanning
check('Admin API can require two-step verification (ADMIN_REQUIRE_2FA)', /ADMIN_REQUIRE_2FA/.test(read('backend/routes/admin.js')) && /ADMIN_REQUIRE_2FA/.test(read('render.yaml')));
check('Admin panel locks itself after 15 minutes idle', /idleLock/.test(read('frontend/admin.js')));
check('Legal/FAQ pages do not name a payment gateway the site may not use', !/YOUPI PG/.test(read('frontend/terms.html') + read('frontend/faq.html') + read('frontend/download-guide.html')));
check('FAQ page has FAQPage structured data', /"@type":"FAQPage"/.test(read('frontend/faq.html')));
check('CodeQL code scanning workflow exists', fs.existsSync(path.join(root, '.github', 'workflows', 'codeql.yml')));

// v3.26: website must not expose code, secrets or hidden files
{
  const srv = read('backend/server.js');
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
  const files = walk(path.join(root, 'frontend')).map(f => path.relative(path.join(root, 'frontend'), f));
  const risky = files.filter(f => /(^|\/)\.|\.(env|map|bak|old|orig|swp|sql|zip|tar|gz|pem|key|log|yml|yaml)$|(^|\/)(package(-lock)?\.json|node_modules|\.git)/i.test(f));
  check('Public folder (frontend/) has no .env, hidden files, source maps, backups, keys or package files', risky.length === 0);
  check('Static server denies dotfiles and /uploads is closed', /dotfiles:\s*'deny'/.test(srv) && /app\.use\('\/uploads'/.test(srv));
  check('Only the frontend folder is served (never the project root or backend)', /express\.static\(frontendRoot/.test(srv) && !/express\.static\(\s*(__dirname|path\.join\(__dirname,\s*'\.\.'\s*\))\s*[,)]/.test(srv));
  check('Admin and API responses are not cached by the browser', /no-store/.test(srv));
  check('Mail goes through one shared sender (Gmail or Resend), with alphanumeric codes', fs.existsSync(path.join(root, 'backend', 'utils', 'mailer.js')) && /CODE_CHARS/.test(read('backend/utils/emailOtp.js')));
  check('Placeholder admin e-mails are refused and reported', /Placeholder ADMIN account exists/.test(srv) && /placeholder address/.test(srv));
  check('Admin-API probing and access-denied bursts raise Gmail/Telegram alerts', /Non-admin user tried to open the ADMIN API/.test(read('backend/routes/admin.js')) && /Many access-denied answers/.test(srv));
}

// v3.26 admin control additions
check('Admin site controls (maintenance, IP block, sign-out-all) are Super Admin only', /\/controls/.test(read('backend/utils/permissions.js')) && /controls\/logout-all/.test(read('backend/routes/admin.js')));
check('Hidden admin URL option (ADMIN_PATH) exists', /ADMIN_PATH/.test(read('backend/server.js')) && /ADMIN_PATH/.test(read('backend/.env.example')));
check('.env.example documents the new keys (GMAIL_*, ADMIN_PATH, IP_BLOCK)', ['GMAIL_USER', 'GMAIL_APP_PASSWORD', 'ADMIN_PATH', 'IP_BLOCK'].every(k => read('backend/.env.example').includes(k)));

// v3.26.2 fixes from Search Console / PageSpeed / ads testing
{
  const srv2 = read('backend/server.js');
  const sw = read('frontend/sw.js');
  const appJs = read('frontend/app.js');
  check('Public pages register the service worker without forced reloads',
    /sw-register\.js/.test(srv2) && /sw-register\.js/.test(srv2.match(/function commonSeoHead[\s\S]*?\n}/)?.[0] || '') && !/ph-sw-refreshed/.test(appJs));
  check('Page navigation uses cache-first display with background refresh',
    /e\.request\.mode === 'navigate'/.test(sw) && /staleWhileRevalidate\(e\.request, STATIC_CACHE, e\)/.test(sw));
  check('Service worker never falls through to caching non-public API responses',
    /u\.pathname\.startsWith\('\/api\/'\)\) return/.test(sw) && /private\|no-store/.test(sw));
  const pp = (srv2.match(/Permissions-Policy',\s*'([^']*)'/) || [])[1] || '';
  check('Permissions-Policy only uses features every browser/Googlebot recognises (no bluetooth / interest-cohort)', pp.length > 0 && !/bluetooth|interest-cohort/.test(pp));
  check('robots.txt lets Google read the public ads feed and presets API (needed to render the home page)', /Allow: \/api\/ads\/feed/.test(srv2) && /Allow: \/api\/ads\/feed/.test(read('frontend/robots.txt')) && /Allow: \/api\/presets/.test(read('frontend/robots.txt')));
  const up = read('backend/middleware/upload.js');
  const lim = up.match(/uploadAdImage = multer\(\{[\s\S]*?fields:\s*(\d+),[\s\S]*?parts:\s*(\d+)/);
  check('Ad form (11 text fields + 1 image) fits the upload limits, so "Save ad" works', !!lim && Number(lim[1]) >= 15 && Number(lim[2]) >= 20);
  check('Upload memory is bounded per request and concurrent upload count', /boundedMemoryStorage\(BULK_UPLOAD_MAX_BYTES\)/.test(up) && /MAX_CONCURRENT_UPLOADS\s*=\s*1/.test(up) && !/storage:\s*multer\.memoryStorage\(\)/.test(up));
  check('Preset upload validation errors are returned as client errors', /code === 'INVALID_UPLOAD'/.test(read('backend/routes/presets.js')) && /LIMIT_TOTAL_SIZE/.test(read('backend/utils/errorHandler.js')));
  check('Avatars are served as small WebP thumbnails (no 3 MB originals)', (read('frontend/app.js').match(/thumbUrl\((?:src|u\.avatar), 320\)/g) || []).length >= 2 && /w=320/.test(read('frontend/creator.js')));
  check('/index.html redirects to / (one canonical home URL)', /req\.path === '\/index\.html'/.test(srv2));
  check('Admin Users table shows all columns and has a Manage window (role, Pro, block, delete)', /users-wide/.test(read('frontend/admin.js')) && /umRole/.test(read('frontend/admin-users.js')) && /umPro|data-um-pro/.test(read('frontend/admin-users.js')));
  check('Telegram bot admin writes (block, approve, reject, support status) go through requireAdminWrite (web-only when 2FA is required)', (read('backend/bot.js').match(/requireAdminWrite\(ctx\)/g) || []).length >= 6 && /ADMIN_REQUIRE_2FA/.test(read('backend/bot.js')) && /mfaEnabled/.test(read('backend/bot.js')));
  check('CSP allows the Razorpay checkout frame and API calls (frame-src and connect-src, both policy blocks)', (read('backend/server.js').match(/"https:\/\/\*\.razorpay\.com"/g) || []).length >= 2 && /frameSrc:\s*\[/.test(read('backend/server.js')));
}

// Report
let failed = 0;
for (const r of results) {
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok || !r.detail ? '' : '\n      -> ' + r.detail}`);
  if (!r.ok) failed++;
}
console.log(`\n${results.length - failed}/${results.length} checks passed.`);
process.exit(failed ? 1 : 0);

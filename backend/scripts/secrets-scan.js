'use strict';
/** Looks for secrets, keys, private IDs and personal contact details written directly in code (they belong in .env). Exit 1 on a finding. */
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', '..');
const SKIP = new Set(['node_modules', '.git']);
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => SKIP.has(e.name) ? [] : e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
const files = walk(root).filter(f => /\.(js|html|json|ya?ml|css|txt|xml|webmanifest|md|example)$/i.test(f) && !/package-lock|CHANGELOG|\/docs\/|SECURITY\.md|secrets-scan\.js|selftest|security-check/.test(f));
const rules = [
  ['Private key block', /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],
  ['MongoDB URI with password', /mongodb(?:\+srv)?:\/\/[^\s:@'"<>]+:(?!ENCODED_PASSWORD|PASSWORD|USER|<)[^\s@'"<>]{3,}@/],
  ['Telegram bot token', /\b\d{8,10}:[A-Za-z0-9_-]{35}\b/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['Live secret key (Stripe/Razorpay style)', /\b(?:sk_live|rzp_live|rk_live)_[A-Za-z0-9]{10,}/],
  ['Resend API key', /\bre_[A-Za-z0-9]{20,}\b/],
  ['AWS access key', /\bAKIA[0-9A-Z]{16}\b/],
  ['Hard-coded Bearer token', /Bearer\s+[A-Za-z0-9._-]{30,}/],
  ['Long hex secret assigned in code', /(?:secret|password|token|apikey|api_key)\s*[:=]\s*['"][0-9a-f]{40,}['"]/i],
  ['Personal Gmail written in code', /[A-Za-z0-9._%+-]+@gmail\.com/]
];
let bad = 0;
for (const f of files) {
  const rel = path.relative(root, f).replace(/\\/g, '/');
  const lines = fs.readFileSync(f, 'utf8').split('\n');
  lines.forEach((l, i) => {
    for (const [name, re] of rules) {
      if (re.test(l) && !/aapka|your-|example|placeholder|noreply|@gmail\.com\s*(?:$|[`'"])?.*(?:#|\/\/).*placeholder/i.test(l)) {
        console.log(`FOUND  ${name}\n       ${rel}:${i + 1}  ${l.trim().slice(0, 100)}`); bad++;
      }
    }
  });
}
console.log(bad ? `\n${bad} possible secret(s). Move them to .env.` : `Scanned ${files.length} files: no secrets or personal details written in code.`);
process.exit(bad ? 1 : 0);

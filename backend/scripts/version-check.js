'use strict';
// Every cache-busting version tag (?v=X.Y.Z) in the frontend and the server must match backend/package.json.
// Before this check, the number was edited by hand in 20+ files and could drift.
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '../..');
const version = require('../package.json').version;
const rootVersion = (() => { try { return require(path.join(root, 'package.json')).version; } catch (_) { return null; } })();

const files = fs.readdirSync(path.join(root, 'frontend')).filter(f => /\.html$/.test(f)).map(f => path.join(root, 'frontend', f));
files.push(path.join(__dirname, '../server.js'));
let fail = 0;
const seen = new Map();
for (const f of files) {
  const src = fs.readFileSync(f, 'utf8');
  for (const m of src.matchAll(/\?v=(\d+\.\d+\.\d+)/g)) {
    const rel = path.relative(root, f);
    seen.set(m[1], (seen.get(m[1]) || 0) + 1);
    if (m[1] !== version) { fail++; console.log('FAIL', rel, 'has ?v=' + m[1], 'but the version is', version); }
  }
}
if (rootVersion && rootVersion !== version) { fail++; console.log('FAIL root package.json version', rootVersion, '!= backend', version); }
console.log('version tags found:', [...seen.entries()].map(([v, n]) => v + ' x' + n).join(', ') || 'none');
console.log(fail ? `\n${fail} version mismatch(es)` : `\nAll version tags match ${version}.`);
process.exit(fail ? 1 : 0);

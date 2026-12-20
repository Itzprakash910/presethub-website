#!/usr/bin/env node
'use strict';
// Usage: node backend/scripts/bump-version.js NEW_VERSION [--dry-run]
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '../..');
const args = process.argv.slice(2);
const dry = args.includes('--dry-run');
const versions = args.filter(a => a !== '--dry-run');
if (versions.length !== 1 || !/^\d+\.\d+\.\d+$/.test(versions[0])) {
  console.error('Usage: node backend/scripts/bump-version.js NEW_VERSION [--dry-run]');
  process.exit(1);
}
const version = versions[0];
const changes = [];
function plan(rel, transform) {
  const file = path.join(root, rel);
  const before = fs.readFileSync(file, 'utf8');
  const after = transform(before);
  if (after !== before) changes.push({ file, rel, after });
}
for (const rel of ['package.json', 'backend/package.json']) {
  plan(rel, s => s.replace(/("version"\s*:\s*")\d+\.\d+\.\d+(")/, `$1${version}$2`));
}
// Keep the backend lockfile's root package version aligned, without touching dependencies.
if (fs.existsSync(path.join(root, 'backend/package-lock.json'))) {
  plan('backend/package-lock.json', s => {
    const lock = JSON.parse(s);
    lock.version = version;
    if (lock.packages && lock.packages['']) lock.packages[''].version = version;
    return JSON.stringify(lock, null, 2) + '\n';
  });
}
const html = fs.readdirSync(path.join(root, 'frontend')).filter(f => f.endsWith('.html')).map(f => 'frontend/' + f);
for (const rel of [...html, 'backend/server.js']) {
  plan(rel, s => s.replace(/\?v=\d+\.\d+\.\d+/g, '?v=' + version));
}
if (require(path.join(root, 'backend/package.json')).version !== version) {
  plan('CHANGELOG.md', s => s.replace(/^# Changelog\s*\n/, '# Changelog\n\n## ' + version + ' — Changes\n\n- TODO\n'));
}
for (const c of changes) console.log((dry ? 'Would update ' : 'Updating ') + c.rel);
if (!dry) {
  for (const c of changes) fs.writeFileSync(c.file, c.after);
  console.log('Run: cd backend && npm run version:check');
}

'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const root = path.resolve(__dirname, '../..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'presethub-version-'));
try {
  for (const rel of ['package.json', 'backend/package.json', 'backend/package-lock.json', 'backend/server.js', 'backend/scripts/bump-version.js', 'backend/scripts/version-check.js', 'CHANGELOG.md']) {
    const dest = path.join(tmp, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(root, rel), dest);
  }
  fs.mkdirSync(path.join(tmp, 'frontend'));
  fs.writeFileSync(path.join(tmp, 'frontend', 'sample.html'), '<script src="app.js?v=3.26.2"></script>');
  const files = ['package.json', 'backend/package.json', 'backend/package-lock.json', 'backend/server.js', 'frontend/sample.html', 'CHANGELOG.md'];
  const before = files.map(f => fs.readFileSync(path.join(tmp, f), 'utf8'));
  cp.execFileSync(process.execPath, [path.join(tmp, 'backend/scripts/bump-version.js'), '9.8.7', '--dry-run']);
  files.forEach((f, i) => {
    if (fs.readFileSync(path.join(tmp, f), 'utf8') !== before[i]) throw new Error('Dry run modified ' + f);
  });
  cp.execFileSync(process.execPath, [path.join(tmp, 'backend/scripts/bump-version.js'), '9.8.7']);
  cp.execFileSync(process.execPath, [path.join(tmp, 'backend/scripts/version-check.js')]);
  console.log('Version bump and dry-run checks passed.');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

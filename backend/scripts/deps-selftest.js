'use strict';
// Self-test for the dependency upgrades: real packages, no database, no network, no real e-mail.
// mongoose 9 (models compile, GridFS API present), nodemailer 10 (JSON transport), sharp 0.35 (real resize),
// built-in UUID v4, and the bounded-collection eviction that replaced the clear-everything calls.
const assert = require('assert');
let fail = 0;
const check = async (name, fn) => {
  try { await fn(); console.log('PASS ', name); }
  catch (e) { fail++; console.log('FAIL ', name, '-', e.message); }
};

(async () => {
  await check('mongoose 9 is installed', () => {
    assert.ok(require('mongoose').version.startsWith('9.'), 'mongoose ' + require('mongoose').version);
  });
  await check('the app models compile against mongoose 9 (no database needed)', async () => {
    const { User, Preset, Order } = require('../models');
    const u = new User({ email: 'a@example.com', name: 'A', username: 'a', password: 'x', role: 'user' });
    await u.validate();
    assert.ok(Preset && Order, 'Preset and Order models exist');
  });
  await check('mongoose APIs used by server.js still exist', () => {
    const mongoose = require('mongoose');
    assert.strictEqual(typeof mongoose.mongo.GridFSBucket, 'function');
    assert.strictEqual(typeof mongoose.mongo.ObjectId, 'function');
    assert.ok(mongoose.isValidObjectId('a'.repeat(24)));
    assert.strictEqual(mongoose.connection.readyState, 0);
  });
  await check('nodemailer 10 builds and sends a message through the JSON transport (no network)', async () => {
    const nodemailer = require('nodemailer');
    assert.strictEqual(typeof nodemailer.createTransport, 'function');
    const t = nodemailer.createTransport({ jsonTransport: true });
    const info = await t.sendMail({ from: 'PresetHub <noreply@example.com>', to: 'b@example.com', subject: 'Hello', text: 'Hi' });
    assert.strictEqual(JSON.parse(info.message).subject, 'Hello');
  });
  await check('mailer.js still uses only the nodemailer API it can rely on', () => {
    const src = require('fs').readFileSync(require('path').join(__dirname, '../utils/mailer.js'), 'utf8');
    assert.ok(/createTransport\(/.test(src), 'mailer.js should call createTransport');
  });
  await check('sharp 0.35 resizes a real image to WebP (the path used for avatars and previews)', async () => {
    const sharp = require('sharp');
    const png = await sharp({ create: { width: 800, height: 600, channels: 3, background: { r: 200, g: 80, b: 40 } } }).png().toBuffer();
    const out = await sharp(png).resize(160, 120, { fit: 'inside' }).webp({ quality: 80 }).toBuffer();
    const meta = await sharp(out).metadata();
    assert.strictEqual(meta.format, 'webp');
    assert.ok(meta.width <= 160 && meta.height <= 120, 'resized to ' + meta.width + 'x' + meta.height);
  });
  await check('uuid package is gone; built-in randomUUID gives UUID v4 strings', () => {
    const fs = require('fs'), path = require('path');
    const pkg = require('../package.json');
    assert.ok(!(pkg.dependencies || {}).uuid, 'uuid should be removed from dependencies');
    const uuidv4 = () => require('crypto').randomUUID();
    assert.match(uuidv4(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    for (const f of ['routes/users.js', 'routes/presets.js']) {
      assert.ok(!/require\('uuid'\)/.test(fs.readFileSync(path.join(__dirname, '..', f), 'utf8')), f + ' still requires uuid');
    }
  });
  await check('trimOldest drops the oldest entries and keeps the newest', () => {
    const { trimOldest } = require('../utils/boundedMap');
    const m = new Map(); for (let i = 0; i < 10; i++) m.set('k' + i, i);
    assert.strictEqual(trimOldest(m, 10), 0, 'at the limit nothing is removed');
    m.set('k10', 10);
    const removed = trimOldest(m, 10, 6);
    assert.strictEqual(m.size, 6);
    assert.ok(!m.has('k0') && m.has('k10') && m.has('k5'), 'oldest removed, newest kept');
    assert.strictEqual(removed, 5);
  });
  await check('trimOldest also works for Sets (knownVisitors)', () => {
    const { trimOldest } = require('../utils/boundedMap');
    const s = new Set(); for (let i = 0; i < 12; i++) s.add(i);
    trimOldest(s, 10, 5);
    assert.strictEqual(s.size, 5);
    assert.ok(s.has(11) && !s.has(0));
  });

  console.log(fail ? `\n${fail} check(s) FAILED` : '\nAll dependency checks passed.');
  process.exit(fail ? 1 : 0);
})();

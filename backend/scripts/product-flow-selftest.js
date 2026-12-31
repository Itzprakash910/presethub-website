'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { extractMentionUsernames } = require('../utils/mentions');
const { canDownloadPreset } = require('../utils/presetAccess');
const { createRequester, retryAfterMs } = require('../../frontend/request-utils');

const root = path.join(__dirname, '..', '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const response = (status, retryAfter = null) => ({
  status,
  headers: { get: name => name.toLowerCase() === 'retry-after' ? retryAfter : null },
  clone() { return response(this.status, retryAfter); }
});

async function run() {
  assert.deepStrictEqual(
    extractMentionUsernames('Hello @Alice, (@alice) and @Bob_2. mail@company.com @xy @bad-name'),
    ['alice', 'bob_2']
  );
  const paid = { price: 10, authorId: 'creator-id' };
  assert.strictEqual(canDownloadPreset({ preset: paid }), false, 'anonymous visitors cannot access paid bytes');
  assert.strictEqual(canDownloadPreset({ preset: paid, userId: 'buyer-id' }), false, 'unpaid users cannot access paid bytes');
  assert.strictEqual(canDownloadPreset({ preset: paid, userId: 'buyer-id', hasPaidOrder: true }), true);
  assert.strictEqual(canDownloadPreset({ preset: paid, userId: 'creator-id' }), true, 'owners can access their paid preset');
  assert.strictEqual(canDownloadPreset({ preset: paid, userId: 'admin-id', userRole: 'admin' }), true, 'admins can access paid presets');
  assert.strictEqual(canDownloadPreset({ preset: { price: 0, authorId: 'creator-id' } }), true, 'free downloads remain anonymous');
  assert.strictEqual(retryAfterMs('2'), 2000);
  assert.strictEqual(retryAfterMs('60'), 60000);
  assert.strictEqual(retryAfterMs('invalid'), null);

  let calls = 0;
  const concurrent = createRequester({ sleep: async () => {} });
  const send = () => concurrent.request('GET', '/same', async () => {
    calls++;
    await Promise.resolve();
    return response(200);
  });
  await Promise.all([send(), send(), send()]);
  assert.strictEqual(calls, 1, 'identical concurrent GETs share a request');

  const delays = [];
  let retries = 0;
  const retrying = createRequester({ sleep: async ms => { delays.push(ms); } });
  const recovered = await retrying.request('GET', '/retry', async () => (++retries === 1 ? response(503) : response(200)));
  assert.strictEqual(recovered.status, 200);
  assert.strictEqual(retries, 2);
  assert.deepStrictEqual(delays, [250]);

  delays.length = 0;
  retries = 0;
  const throttled = await retrying.request('GET', '/throttled', async () => (++retries === 1 ? response(429, '1') : response(200)));
  assert.strictEqual(throttled.status, 200);
  assert.deepStrictEqual(delays, [1000], '429 respects Retry-After');

  retries = 0;
  const longRetryAfter = await retrying.request('GET', '/long-retry-after', async () => {
    retries++;
    return response(429, '60');
  });
  assert.strictEqual(longRetryAfter.status, 429);
  assert.strictEqual(retries, 1, 'a Retry-After longer than the retry budget is not retried early');

  retries = 0;
  delays.length = 0;
  const networkRetrying = createRequester({ sleep: async ms => { delays.push(ms); } });
  const networkRecovered = await networkRetrying.request('GET', '/network', async () => {
    if (retries++ === 0) throw new TypeError('Failed to fetch');
    return response(200);
  });
  assert.strictEqual(networkRecovered.status, 200);
  assert.deepStrictEqual(delays, [250], 'transient network failures use bounded backoff');

  retries = 0;
  const notFound = await retrying.request('GET', '/missing', async () => {
    retries++;
    return response(404);
  });
  assert.strictEqual(notFound.status, 404);
  assert.strictEqual(retries, 1, 'non-transient HTTP errors are not retried');

  retries = 0;
  delays.length = 0;
  const writes = createRequester({ sleep: async () => { throw new Error('write must not retry'); } });
  const failedWrite = await writes.request('POST', '/write', async () => {
    retries++;
    return response(503);
  });
  assert.strictEqual(failedWrite.status, 503);
  assert.strictEqual(retries, 1, 'writes are never retried');

  retries = 0;
  const exhausted = await retrying.request('GET', '/exhausted', async () => {
    retries++;
    return response(503);
  });
  assert.strictEqual(exhausted.status, 503);
  assert.strictEqual(retries, 3, 'GET retries stop at the configured bound');
  assert.deepStrictEqual(delays, [250, 500]);

  const app = read('frontend/app.js');
  const index = read('frontend/index.html');
  const sw = read('frontend/sw.js');
  const users = read('backend/routes/users.js');
  const presets = read('backend/routes/presets.js');
  const texts = read('backend/routes/texts.js');
  const comments = read('backend/routes/comments.js');
  const notifications = read('backend/utils/notifications.js');
  const mentions = read('backend/utils/mentions.js');
  const server = read('backend/server.js');
  assert.ok(app.includes("followsViewer ? 'Follow back'"));
  assert.ok(app.includes('history.pushState') && app.includes("addEventListener('popstate'"));
  assert.ok(index.includes('/request-utils.js?v=3.26.8') && sw.includes('/request-utils.js?v=3.26.8'));
  assert.ok(users.includes('followsViewer:'));
  assert.ok(presets.includes("req.user.role !== 'admin'") && presets.includes("ticketUser.role !== 'admin'"));
  assert.ok((server.match(/canDownloadPreset\(/g) || []).length >= 2,
    'direct media streams use shared access checks for both storage backends');
  assert.ok(texts.includes('notifyMentions') && comments.includes('notifyMentions'));
  assert.ok(mentions.includes("String(user._id) !== String(authorId)"));
  assert.ok(notifications.includes('link: safeLink, read: false'));
  assert.ok(server.includes("app.get('/preset/:id/:slug?/") && server.includes("app.get(['/@:username', '/profile/:id/:slug?/']"));

  console.log('Product flow self-test passed');
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

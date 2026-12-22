const assert = require('assert');
const { EventEmitter } = require('events');
const { Readable } = require('stream');
const { boundedMemoryStorage, uploadConcurrency } = require('../middleware/upload');

function store(storage, req, chunks) {
  return new Promise(resolve => {
    storage._handleFile(req, { fieldname: 'files', stream: Readable.from(chunks) }, (err, file) => resolve({ err, file }));
  });
}

function response() {
  const res = new EventEmitter();
  res.code = 200;
  res.status = code => { res.code = code; return res; };
  res.json = body => { res.body = body; return res; };
  return res;
}

(async () => {
  let passed = 0;
  const test = (name, fn) => fn().then(() => { passed++; console.log(`PASS ${name}`); });
  const storage = boundedMemoryStorage(5);
  const req = {};
  const first = await store(storage, req, [Buffer.from('abc')]);
  assert.ifError(first.err);
  assert.strictEqual(first.file.buffer.toString(), 'abc');

  const overflow = await store(storage, req, [Buffer.from('def')]);
  assert.strictEqual(overflow.err.code, 'LIMIT_TOTAL_SIZE');
  console.log('PASS aggregate limit includes prior files in the same request');
  passed++;

  const independent = await store(storage, {}, [Buffer.from('12345')]);
  assert.ifError(independent.err);
  assert.strictEqual(independent.file.size, 5);
  console.log('PASS separate requests have independent aggregate limits');
  passed++;

  await test('upload concurrency returns 503 at capacity and releases on response completion', async () => {
    const firstRes = response(), rejectedRes = response();
    let continued = 0;
    uploadConcurrency({}, firstRes, () => continued++);
    uploadConcurrency({}, rejectedRes, () => continued++);
    assert.strictEqual(continued, 1);
    assert.strictEqual(rejectedRes.code, 503);
    firstRes.emit('finish');
    const nextRes = response();
    uploadConcurrency({}, nextRes, () => continued++);
    assert.strictEqual(continued, 2);
    nextRes.emit('finish');
  });

  console.log(`\n${passed} upload checks passed.`);
})().catch(err => {
  console.error(err);
  process.exitCode = 1;
});

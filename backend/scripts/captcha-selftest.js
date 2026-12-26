'use strict';

const captcha = require('../utils/captcha');
let fail = 0;
const ok = (condition, message) => {
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${message}`);
  if (!condition) fail++;
};

function invoke(body = {}) {
  const out = { next: false, status: 200 };
  const res = {
    status(code) { out.status = code; return this; },
    json(payload) { out.payload = payload; return this; }
  };
  return captcha.requireCaptcha({ body, ip: '127.0.0.1' }, res, () => { out.next = true; }).then(() => out);
}

(async () => {
  const original = {
    nodeEnv: process.env.NODE_ENV,
    siteKey: process.env.TURNSTILE_SITE_KEY,
    secretKey: process.env.TURNSTILE_SECRET_KEY,
    fetch: global.fetch
  };
  try {
    delete process.env.TURNSTILE_SITE_KEY;
    delete process.env.TURNSTILE_SECRET_KEY;
    process.env.NODE_ENV = 'development';
    ok((await invoke()).next, 'local development can run without Turnstile credentials');

    process.env.NODE_ENV = 'production';
    const unconfigured = await invoke();
    ok(unconfigured.status === 503 && unconfigured.payload.code === 'CAPTCHA_UNAVAILABLE', 'production fails closed when Turnstile is not configured');

    process.env.TURNSTILE_SITE_KEY = 'site-key';
    const incomplete = await invoke();
    ok(incomplete.status === 503, 'production fails closed when only one Turnstile key exists');

    process.env.TURNSTILE_SECRET_KEY = 'secret-key';
    ok(captcha.enabled() && captcha.siteKey() === 'site-key', 'both configured keys enable Turnstile');
    const missingToken = await invoke();
    ok(missingToken.status === 400 && missingToken.payload.code === 'CAPTCHA_REQUIRED', 'configured CAPTCHA requires a token');

    global.fetch = async (_url, options) => ({
      json: async () => new URLSearchParams(options.body).get('secret') === 'secret-key' ? { success: true } : { success: false }
    });
    ok((await invoke({ captchaToken: 'valid-token' })).next, 'server accepts a token only after provider verification');
  } finally {
    if (original.nodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = original.nodeEnv;
    if (original.siteKey === undefined) delete process.env.TURNSTILE_SITE_KEY; else process.env.TURNSTILE_SITE_KEY = original.siteKey;
    if (original.secretKey === undefined) delete process.env.TURNSTILE_SECRET_KEY; else process.env.TURNSTILE_SECRET_KEY = original.secretKey;
    global.fetch = original.fetch;
  }
  console.log(fail ? `\n${fail} CAPTCHA check(s) failed.` : '\nAll CAPTCHA checks passed.');
  process.exit(fail ? 1 : 0);
})().catch(error => {
  console.error(error);
  process.exit(1);
});

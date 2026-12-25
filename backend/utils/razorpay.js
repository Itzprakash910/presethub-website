// Razorpay REST client + signature checks. Keys come only from env vars, never from the browser.
const crypto = require('crypto');

const KEY_ID = String(process.env.RAZORPAY_KEY_ID || '').trim();
const KEY_SECRET = String(process.env.RAZORPAY_KEY_SECRET || '').trim();
const WEBHOOK_SECRET = String(process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();
const API = 'https://api.razorpay.com/v1';

const isConfigured = () => Boolean(KEY_ID && KEY_SECRET);

async function call(path, options = {}) {
  const res = await fetch(`${API}${path}`, {
    method: options.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Basic ' + Buffer.from(`${KEY_ID}:${KEY_SECRET}`).toString('base64')
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
    signal: AbortSignal.timeout(12000),
    redirect: 'error'
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(String(data?.error?.description || `Razorpay HTTP ${res.status}`).slice(0, 300));
    err.status = res.status;
    throw err;
  }
  return data;
}

const createOrder = ({ amountPaise, receipt, notes }) =>
  call('/orders', { method: 'POST', body: { amount: amountPaise, currency: 'INR', receipt, notes } });

const fetchOrderPayments = (razorpayOrderId) => call(`/orders/${encodeURIComponent(razorpayOrderId)}/payments`);

function safeEqualHex(a, b) {
  const x = Buffer.from(String(a || ''), 'utf8');
  const y = Buffer.from(String(b || ''), 'utf8');
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}

// Checkout callback: HMAC-SHA256("order_id|payment_id", key_secret) must equal razorpay_signature.
function verifyCheckoutSignature({ razorpay_order_id, razorpay_payment_id, razorpay_signature }) {
  if (!KEY_SECRET || !razorpay_order_id || !razorpay_payment_id || !razorpay_signature) return false;
  const expected = crypto.createHmac('sha256', KEY_SECRET).update(`${razorpay_order_id}|${razorpay_payment_id}`).digest('hex');
  return safeEqualHex(expected, razorpay_signature);
}

// Webhook: HMAC-SHA256(raw body, webhook secret) must equal X-Razorpay-Signature.
function verifyWebhookSignature(rawBody, signature) {
  if (!WEBHOOK_SECRET || !rawBody || !signature) return false;
  const expected = crypto.createHmac('sha256', WEBHOOK_SECRET).update(rawBody).digest('hex');
  return safeEqualHex(expected, signature);
}

module.exports = { isConfigured, KEY_ID, createOrder, fetchOrderPayments, verifyCheckoutSignature, verifyWebhookSignature };

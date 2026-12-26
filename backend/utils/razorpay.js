// Razorpay client (official SDK) + signature checks. Keys come only from env vars, never from the browser.
const crypto = require('crypto');
const Razorpay = require('razorpay');

const KEY_ID = String(process.env.RAZORPAY_KEY_ID || '').trim();
const KEY_SECRET = String(process.env.RAZORPAY_KEY_SECRET || '').trim();
const WEBHOOK_SECRET = String(process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();
const client = KEY_ID && KEY_SECRET ? new Razorpay({ key_id: KEY_ID, key_secret: KEY_SECRET }) : null;

const isConfigured = () => Boolean(client);

// Razorpay errors become plain Errors. Razorpay's HTTP status is kept as gatewayStatus, never reused as ours.
async function gatewayCall(fn) {
  if (!client) throw new Error('Razorpay keys are not configured');
  try {
    return await fn(client);
  } catch (e) {
    const err = new Error(String(e?.error?.description || e?.message || 'Razorpay request failed').slice(0, 300));
    err.gateway = true;
    err.gatewayStatus = Number(e?.statusCode) || 0;
    throw err;
  }
}

const createOrder = ({ amountPaise, receipt, notes }) =>
  gatewayCall(c => c.orders.create({ amount: amountPaise, currency: 'INR', receipt, notes }));

const fetchOrderPayments = razorpayOrderId => gatewayCall(c => c.orders.fetchPayments(razorpayOrderId));

function safeEqualHex(a, b) {
  const x = Buffer.from(String(a || ''), 'utf8');
  const y = Buffer.from(String(b || ''), 'utf8');
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}

// Checkout callback: HMAC-SHA256("order_id|payment_id", KEY_SECRET) must equal razorpay_signature.
function verifyCheckoutSignature({ razorpay_order_id, razorpay_payment_id, razorpay_signature }) {
  if (!KEY_SECRET || !razorpay_order_id || !razorpay_payment_id || !razorpay_signature) return false;
  const expected = crypto.createHmac('sha256', KEY_SECRET).update(`${razorpay_order_id}|${razorpay_payment_id}`).digest('hex');
  return safeEqualHex(expected, razorpay_signature);
}

// Webhook: HMAC-SHA256(raw body, WEBHOOK_SECRET) must equal X-Razorpay-Signature.
function verifyWebhookSignature(rawBody, signature) {
  if (!WEBHOOK_SECRET || !rawBody || !signature) return false;
  const expected = crypto.createHmac('sha256', WEBHOOK_SECRET).update(rawBody).digest('hex');
  return safeEqualHex(expected, signature);
}

module.exports = { isConfigured, KEY_ID, createOrder, fetchOrderPayments, verifyCheckoutSignature, verifyWebhookSignature };

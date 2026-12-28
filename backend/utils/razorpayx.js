const crypto = require('crypto');

const KEY_ID = String(process.env.RAZORPAYX_KEY_ID || '').trim();
const KEY_SECRET = String(process.env.RAZORPAYX_KEY_SECRET || '').trim();
const ACCOUNT_NUMBER = String(process.env.RAZORPAYX_ACCOUNT_NUMBER || '').trim();
const WEBHOOK_SECRET = String(process.env.RAZORPAYX_WEBHOOK_SECRET || '').trim();
const API = 'https://api.razorpay.com/v1';
const isConfigured = () => Boolean(KEY_ID && KEY_SECRET && ACCOUNT_NUMBER && WEBHOOK_SECRET);

class RazorpayXError extends Error {
  constructor(message, status = 0, code = '') {
    super(String(message || 'RazorpayX request failed').slice(0, 300));
    this.name = 'RazorpayXError';
    this.status = status;
    this.code = String(code || '').slice(0, 80);
  }
}

async function request(method, path, body, idempotencyKey = '') {
  if (!isConfigured()) throw new RazorpayXError('RazorpayX payouts are not configured.');
  const headers = {
    Authorization: `Basic ${Buffer.from(`${KEY_ID}:${KEY_SECRET}`).toString('base64')}`,
    Accept: 'application/json'
  };
  if (body) headers['Content-Type'] = 'application/json';
  if (idempotencyKey) headers['X-Payout-Idempotency'] = idempotencyKey;
  let response;
  try {
    response = await fetch(`${API}${path}`, {
      method, headers, body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15000)
    });
  } catch (error) {
    const timeout = error?.name === 'TimeoutError' || error?.name === 'AbortError';
    throw new RazorpayXError(timeout ? 'RazorpayX request timed out.' : 'Could not connect to RazorpayX.');
  }
  const text = await response.text();
  let result = {};
  try { result = text ? JSON.parse(text) : {}; } catch (_) { result = {}; }
  if (!response.ok) {
    const message = result?.error?.description || result?.error?.reason || `RazorpayX returned HTTP ${response.status}.`;
    throw new RazorpayXError(message, response.status, result?.error?.code);
  }
  return result;
}

function createContact({ name, email, phone, referenceId }) {
  const body = { name: String(name || '').slice(0, 100), type: 'vendor', reference_id: String(referenceId || '').slice(0, 40) };
  if (email) body.email = String(email).slice(0, 255);
  if (/^[6-9]\d{9}$/.test(String(phone || ''))) body.contact = String(phone);
  return request('POST', '/contacts', body);
}

function createFundAccount({ contactId, details }) {
  if (details?.upi) {
    return request('POST', '/fund_accounts', {
      contact_id: contactId, account_type: 'vpa', vpa: { address: details.upi }
    });
  }
  return request('POST', '/fund_accounts', {
    contact_id: contactId, account_type: 'bank_account',
    bank_account: { name: details.holder, ifsc: details.ifsc, account_number: details.account }
  });
}

function createPayout({ fundAccountId, amountPaise, payoutId, method, idempotencyKey }) {
  const amount = Number(amountPaise);
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new RazorpayXError('Payout amount must be a positive integer in paise.', 400);
  return request('POST', '/payouts', {
    account_number: ACCOUNT_NUMBER,
    fund_account_id: String(fundAccountId),
    amount,
    currency: 'INR',
    mode: method === 'upi' ? 'UPI' : 'IMPS',
    purpose: 'payout',
    queue_if_low_balance: true,
    reference_id: String(payoutId).slice(0, 40),
    narration: 'PresetHub creator payout',
    notes: { payout_id: String(payoutId) }
  }, idempotencyKey);
}

function fetchPayout(id) {
  return request('GET', `/payouts/${encodeURIComponent(String(id))}`);
}

function verifyWebhookSignature(rawBody, signature) {
  if (!WEBHOOK_SECRET || !rawBody || !/^[a-f0-9]{64}$/i.test(String(signature || ''))) return false;
  const expected = crypto.createHmac('sha256', WEBHOOK_SECRET).update(rawBody).digest();
  const actual = Buffer.from(String(signature), 'hex');
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

module.exports = {
  RazorpayXError, KEY_ID, ACCOUNT_NUMBER, isConfigured, createContact,
  createFundAccount, createPayout, fetchPayout, verifyWebhookSignature
};

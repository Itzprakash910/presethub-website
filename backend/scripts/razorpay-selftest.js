// Razorpay signature checks: checkout callback and webhook. Keys are random per run.
const crypto = require('crypto');
const checkoutSecret = crypto.randomBytes(16).toString('hex');
const webhookSecret = crypto.randomBytes(16).toString('hex');
process.env.RAZORPAY_KEY_ID = 'key-id-for-test';
process.env.RAZORPAY_KEY_SECRET = checkoutSecret;
process.env.RAZORPAY_WEBHOOK_SECRET = webhookSecret;
const rz = require('../utils/razorpay');

let pass = 0, fail = 0;
const check = (name, ok) => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`); };
const hmac = (secret, data) => crypto.createHmac('sha256', secret).update(data).digest('hex');
const sig = hmac(checkoutSecret, 'order_1|pay_1');
check('checkout signature accepted', rz.verifyCheckoutSignature({ razorpay_order_id: 'order_1', razorpay_payment_id: 'pay_1', razorpay_signature: sig }));
check('checkout signature for another payment rejected', !rz.verifyCheckoutSignature({ razorpay_order_id: 'order_1', razorpay_payment_id: 'pay_2', razorpay_signature: sig }));
check('checkout with missing signature rejected', !rz.verifyCheckoutSignature({ razorpay_order_id: 'order_1', razorpay_payment_id: 'pay_1' }));
const body = '{"event":"payment.captured"}';
check('webhook signature accepted', rz.verifyWebhookSignature(body, hmac(webhookSecret, body)));
check('webhook with changed body rejected', !rz.verifyWebhookSignature(body + ' ', hmac(webhookSecret, body)));
check('webhook signed with checkout secret rejected', !rz.verifyWebhookSignature(body, hmac(checkoutSecret, body)));
check('empty webhook signature rejected', !rz.verifyWebhookSignature(body, ''));
console.log(`\n${pass} passed, ${fail} failed.`);
process.exit(fail ? 1 : 0);

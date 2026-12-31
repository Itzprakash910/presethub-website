// Razorpay payments: presets, Pro plans (incl. ₹1 trial), tips, boosts, coupons and refunds.
// Fulfilment reuses markOrderPaid (payments.js), so each payment is fulfilled once.
const express = require('express');
const crypto = require('crypto');
const mongoose = require('mongoose');
const auth = require('../middleware/auth');
const rz = require('../utils/razorpay');
const { Order, Preset, User, TextPost, Boost } = require('../models');
const B = require('../utils/boosts');
const { getPlans, removePlanDays } = require('../utils/plans');
const { adminAlert, securityAlert } = require('../utils/alerts');
const { createNotification } = require('../utils/notifications');
const { markOrderPaid } = require('./payments');
const { textPostLimiter } = require('../utils/security');
const { resolveCoupon, reserveCoupon, releaseCoupon } = require('../utils/checkoutCoupons');
const razorpayx = require('../utils/razorpayx');
const { handleRazorpayXPayoutWebhook } = require('../utils/creatorPayoutService');

const router = express.Router();
const PHONE_RE = /^[6-9]\d{9}$/;
const PAID_STATES = ['paid', 'refunded'];
const isId = v => mongoose.Types.ObjectId.isValid(v);
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const paise = rupees => Math.round(Number(rupees) * 100);
const cleanPhone = v => String(v || '').replace(/\D/g, '').slice(-10);
// Phone numbers are never stored on an order in plain text: only a keyed hash, used for the one-trial-per-number rule.
const phoneKey = phone => crypto.createHmac('sha256', String(process.env.PHONE_HASH_KEY || process.env.JWT_SECRET || '')).update(String(phone)).digest('hex');
const newOrderId = () => `PH-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;

async function startCheckout(req, res, o) {
  if (!rz.isConfigured()) return res.status(503).json({ error: 'Payments are not configured yet.' });
  const user = await User.findById(o.userId).select('name username email').lean();
  if (!user) return res.status(404).json({ error: 'User not found' });
  const list = Math.round(Number(o.listRupees) * 100) / 100;
  if (!Number.isFinite(list) || list < 1 || list > 100000) return res.status(400).json({ error: 'Amount is outside the supported range.' });

  const orderId = newOrderId();
  let couponCode = '';
  try {
    const priced = await resolveCoupon({ couponCode: o.couponCode, kind: o.kind, presetId: o.presetId, listRupees: list, userId: o.userId });
    if (priced.couponId) { await reserveCoupon(priced.couponId); couponCode = priced.code; }
    await Order.create({
      _id: orderId, userId: o.userId, presetId: o.presetId || null, kind: o.kind, plan: o.plan || '', recipientId: o.recipientId || null,
      note: String(o.note || '').slice(0, 140), amount: priced.finalPaise / 100, listAmount: list, couponCode, phoneHash: o.phoneHash || '',
      currency: 'INR', status: 'created', provider: 'razorpay',
      boostTargetType: o.boost?.targetType || '', boostTargetId: o.boost?.targetId || '', boostDays: o.boost?.days || 0
    });
    const rzOrder = await rz.createOrder({ amountPaise: priced.finalPaise, receipt: orderId, notes: { orderId, kind: o.kind } });
    await Order.updateOne({ _id: orderId, status: 'created' }, { $set: { gatewayPaymentId: rzOrder.id } });
    res.json({
      provider: 'razorpay', keyId: rz.KEY_ID, orderId, razorpayOrderId: rzOrder.id, amountPaise: priced.finalPaise, currency: 'INR', order_id: rzOrder.id, amount: priced.finalPaise,
      name: 'PresetHub', description: o.label, prefill: { name: user.name || user.username || '', email: user.email || '', contact: o.phone || '' }
    });
  } catch (err) {
    await releaseCoupon(couponCode);
    await Order.updateOne({ _id: orderId, status: 'created' }, { $set: { status: 'failed', failureReason: String(err.message || 'Checkout failed').slice(0, 300) } }).catch(() => {});
    if (err.status) return res.status(err.status).json({ error: err.message });
    if (err.gatewayStatus === 401) console.error('Razorpay rejected the API keys: check RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET');
    console.error('Razorpay checkout error:', err.message);
    adminAlert({ type: 'payment', severity: 'warning', title: 'Razorpay checkout could not be started', fingerprint: 'rzp-start-fail', details: { error: err.message, kind: o.kind, orderId } });
    res.status(500).json({ error: 'Could not start payment. Please try again in a moment.' });
  }
}

// Asks Razorpay which payments exist for the order, then fulfils once (or holds the order for a refund).
async function syncOrder(order, knownPaymentId = '') {
  if (!order.gatewayPaymentId) return 'created';
  const data = await rz.fetchOrderPayments(order.gatewayPaymentId);
  const items = Array.isArray(data.items) ? data.items : [];
  const paid = items.find(p => p.status === 'captured' && (!knownPaymentId || p.id === knownPaymentId));
  if (!paid) return 'created';
  const open = { _id: order._id, status: { $in: ['created', 'expired'] } };
  if (Number(paid.amount) !== paise(order.amount) || String(paid.currency).toUpperCase() !== 'INR') {
    await Order.updateOne(open, { $set: { status: 'suspicious', paymentId: String(paid.id), failureReason: 'Razorpay amount or currency mismatch.' } });
    adminAlert({ type: 'payment', severity: 'critical', title: 'Razorpay payment held: amount mismatch', fingerprint: `rzp-mismatch-${order._id}`, details: { orderId: String(order._id), expectedPaise: paise(order.amount), reportedPaise: paid.amount, currency: paid.currency } });
    return 'suspicious';
  }
  if (order.plan === 'trial' && order.phoneHash && await Order.exists({ _id: { $ne: order._id }, plan: 'trial', phoneHash: order.phoneHash, status: 'paid' })) {
    await Order.updateOne(open, { $set: { status: 'suspicious', paymentId: String(paid.id), failureReason: 'Second ₹1 trial on the same mobile number: refund it.' } });
    adminAlert({ type: 'payment', severity: 'critical', title: 'Duplicate ₹1 trial payment held: refund it', fingerprint: `rzp-dup-trial-${order._id}`, details: { orderId: String(order._id), razorpayPayment: String(paid.id) } });
    return 'suspicious';
  }
  if (order.kind === 'preset' && await Order.exists({ _id: { $ne: order._id }, userId: order.userId, presetId: order.presetId, status: 'paid' })) {
    await Order.updateOne(open, { $set: { status: 'suspicious', paymentId: String(paid.id), failureReason: 'Preset was already paid for: refund this payment.' } });
    adminAlert({ type: 'payment', severity: 'critical', title: 'Duplicate preset payment held: refund it', fingerprint: `rzp-dup-preset-${order._id}`, details: { orderId: String(order._id), razorpayPayment: String(paid.id) } });
    return 'suspicious';
  }
  await markOrderPaid(order, { paymentId: paid.id, utr: '', completedAt: new Date((paid.created_at || Date.now() / 1000) * 1000) });
  return 'paid';
}

// Reverses what a refunded order gave: Pro time, preset earnings, tip totals, boosts, and the purchase itself
// (preset access checks look for status 'paid', so the refunded status removes it).
async function revokeOrder(order) {
  if (order.kind === 'subscription') {
    await removePlanDays(User, order.userId, order.plan);
  } else if (order.kind === 'preset' && order.presetId) {
    await Preset.updateOne({ _id: order.presetId }, { $inc: { totalRevenue: -order.amount } });
  } else if (order.kind === 'tip' && order.recipientId) {
    await User.updateOne({ _id: order.recipientId }, { $inc: { tipsTotal: -order.amount } });
  } else if (order.kind === 'boost') {
    const b = await Boost.findOneAndUpdate({ orderId: String(order._id), revokedAt: null }, { $set: { revokedAt: new Date() } }).lean();
    const model = { profile: User, preset: Preset, text: TextPost }[order.boostTargetType];
    if (b && model) await model.updateOne({ _id: order.boostTargetId }, { $set: { boostUntil: null } });
  }
  await createNotification(order.userId, 'refund', `↩️ Your payment of ₹${order.amount} was refunded.`, '/', 'Refund processed').catch(() => {});
  adminAlert({ type: 'payment', severity: 'warning', title: `Refund processed via Razorpay: ₹${order.amount} (${order.kind})`, fingerprint: `rzp-refund-${order._id}`, email: false, details: { orderId: String(order._id) } });
}

// refund.processed webhook. A full refund reverses the order; a partial one is only recorded for the admin.
async function handleRefund(body, res) {
  const refund = body?.payload?.refund?.entity || {};
  const payment = body?.payload?.payment?.entity || {};
  const paymentId = String(refund.payment_id || payment.id || '');
  const order = paymentId ? await Order.findOne({ paymentId, provider: 'razorpay' }).lean() : null;
  if (!order) return res.status(200).json({ received: true });
  const refundRef = String(refund.id || '').slice(0, 60);
  const refundedPaise = Number(payment.amount_refunded || refund.amount || 0);
  if (refundedPaise < paise(order.amount)) {
    await Order.updateOne({ _id: order._id }, { $set: { refundReference: refundRef } });
    adminAlert({ type: 'payment', severity: 'warning', title: `Partial refund ₹${refundedPaise / 100} (${order.kind})`, fingerprint: `rzp-partial-${refundRef}`, email: false, details: { orderId: String(order._id), refundId: refundRef } });
    return res.status(200).json({ received: true, outcome: 'partial' });
  }
  // Atomic: if the admin already marked it refunded, this does nothing and nothing is revoked twice.
  const flipped = await Order.updateOne({ _id: order._id, status: 'paid' }, { $set: { status: 'refunded', refundedAt: new Date(), refundReference: refundRef, failureReason: 'Refunded via Razorpay' } });
  if (flipped.modifiedCount) await revokeOrder(order);
  return res.status(200).json({ received: true, outcome: flipped.modifiedCount ? 'refunded' : 'already' });
}

router.get('/config', (req, res) => res.json({ enabled: rz.isConfigured(), provider: 'razorpay', keyId: rz.KEY_ID }));

router.post('/coupon/check', auth, wrap(async (req, res) => {
  const { couponCode, kind, presetId, plan } = req.body || {};
  let list = 0;
  if (kind === 'preset') {
    if (!isId(presetId)) return res.status(400).json({ valid: false, error: 'Invalid preset' });
    const p = await Preset.findById(presetId).select('price status').lean();
    if (!p || p.status !== 'approved') return res.status(404).json({ valid: false, error: 'Preset not found' });
    list = Number(p.price || 0);
  } else if (kind === 'subscription') {
    const pl = getPlans()[String(plan || '')];
    if (!pl || pl.id === 'trial') return res.status(400).json({ valid: false, error: 'Coupons do not apply to this plan.' });
    list = pl.price;
  } else return res.status(400).json({ valid: false, error: 'Coupons apply to presets and Pro plans.' });
  try {
    const priced = await resolveCoupon({ couponCode, kind, presetId, listRupees: list, userId: req.user.id });
    res.json({ valid: true, code: priced.code, listRupees: priced.listPaise / 100, finalRupees: priced.finalPaise / 100, discountRupees: (priced.listPaise - priced.finalPaise) / 100 });
  } catch (e) { res.status(e.status || 400).json({ valid: false, error: e.message || 'Invalid coupon' }); }
}));

router.post('/create-order', auth, textPostLimiter, wrap(async (req, res) => {
  const { presetId, couponCode } = req.body || {};
  if (!isId(presetId)) return res.status(400).json({ error: 'Invalid preset ID' });
  const preset = await Preset.findById(presetId).select('_id name price status authorId').lean();
  if (!preset || preset.status !== 'approved') return res.status(404).json({ error: 'Preset not found' });
  if (!(Number(preset.price) > 0)) return res.status(400).json({ error: 'Preset is free or has an invalid price' });
  if (String(preset.authorId) === req.user.id) return res.status(400).json({ error: 'You cannot purchase your own preset.' });
  if (await Order.exists({ presetId: preset._id, userId: req.user.id, status: 'paid' })) return res.status(400).json({ error: 'You already own this preset.' });
  return startCheckout(req, res, { userId: req.user.id, presetId: preset._id, kind: 'preset', listRupees: preset.price, label: preset.name, couponCode });
}));

router.post('/subscribe', auth, textPostLimiter, wrap(async (req, res) => {
  const plan = getPlans()[String(req.body?.plan || '')];
  if (!plan) return res.status(400).json({ error: 'Invalid subscription plan.' });
  if (plan.id !== 'trial') {
    return startCheckout(req, res, { userId: req.user.id, kind: 'subscription', plan: plan.id, listRupees: plan.price, label: plan.label, couponCode: req.body?.couponCode });
  }
  // ₹1 trial: once per account and once per mobile number. Coupons do not apply to it.
  if (await Order.exists({ userId: req.user.id, plan: 'trial', status: { $in: PAID_STATES } })) {
    return res.status(400).json({ error: 'The ₹1 trial can be used only once per account.' });
  }
  const user = await User.findById(req.user.id).select('phone').lean();
  const sent = cleanPhone(req.body?.customerPhone);
  // A mobile number saved on the profile cannot be replaced by a different one sent in the request.
  const phone = PHONE_RE.test(user?.phone || '') ? user.phone : (PHONE_RE.test(sent) ? sent : '');
  if (!phone) return res.status(400).json({ error: 'Enter your 10-digit mobile number to start the ₹1 trial.', code: 'PHONE_REQUIRED' });
  const key = phoneKey(phone);
  if (await Order.exists({ plan: 'trial', phoneHash: key, status: { $in: PAID_STATES } })) {
    return res.status(400).json({ error: 'This mobile number has already used the ₹1 trial.' });
  }
  if (user?.phone !== phone) await User.updateOne({ _id: req.user.id }, { $set: { phone } });
  return startCheckout(req, res, { userId: req.user.id, kind: 'subscription', plan: plan.id, listRupees: plan.price, label: plan.label, couponCode: '', phoneHash: key, phone });
}));

router.post('/tip', auth, textPostLimiter, wrap(async (req, res) => {
  const { recipientId, amount, note } = req.body || {};
  if (!isId(recipientId)) return res.status(400).json({ error: 'Invalid creator' });
  if (String(recipientId) === req.user.id) return res.status(400).json({ error: 'You cannot tip yourself.' });
  const value = Math.round(Number(amount) * 100) / 100;
  if (!(value >= 10 && value <= 500)) return res.status(400).json({ error: 'Tip must be between ₹10 and ₹500.' });
  const creator = await User.findOne({ _id: recipientId, status: 'active' }).select('name username').lean();
  if (!creator) return res.status(404).json({ error: 'Creator not found' });
  return startCheckout(req, res, { userId: req.user.id, kind: 'tip', recipientId, note, listRupees: value, label: `Tip to ${creator.name || creator.username}` });
}));

router.post('/boost', auth, textPostLimiter, wrap(async (req, res) => {
  const { targetType, targetId, days } = req.body || {};
  if (!B.TARGETS.includes(targetType)) return res.status(400).json({ error: 'Boost a profile, preset or text prompt.' });
  if (!isId(targetId)) return res.status(400).json({ error: 'Invalid item' });
  const price = B.priceFor(targetType, days);
  if (price === null) return res.status(400).json({ error: 'Choose 7, 14 or 30 days.' });
  let owner = null;
  if (targetType === 'profile') owner = String(targetId);
  else if (targetType === 'preset') {
    const p = await Preset.findById(targetId).select('authorId status').lean();
    if (!p || p.status !== 'approved') return res.status(404).json({ error: 'Preset not found' });
    owner = String(p.authorId);
  } else {
    const t = await TextPost.findById(targetId).select('authorId status').lean();
    if (!t || t.status !== 'approved') return res.status(404).json({ error: 'Text post not found' });
    owner = String(t.authorId);
  }
  if (owner !== req.user.id) return res.status(403).json({ error: 'You can only boost your own content.' });
  return startCheckout(req, res, { userId: req.user.id, kind: 'boost', listRupees: price, label: `Boost ${targetType} ${days}d`, boost: { targetType, targetId: String(targetId), days: Number(days) } });
}));

// Called by the browser after Razorpay Checkout succeeds. The signature must match before anything else runs.
router.post('/verify', auth, wrap(async (req, res) => {
  const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body || {};
  if (!rz.verifyCheckoutSignature({ razorpay_order_id, razorpay_payment_id, razorpay_signature })) {
    securityAlert(req, 'Razorpay checkout signature mismatch', { razorpayOrderId: String(razorpay_order_id || '').slice(0, 40) }, 'critical');
    return res.status(400).json({ error: 'Payment verification failed.' });
  }
  const order = await Order.findOne({ gatewayPaymentId: String(razorpay_order_id), userId: req.user.id, provider: 'razorpay' }).lean();
  if (!order) return res.status(404).json({ error: 'Order not found.' });
  let outcome = 'created';
  try { outcome = await syncOrder(order, String(razorpay_payment_id)); }
  catch (e) { console.error('Razorpay verify sync failed:', e.message); outcome = 'pending'; } // the webhook will fulfil it
  const fresh = await Order.findById(order._id).lean();
  res.json({ verified: true, outcome, status: fresh.status, kind: fresh.kind, presetId: fresh.presetId ? String(fresh.presetId) : null });
}));

// Razorpay webhook (raw body captured in server.js). The signature is checked before the body is parsed.
router.post('/webhook', async (req, res) => {
  const raw = req.rawBody ? req.rawBody.toString('utf8') : '';
  if (!rz.verifyWebhookSignature(raw, req.get('x-razorpay-signature'))) {
    securityAlert(req, 'Razorpay webhook with INVALID signature (possible forgery)', { hasSignature: Boolean(req.get('x-razorpay-signature')) }, 'critical');
    return res.status(401).json({ error: 'Invalid signature' });
  }
  let body = {};
  try { body = JSON.parse(raw); } catch (_) { return res.status(400).json({ error: 'Bad JSON' }); }
  try {
    if (String(body.event || '').startsWith('refund.')) return await handleRefund(body, res);
    const payment = body?.payload?.payment?.entity || {};
    const rzOrderId = String(payment.order_id || '');
    if (!rzOrderId) return res.status(200).json({ received: true });
    const order = await Order.findOne({ gatewayPaymentId: rzOrderId, provider: 'razorpay' }).lean();
    if (!order) return res.status(200).json({ received: true });
    const outcome = await syncOrder(order, String(payment.id || ''));
    return res.status(200).json({ received: true, outcome });
  } catch (e) {
    console.error('Razorpay webhook failed:', e.message);
    adminAlert({ type: 'payment', severity: 'critical', title: 'Razorpay webhook failed (Razorpay will retry)', fingerprint: 'rzp-webhook-fail', details: { error: e.message } });
    return res.status(500).json({ error: 'Temporary error, please retry' });
  }
});

router.post('/payout-webhook', async (req, res) => {
  const raw = req.rawBody ? req.rawBody.toString('utf8') : '';
  if (!razorpayx.verifyWebhookSignature(raw, req.get('x-razorpay-signature'))) {
    securityAlert(req, 'RazorpayX payout webhook with INVALID signature', { hasSignature: Boolean(req.get('x-razorpay-signature')) }, 'critical');
    return res.status(401).json({ error: 'Invalid signature' });
  }
  let body = {};
  try { body = JSON.parse(raw); } catch (_) { return res.status(400).json({ error: 'Bad JSON' }); }
  if (!String(body.event || '').startsWith('payout.')) return res.status(200).json({ received: true, ignored: true });
  try {
    const payout = body?.payload?.payout?.entity || {};
    const updated = await handleRazorpayXPayoutWebhook(payout, String(body.event));
    return res.status(200).json({ received: true, updated });
  } catch (error) {
    console.error('RazorpayX payout webhook failed:', error.message);
    adminAlert({
      type: 'payment', severity: 'critical', title: 'RazorpayX payout webhook failed',
      fingerprint: 'rzpx-webhook-fail', email: false, details: { error: String(error.message || error).slice(0, 200) }
    });
    return res.status(500).json({ error: 'Temporary error, please retry' });
  }
});

// Status refresh when the webhook is delayed (the browser calls this after checkout).
async function refreshHandler(req, res) {
  try {
    const order = await Order.findById(String(req.params.orderId)).lean();
    if (!order || order.provider !== 'razorpay') return res.status(404).json({ error: 'Order not found.' });
    if (String(order.userId) !== req.user.id && req.user.role !== 'admin') return res.status(403).json({ error: 'Unauthorized.' });
    const outcome = await syncOrder(order);
    const fresh = await Order.findById(order._id).lean();
    res.json({ outcome, status: fresh.status, kind: fresh.kind, presetId: fresh.presetId ? String(fresh.presetId) : null });
  } catch (e) {
    console.error('Razorpay refresh failed:', e.message);
    res.status(502).json({ error: 'Could not refresh payment status from Razorpay.' });
  }
}
router.post('/refresh/:orderId', auth, refreshHandler);

// Orders never paid after an hour: Razorpay is asked first, then the order expires and the coupon use is given back.
// A payment that still arrives later is fulfilled (markOrderPaid accepts 'expired').
async function sweepStaleOrders(limit = 25) {
  const stale = await Order.find({ provider: 'razorpay', status: 'created', createdAt: { $lt: new Date(Date.now() - 60 * 60 * 1000) } }).limit(limit).lean();
  for (const o of stale) {
    try {
      if (await syncOrder(o) !== 'created') continue;
      const r = await Order.updateOne({ _id: o._id, status: 'created' }, { $set: { status: 'expired' } });
      if (r.modifiedCount) await releaseCoupon(o.couponCode);
    } catch (_) { /* tried again on the next run */ }
  }
}

module.exports = router;
module.exports.refreshHandler = refreshHandler;
module.exports.sweepStaleOrders = sweepStaleOrders;

// Pro plans, order fulfilment and order status. Razorpay is the only gateway; its checkout routes live in routes/razorpay.js.
// markOrderPaid is the single place a paid order is fulfilled (preset access, Pro time, boost, tip, sale notice).
const express = require('express');
const auth = require('../middleware/auth');
const { Order, Preset, User, TextPost, Boost } = require('../models');
const { getPlans, PRO_FEATURES, isProUser, addDaysStage } = require('../utils/plans');
const { boostWindow, nextBoostEnd } = require('../utils/boosts');
const { adminAlert } = require('../utils/alerts');
const { createNotification } = require('../utils/notifications');
const rz = require('../utils/razorpay');

const router = express.Router();
const PROVIDER = 'razorpay';
const activeProvider = () => (rz.isConfigured() ? PROVIDER : 'disabled');

function publicOrder(order) {
  if (!order) return null;
  return {
    id: String(order._id),
    presetId: order.presetId ? String(order.presetId) : null,
    kind: order.kind || 'preset',
    plan: order.plan || undefined,
    amount: Number(order.amount),
    currency: order.currency || 'INR',
    status: order.status,
    provider: order.provider || PROVIDER,
    paymentId: order.paymentId || undefined,
    utr: order.utr || undefined,
    paidAt: order.paidAt || undefined,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt
  };
}

async function activateSubscription(order) {
  const plans = getPlans();
  const plan = plans[order.plan];
  if (!plan) return;
  const user = await User.findById(order.userId).select('subscription name email');
  if (!user) return;
  await User.updateOne({ _id: user._id }, [{ $set: {
    'subscription.tier': 'pro', 'subscription.plan': plan.id, 'subscription.expiry': addDaysStage(plan.days),
    'subscription.since': { $ifNull: ['$subscription.since', new Date()] }, 'subscription.lastOrderId': { $literal: String(order._id) }
  } }], { updatePipeline: true });
  const expiry = (await User.findById(user._id).select('subscription').lean()).subscription.expiry;
  await createNotification(user._id, 'subscription', `👑 PresetHub Pro is active until ${expiry.toLocaleDateString('en-IN')}. Ads are now removed — enjoy!`, '/', '👑 Welcome to Pro');
  adminAlert({
    type: 'subscription', severity: 'info', title: `New Pro subscription: ${plan.label}`,
    details: { user: user.name || user.email, email: user.email, plan: plan.id, amount: `₹${order.amount}`, expiry: expiry.toISOString(), orderId: String(order._id) }, email: false
  });
}

// Atomic created/expired -> paid transition: webhook retries and status refreshes can never fulfil twice.
async function markOrderPaid(order, payload) {
  const result = await Order.updateOne(
    { _id: order._id, provider: PROVIDER, status: { $in: ['created', 'expired'] } },
    {
      $set: {
        status: 'paid',
        paymentId: String(payload.paymentId || order.gatewayPaymentId || ''),
        utr: String(payload.utr || '').slice(0, 80),
        paidAt: payload.completedAt && Number.isFinite(Date.parse(payload.completedAt)) ? new Date(payload.completedAt) : new Date()
      },
      $unset: { failureReason: '' }
    }
  );
  if (!result.modifiedCount) return false;
  try {
    if (order.kind === 'subscription') {
      await activateSubscription(order);
    } else if (order.kind === 'boost') {
      const model = { profile: User, preset: Preset, text: TextPost }[order.boostTargetType];
      if (model) {
        const cur = await model.findById(order.boostTargetId).select('boostUntil').lean();
        const until = nextBoostEnd(cur?.boostUntil, order.boostDays);
        await model.updateOne({ _id: order.boostTargetId }, { $set: { boostUntil: until } });
        const w = boostWindow(new Date(), order.boostDays);
        await Boost.create({ userId: order.userId, targetType: order.boostTargetType, targetId: String(order.boostTargetId), days: order.boostDays, amount: order.amount, orderId: String(order._id), startsAt: w.startsAt, endsAt: until });
        await createNotification(order.userId, 'boost', `⚡ Your ${order.boostTargetType} is boosted for ${order.boostDays} days. It now appears first.`, '/creator.html', 'Boost active');
        adminAlert({ type: 'payment', severity: 'info', title: `Boost ₹${order.amount} (${order.boostTargetType})`, details: { orderId: String(order._id), target: String(order.boostTargetId), days: order.boostDays }, email: false });
      }
    } else if (order.kind === 'tip') {
      await User.updateOne({ _id: order.recipientId }, { $inc: { tipsTotal: order.amount } });
      const tipper = await User.findById(order.userId).select('name username').lean();
      await createNotification(order.recipientId, 'tip', `💝 ${tipper?.name || tipper?.username || 'A fan'} tipped you ₹${order.amount}${order.note ? ` — “${order.note}”` : ''}.`, '/', 'New tip');
      adminAlert({ type: 'payment', severity: 'info', title: `Tip ₹${order.amount}`, details: { orderId: String(order._id), creatorId: String(order.recipientId) }, email: false });
    } else if (order.presetId) {
      await Preset.updateOne({ _id: order.presetId }, { $inc: { totalRevenue: order.amount } });
      const preset = await Preset.findById(order.presetId).select('name authorId').lean();
      if (preset) await createNotification(preset.authorId, 'sale', `💰 Someone purchased your preset “${preset.name}” for ₹${order.amount}.`, `/preset/${order.presetId}/`, 'New sale');
      adminAlert({ type: 'payment', severity: 'info', title: `Preset sale ₹${order.amount}`, details: { orderId: String(order._id), preset: preset?.name || String(order.presetId), utr: payload.utr || '' }, email: false });
    }
  } catch (fulfilErr) {
    // The order is already "paid", so a retry will not run again. Tell the admin loudly instead of failing silently.
    await Order.updateOne({ _id: order._id }, { $set: { failureReason: `Paid, but fulfilment failed: ${String(fulfilErr.message || fulfilErr).slice(0, 250)}` } }).catch(() => {});
    adminAlert({ type: 'payment', severity: 'critical', title: 'Payment received but fulfilment FAILED - fix manually', fingerprint: `fulfil-fail-${order._id}`, details: { orderId: String(order._id), kind: order.kind, userId: String(order.userId), error: String(fulfilErr.message || fulfilErr) } });
    console.error('Order fulfilment failed:', order._id, fulfilErr.message);
  }
  return true;
}

// Public Pro plans (prices are decided server-side only).
router.get('/provider', (req, res) => {
  const provider = activeProvider();
  res.json({ provider, enabled: provider !== 'disabled' });
});

router.get('/plans', (req, res) => {
  res.json({ enabled: activeProvider() !== 'disabled', currency: 'INR', plans: Object.values(getPlans()), features: PRO_FEATURES });
});

router.get('/subscription', auth, async (req, res) => {
  const user = await User.findById(req.user.id).select('subscription').lean();
  const sub = user?.subscription || {};
  res.json({ isPro: isProUser(user), plan: sub.plan || '', expiry: sub.expiry || null, since: sub.since || null });
});

router.get('/order/:orderId', auth, async (req, res) => {
  const order = await Order.findById(req.params.orderId).lean();
  if (!order) return res.status(404).json({ error: 'Order not found' });
  if (String(order.userId) !== String(req.user.id) && req.user.role !== 'admin')
    return res.status(403).json({ error: 'Unauthorized' });
  res.json(publicOrder(order));
});

router.get('/my-orders', auth, async (req, res) => {
  const orders = await Order.find({ userId: req.user.id }).sort({ createdAt: -1 }).limit(100).lean();
  res.json(orders.map(publicOrder));
});

module.exports = router;
module.exports.markOrderPaid = markOrderPaid;

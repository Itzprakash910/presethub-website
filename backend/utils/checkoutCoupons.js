// Coupon pricing for the Razorpay checkout. Amounts in paise. The final price is always computed on the server.
const { Coupon, Order } = require('../models');
const C = require('./coupons');

const fail = (message, status = 400) => Object.assign(new Error(message), { status });

async function resolveCoupon({ couponCode, kind, presetId, listRupees, userId }) {
  const list = Math.round(Number(listRupees) * 100);
  const code = couponCode ? C.normaliseCode(couponCode) : null;
  if (couponCode && !code) throw fail('Enter a valid coupon code.');
  if (!code) return { finalPaise: list, listPaise: list, code: '', couponId: null };
  if (kind !== 'preset' && kind !== 'subscription') throw fail('Coupons apply only to presets and Pro plans.');
  const c = await Coupon.findOne({ code }).lean();
  const usable = C.isUsable(c, { kind, presetId });
  if (!usable.ok) throw fail(usable.reason);
  if (userId && await Order.exists({ userId, couponCode: code, status: 'paid' })) throw fail('You have already used this coupon.');
  // Two unpaid checkouts with the same coupon at once could both be paid and use it twice.
  if (userId && await Order.exists({ userId, couponCode: code, status: 'created', createdAt: { $gt: new Date(Date.now() - 30 * 60 * 1000) }, $or: [{ kind: { $ne: kind } }, { presetId: { $ne: presetId || null } }] })) {
    throw fail('You already have an open checkout using this coupon. Complete it, or try again in a few minutes.');
  }
  const { finalPaise } = C.applyDiscount(list, c);
  return { finalPaise, listPaise: list, code, couponId: c._id };
}

// Reserves one use atomically; throws if the coupon has just been used up.
async function reserveCoupon(couponId) {
  const r = await Coupon.updateOne({ _id: couponId, $or: [{ maxUses: 0 }, { $expr: { $lt: ['$usedCount', '$maxUses'] } }] }, { $inc: { usedCount: 1 } });
  if (!r.modifiedCount) throw fail('This coupon has been fully used.');
  return true;
}

async function releaseCoupon(code) {
  if (!code) return;
  await Coupon.updateOne({ code, usedCount: { $gt: 0 } }, { $inc: { usedCount: -1 } }).catch(() => {});
}

module.exports = { resolveCoupon, reserveCoupon, releaseCoupon };

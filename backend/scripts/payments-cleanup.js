// One-time cleanup after removing Cashfree, PhonePe and YOUPI. Run it from the server (or locally with the production MONGODB_URI).
//   node scripts/payments-cleanup.js                      -> report only (nothing is changed)
//   node scripts/payments-cleanup.js --expire-legacy      -> expire pending legacy orders and give back their coupon uses
//   node scripts/payments-cleanup.js --backfill-referrals -> mark referrals counted before this update (so they are not counted twice)
// Before --expire-legacy: check the Cashfree, PhonePe and YOUPI dashboards. A payment that went through there is NOT fulfilled by PresetHub; fulfil it by hand.
require('dotenv').config();
const { connectDB } = require('../config/db');
const { Order, Coupon, User } = require('../models');

const LEGACY = ['cashfree', 'phonepe', 'youpi'];
(async () => {
  await connectDB();
  const args = process.argv.slice(2);
  const filter = { provider: { $in: LEGACY } };
  const groups = await Order.aggregate([
    { $match: filter },
    { $group: { _id: { provider: '$provider', status: '$status' }, count: { $sum: 1 }, amount: { $sum: '$amount' } } },
    { $sort: { '_id.provider': 1, '_id.status': 1 } }
  ]);
  console.log('Legacy orders by provider and status:');
  if (!groups.length) console.log('  none');
  for (const g of groups) console.log(`  ${g._id.provider.padEnd(9)} ${String(g._id.status).padEnd(10)} ${String(g.count).padStart(5)}  ₹${Math.round(g.amount)}`);
  const pending = await Order.find({ ...filter, status: { $in: ['created', 'suspicious'] } }).select('_id couponCode provider status createdAt amount').lean();
  console.log(`\nPending legacy orders: ${pending.length}`);
  for (const o of pending.slice(0, 50)) console.log(`  ${o._id}  ${o.provider}  ${o.status}  ₹${o.amount}  ${new Date(o.createdAt).toISOString()}`);
  const needBackfill = await User.countDocuments({ 'referral.referredBy': { $ne: null }, 'referral.counted': { $ne: true } });
  console.log(`\nReferred accounts not yet marked counted: ${needBackfill}`);

  if (args.includes('--expire-legacy')) {
    let expired = 0;
    for (const o of pending.filter(x => x.status === 'created')) {
      const r = await Order.updateOne({ _id: o._id, status: 'created' }, { $set: { status: 'expired', failureReason: 'Legacy gateway retired' } });
      if (r.modifiedCount) {
        expired++;
        if (o.couponCode) await Coupon.updateOne({ code: o.couponCode, usedCount: { $gt: 0 } }, { $inc: { usedCount: -1 } });
      }
    }
    console.log(`\nExpired ${expired} pending legacy order(s).`);
  }
  if (args.includes('--backfill-referrals')) {
    const r = await User.updateMany({ 'referral.referredBy': { $ne: null }, 'referral.counted': { $ne: true } }, { $set: { 'referral.counted': true } });
    console.log(`Marked ${r.modifiedCount} referral(s) as counted.`);
  }
  if (!args.length) console.log('\nReport only. Add --expire-legacy and/or --backfill-referrals after checking the gateway dashboards.');
  process.exit(0);
})().catch(e => { console.error('Cleanup failed:', e.message); process.exit(1); });

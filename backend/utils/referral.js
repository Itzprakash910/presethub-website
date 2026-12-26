'use strict';
/**
 * Referral rewards. A referral counts once, only after the new account has a verified e-mail, and never for yourself.
 * Every REFERRAL_EVERY verified referrals (default 10) give the referrer REFERRAL_REWARD_DAYS (default 28) of Pro time.
 */
const { User } = require('../models');

const EVERY = Math.max(1, Number(process.env.REFERRAL_EVERY || 10));
const REWARD_DAYS = Math.max(1, Number(process.env.REFERRAL_REWARD_DAYS || 28));

async function awardReferral(userId) {
  // Atomic claim: only the first call for this account can count it.
  const claimed = await User.updateOne(
    { _id: userId, 'referral.counted': { $ne: true }, 'referral.referredBy': { $ne: null }, emailVerified: { $ne: false } },
    { $set: { 'referral.counted': true } }
  );
  if (claimed.modifiedCount !== 1) return false;
  const me = await User.findById(userId).select('referral.referredBy').lean();
  const referrerId = me?.referral?.referredBy;
  if (!referrerId || String(referrerId) === String(userId)) return false;
  const bumped = await User.findOneAndUpdate({ _id: referrerId }, { $inc: { 'referral.referralCount': 1 } }, { new: true })
    .select('referral.referralCount subscription.expiry').lean();
  if (bumped && bumped.referral.referralCount % EVERY === 0) {
    const now = new Date();
    let expiry = bumped.subscription?.expiry ? new Date(bumped.subscription.expiry) : now;
    if (expiry < now) expiry = now;
    expiry.setDate(expiry.getDate() + REWARD_DAYS);
    await User.updateOne({ _id: referrerId }, { $set: { 'subscription.expiry': expiry }, $inc: { 'referral.referralRewardDays': REWARD_DAYS } });
  }
  return true;
}

module.exports = { awardReferral, EVERY, REWARD_DAYS };

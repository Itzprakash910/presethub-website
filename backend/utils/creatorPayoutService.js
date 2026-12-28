const crypto = require('crypto');
const { Payout, User } = require('../models');
const { decrypt } = require('./crypto');
const razorpayx = require('./razorpayx');
const { adminAlert } = require('./alerts');
const { createNotification } = require('./notifications');

const TERMINAL_FAILURES = new Set(['failed', 'reversed', 'rejected', 'cancelled']);

function gatewayStatus(entity = {}, event = '') {
  const status = String(entity.status || event.split('.').pop() || '').toLowerCase();
  if (status === 'processed' || event === 'payout.processed') return 'paid';
  if (TERMINAL_FAILURES.has(status) || ['payout.failed', 'payout.reversed'].includes(event)) return 'failed';
  return 'processing';
}

async function notifyTerminal(payout, status, reason = '') {
  const amount = Math.round(Number(payout.amountPaise || 0)) / 100;
  const message = status === 'paid'
    ? `✅ Your payout of ₹${amount} was sent by RazorpayX. Reference: ${payout.reference || payout.gatewayPayoutId || '—'}`
    : `⚠️ Your RazorpayX payout of ₹${amount} could not be completed.${reason ? ` ${reason}` : ''} The amount is available again.`;
  await createNotification(payout.userId, 'payout', message, '/creator.html', 'Payout update').catch(() => {});
  adminAlert({
    type: 'payment', severity: status === 'paid' ? 'info' : 'warning',
    title: `RazorpayX payout ${status}: ₹${amount}`,
    fingerprint: `rzpx-${payout._id}-${status}`, email: false,
    details: { payoutId: String(payout._id), gatewayPayoutId: payout.gatewayPayoutId || '', status, reason: String(reason).slice(0, 200) }
  });
}

function payoutChanges(entity, status) {
  const changes = {
    status,
    gatewayPayoutStatus: String(entity.status || '').slice(0, 40),
    attemptLockUntil: null
  };
  if (entity.id) changes.gatewayPayoutId = String(entity.id).slice(0, 80);
  if (entity.utr) changes.reference = String(entity.utr).slice(0, 60);
  if (status === 'paid') {
    changes.processedAt = entity.processed_at ? new Date(Number(entity.processed_at) * 1000) : new Date();
    changes.adminNote = 'Paid automatically by RazorpayX.';
    changes.settlementSource = 'razorpayx';
  } else if (status === 'failed') {
    changes.processedAt = new Date();
    changes.adminNote = String(entity.failure_reason || entity.status || 'RazorpayX payout failed.').slice(0, 300);
  }
  return changes;
}

async function saveGatewayResult(payout, entity, event = '') {
  const status = gatewayStatus(entity, event);
  const changes = payoutChanges(entity, status);
  const updated = await Payout.findOneAndUpdate(
    { _id: payout._id, provider: 'razorpayx', status: 'processing' },
    { $set: changes }, { new: true }
  ).lean();
  if (updated && status !== 'processing') await notifyTerminal(updated, status, changes.adminNote || '');
  return updated || Payout.findById(payout._id).lean();
}

async function dispatchAutomaticPayout(payoutId) {
  if (!razorpayx.isConfigured()) throw new Error('RazorpayX payouts are not configured.');
  const now = new Date();
  const payout = await Payout.findOneAndUpdate(
    { _id: payoutId, provider: 'razorpayx', status: 'processing', $or: [{ attemptLockUntil: null }, { attemptLockUntil: { $lt: now } }] },
    { $set: { attemptLockUntil: new Date(now.getTime() + 2 * 60 * 1000) } },
    { new: true }
  ).select('+destinationEnc').lean();
  if (!payout) return Payout.findById(payoutId).lean();

  let payoutRequestStarted = false;
  try {
    if (payout.gatewayPayoutId) {
      payoutRequestStarted = true;
      const current = await razorpayx.fetchPayout(payout.gatewayPayoutId);
      return await saveGatewayResult(payout, current);
    }
    const details = JSON.parse(decrypt(payout.destinationEnc));
    const user = await User.findById(payout.userId).select('name username email phone').lean();
    if (!user) throw Object.assign(new Error('Creator account is no longer available.'), { status: 400 });

    let fundAccountId = payout.fundAccountId;
    if (!fundAccountId) {
      const contact = await razorpayx.createContact({
        name: details.holder || user.name || user.username,
        email: user.email, phone: user.phone,
        referenceId: `PH-${payout._id}`
      });
      if (!contact?.id) throw Object.assign(new Error('RazorpayX did not return a contact ID.'), { status: 502 });
      const fundAccount = await razorpayx.createFundAccount({ contactId: contact.id, details });
      if (!fundAccount?.id) throw Object.assign(new Error('RazorpayX did not return a fund account ID.'), { status: 502 });
      fundAccountId = fundAccount.id;
      await Payout.updateOne(
        { _id: payout._id, status: 'processing' },
        { $set: { gatewayContactId: String(contact.id), fundAccountId: String(fundAccountId) } }
      );
    }

    payoutRequestStarted = true;
    const idempotencyKey = payout.idempotencyKey || crypto.randomUUID();
    if (!payout.idempotencyKey) {
      await Payout.updateOne({ _id: payout._id, status: 'processing' }, { $set: { idempotencyKey } });
    }
    const result = await razorpayx.createPayout({
      fundAccountId, amountPaise: payout.amountPaise, payoutId: payout._id,
      method: payout.method, idempotencyKey
    });
    if (!result?.id) throw Object.assign(new Error('RazorpayX did not return a payout ID.'), { status: 502 });
    return await saveGatewayResult(payout, result);
  } catch (error) {
    const confirmedRejection = !payoutRequestStarted || (error.status >= 400 && error.status < 500);
    const status = confirmedRejection ? 'failed' : 'processing';
    const note = confirmedRejection
      ? `RazorpayX payout failed: ${String(error.message || error).slice(0, 250)}`
      : `RazorpayX response is pending confirmation. Retry safely or check the RazorpayX dashboard.`;
    const updated = await Payout.findOneAndUpdate(
      { _id: payout._id, provider: 'razorpayx', status: 'processing' },
      { $set: { status, adminNote: note, gatewayPayoutStatus: status, attemptLockUntil: null, ...(status === 'failed' ? { processedAt: new Date() } : {}) } },
      { new: true }
    ).lean();
    if (updated && status === 'failed') await notifyTerminal(updated, status, note);
    adminAlert({
      type: 'payment', severity: status === 'failed' ? 'warning' : 'critical',
      title: `RazorpayX payout ${status === 'failed' ? 'failed' : 'needs reconciliation'}`,
      fingerprint: `rzpx-error-${payout._id}`, email: false,
      details: { payoutId: String(payout._id), stage: payoutRequestStarted ? 'payout' : 'fund-account', error: String(error.message || error).slice(0, 200) }
    });
    return updated || Payout.findById(payout._id).lean();
  }
}

async function handleRazorpayXPayoutWebhook(entity, event) {
  const payoutId = String(entity.reference_id || '');
  const gatewayPayoutId = String(entity.id || '');
  const clauses = [];
  if (gatewayPayoutId) clauses.push({ gatewayPayoutId });
  if (/^[a-f\d]{24}$/i.test(payoutId)) clauses.push({ _id: payoutId });
  if (!clauses.length) return false;
  const payout = await Payout.findOne({ provider: 'razorpayx', $or: clauses }).lean();
  if (!payout) return false;

  const status = gatewayStatus(entity, event);
  const changes = payoutChanges(entity, status);
  const filter = { _id: payout._id, provider: 'razorpayx' };
  if (status === 'failed' && event === 'payout.reversed') {
    filter.$or = [{ status: 'processing' }, { status: 'paid', settlementSource: { $ne: 'manual' } }];
  } else filter.status = 'processing';
  const updated = await Payout.findOneAndUpdate(
    filter,
    { $set: changes }, { new: true }
  ).lean();
  if (updated && updated.status !== 'processing') {
    await notifyTerminal(updated, updated.status, changes.adminNote || '');
  }
  return Boolean(updated);
}

module.exports = { gatewayStatus, dispatchAutomaticPayout, handleRazorpayXPayoutWebhook };

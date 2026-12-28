const assert = require('assert');
const crypto = require('crypto');

process.env.RAZORPAYX_KEY_ID = 'rzpx_test_id';
process.env.RAZORPAYX_KEY_SECRET = 'rzpx_test_secret';
process.env.RAZORPAYX_ACCOUNT_NUMBER = '2323230000000000';
process.env.RAZORPAYX_WEBHOOK_SECRET = crypto.randomBytes(32).toString('hex');

const rx = require('../utils/razorpayx');
const { Payout, User } = require('../models');
const { gatewayStatus, dispatchAutomaticPayout, handleRazorpayXPayoutWebhook } = require('../utils/creatorPayoutService');
const payouts = require('../utils/payouts');

async function main() {
  let checks = 0;
  assert.strictEqual(rx.isConfigured(), true);
  assert.strictEqual(payouts.validateUpi('creator.name@bank'), 'creator.name@bank');
  assert.strictEqual(payouts.validateUpi('not-an-upi'), null);
  assert.strictEqual(payouts.validateIfsc('sbin0001234'), 'SBIN0001234');
  assert.strictEqual(payouts.validateIfsc('bad'), null);
  assert.strictEqual(payouts.validateAccount('1234 5678 9012'), '123456789012');
  assert.strictEqual(payouts.validateAccount('12345'), null);
  assert.strictEqual(gatewayStatus({ status: 'processed' }), 'paid');
  assert.strictEqual(gatewayStatus({ status: 'failed' }), 'failed');
  assert.strictEqual(gatewayStatus({ status: 'queued' }), 'processing');

  const calls = [];
  const results = [
    { id: 'cont_test' }, { id: 'fa_upi' }, { id: 'fa_bank' },
    { id: 'pout_test', status: 'queued' }, { id: 'pout_test', status: 'processed', utr: '123456789012' }
  ];
  const originalFetch = global.fetch;
  global.fetch = async (url, options) => {
    calls.push({ url, options });
    return { ok: true, status: 200, text: async () => JSON.stringify(results.shift()) };
  };
  try {
    const contact = await rx.createContact({ name: 'Creator Name', email: 'creator@example.com', phone: '9876543210', referenceId: 'PH-test' });
    assert.strictEqual(contact.id, 'cont_test');
    const upi = await rx.createFundAccount({ contactId: contact.id, details: { upi: 'creator@bank' } });
    assert.strictEqual(upi.id, 'fa_upi');
    const bank = await rx.createFundAccount({ contactId: contact.id, details: { holder: 'Creator Name', account: '123456789012', ifsc: 'SBIN0001234' } });
    assert.strictEqual(bank.id, 'fa_bank');
    const payout = await rx.createPayout({ fundAccountId: bank.id, amountPaise: 12500, payoutId: 'a'.repeat(24), method: 'bank', idempotencyKey: 'stable-idempotency-key' });
    assert.strictEqual(payout.status, 'queued');
    assert.strictEqual((await rx.fetchPayout(payout.id)).status, 'processed');

    const auth = calls[0].options.headers.Authorization;
    assert.strictEqual(auth, `Basic ${Buffer.from('rzpx_test_id:rzpx_test_secret').toString('base64')}`);
    assert.deepStrictEqual(JSON.parse(calls[1].options.body), { contact_id: 'cont_test', account_type: 'vpa', vpa: { address: 'creator@bank' } });
    assert.deepStrictEqual(JSON.parse(calls[2].options.body), {
      contact_id: 'cont_test', account_type: 'bank_account',
      bank_account: { name: 'Creator Name', ifsc: 'SBIN0001234', account_number: '123456789012' }
    });
    const sent = JSON.parse(calls[3].options.body);
    assert.strictEqual(sent.account_number, process.env.RAZORPAYX_ACCOUNT_NUMBER);
    assert.strictEqual(sent.amount, 12500);
    assert.strictEqual(sent.mode, 'IMPS');
    assert.strictEqual(calls[3].options.headers['X-Payout-Idempotency'], 'stable-idempotency-key');
    assert.match(calls[4].url, /\/payouts\/pout_test$/);

    const raw = '{"event":"payout.processed"}';
    const signature = crypto.createHmac('sha256', process.env.RAZORPAYX_WEBHOOK_SECRET).update(raw).digest('hex');
    assert.strictEqual(rx.verifyWebhookSignature(raw, signature), true);
    assert.strictEqual(rx.verifyWebhookSignature(`${raw} `, signature), false);
    assert.strictEqual(rx.verifyWebhookSignature(raw, ''), false);

    process.env.PAYOUT_ENC_KEY = 'ab'.repeat(32);
    const { encrypt } = require('../utils/crypto');
    const original = {
      findOneAndUpdate: Payout.findOneAndUpdate, findOne: Payout.findOne, updateOne: Payout.updateOne, findById: Payout.findById,
      userFindById: User.findById, createContact: rx.createContact,
      createFundAccount: rx.createFundAccount, createPayout: rx.createPayout
    };
    const record = {
      _id: 'a'.repeat(24), userId: 'b'.repeat(24), amountPaise: 12500, method: 'bank',
      provider: 'razorpayx', status: 'processing', destinationEnc: encrypt(JSON.stringify({
        holder: 'Creator Name', account: '123456789012', ifsc: 'SBIN0001234'
      })), idempotencyKey: 'stable-idempotency-key', fundAccountId: '', gatewayPayoutId: ''
    };
    const query = value => ({ select() { return this; }, lean() { return Promise.resolve(value); } });
    const payoutCalls = [];
    try {
      Payout.findOneAndUpdate = (filter, update) => {
        if (filter.status && (typeof filter.status === 'string'
          ? filter.status !== record.status
          : !filter.status.$in?.includes(record.status))) return query(null);
        if (filter.$or && record.settlementSource === 'manual') return query(null);
        Object.assign(record, update.$set);
        return query(record);
      };
      Payout.findOne = () => query(record);
      Payout.updateOne = async (filter, update) => { Object.assign(record, update.$set); return { modifiedCount: 1 }; };
      Payout.findById = () => query(record);
      User.findById = () => ({ select() { return this; }, lean: async () => ({ name: 'Creator Name', email: 'creator@example.com', phone: '9876543210' }) });
      rx.createContact = async input => { payoutCalls.push(['contact', input]); return { id: 'cont_auto' }; };
      rx.createFundAccount = async input => { payoutCalls.push(['fund', input]); return { id: 'fa_auto' }; };
      rx.createPayout = async input => { payoutCalls.push(['payout', input]); return { id: 'pout_auto', status: 'queued' }; };
      const result = await dispatchAutomaticPayout(record._id);
      assert.strictEqual(result.status, 'processing');
      assert.strictEqual(record.gatewayPayoutId, 'pout_auto');
      assert.strictEqual(record.fundAccountId, 'fa_auto');
      assert.strictEqual(payoutCalls[2][1].idempotencyKey, 'stable-idempotency-key');
      const webhookUpdated = await handleRazorpayXPayoutWebhook({
        id: 'pout_auto', reference_id: record._id, status: 'processed', utr: '123456789012'
      }, 'payout.processed');
      assert.strictEqual(webhookUpdated, true);
      assert.strictEqual(record.status, 'paid');
      assert.strictEqual(record.settlementSource, 'razorpayx');
      assert.strictEqual(record.reference, '123456789012');
      record.settlementSource = 'manual';
      record.status = 'paid';
      const reversedManualTransfer = await handleRazorpayXPayoutWebhook({
        id: 'pout_auto', reference_id: record._id, status: 'reversed'
      }, 'payout.reversed');
      assert.strictEqual(reversedManualTransfer, false);
      console.log('PASS  automatic creator payout stores its payee, fund account and idempotent gateway request');
      console.log('PASS  payout webhook confirms UTR and cannot reverse a manually settled payout');
      checks++;
      checks++;
    } finally {
      Payout.findOneAndUpdate = original.findOneAndUpdate;
      Payout.findOne = original.findOne;
      Payout.updateOne = original.updateOne;
      Payout.findById = original.findById;
      User.findById = original.userFindById;
      rx.createContact = original.createContact;
      rx.createFundAccount = original.createFundAccount;
      rx.createPayout = original.createPayout;
    }

    global.fetch = async () => ({
      ok: false, status: 422,
      text: async () => JSON.stringify({ error: { description: 'Invalid fund account' } })
    });
    await assert.rejects(
      rx.createPayout({ fundAccountId: 'fa_bad', amountPaise: 5000, payoutId: 'b'.repeat(24), method: 'upi', idempotencyKey: 'idempotent' }),
      error => error.status === 422 && /Invalid fund account/.test(error.message)
    );
  } finally {
    global.fetch = originalFetch;
  }
  console.log(`RazorpayX payout self-test passed (${checks + 1} integration checks).`);
}

main().catch(error => { console.error(error); process.exitCode = 1; });

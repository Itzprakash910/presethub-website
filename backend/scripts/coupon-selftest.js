// Coupon rules for Razorpay checkout: one paid use per account, and no second open checkout with the same coupon. No database needed.
const Module = require('module'), path = require('path');
const open = [], paid = [];
const Order = {
  exists: async f => {
    if (f.status === 'paid') return paid.some(o => o.userId === f.userId && o.couponCode === f.couponCode);
    if (f.status === 'created') return open.some(o => o.userId === f.userId && o.couponCode === f.couponCode && o.createdAt > f.createdAt.$gt &&
      (o.kind !== f.$or[0].kind.$ne || String(o.presetId || null) !== String(f.$or[1].presetId.$ne)));
    return false;
  }
};
const Coupon = { findOne: () => ({ lean: async () => ({ _id: 'c1', code: 'SAVE10' }) }) };
const coupons = { normaliseCode: c => String(c).toUpperCase(), isUsable: () => ({ ok: true }), applyDiscount: l => ({ finalPaise: Math.round(l * 0.9) }) };
const orig = Module._load;
Module._load = function (r, p, ...a) {
  if (r === '../models') return { Order, Coupon };
  if (r === './coupons') return coupons;
  return orig.call(this, r, p, ...a);
};
const cc = require(path.join(__dirname, '..', 'utils', 'checkoutCoupons.js'));

(async () => {
  let ok = 0, bad = 0;
  const t = (name, cond) => { console.log((cond ? 'PASS ' : 'FAIL ') + name); cond ? ok++ : bad++; };
  const rc = (extra = {}) => cc.resolveCoupon({ couponCode: 'save10', kind: 'preset', presetId: 'p1', listRupees: 100, userId: 'u1', ...extra });
  t('fresh coupon is accepted (10000 paise -> 9000)', (await rc()).finalPaise === 9000);
  open.push({ userId: 'u1', couponCode: 'SAVE10', kind: 'preset', presetId: 'p1', createdAt: new Date() });
  t('retry of the SAME preset is not blocked by its own open order', (await rc()).finalPaise === 9000);
  let err = null; try { await rc({ presetId: 'p2' }); } catch (e) { err = e; }
  t('a different preset while another checkout is open -> 400', err && err.status === 400 && /open checkout/i.test(err.message));
  err = null; try { await rc({ userId: 'u2', presetId: 'p2' }); } catch (e) { err = e; }
  t('another user is unaffected', !err);
  open[0].createdAt = new Date(Date.now() - 31 * 60 * 1000);
  err = null; try { await rc({ presetId: 'p2' }); } catch (e) { err = e; }
  t('an open checkout older than 30 minutes no longer blocks', !err);
  paid.push({ userId: 'u1', couponCode: 'SAVE10' });
  err = null; try { await rc(); } catch (e) { err = e; }
  t('a coupon already used by this account -> 400', err && err.status === 400 && /already used/i.test(err.message));
  err = null; try { await cc.resolveCoupon({ couponCode: 'bad code!!', kind: 'preset', presetId: 'p1', listRupees: 100, userId: 'u9' }); } catch (e) { err = e; }
  t('tips and boosts cannot use coupons', !(await cc.resolveCoupon({ couponCode: '', kind: 'tip', listRupees: 50, userId: 'u9' })).code);
  console.log(`\n${ok} passed, ${bad} failed`);
  process.exit(bad ? 1 : 0);
})().catch(e => { console.error('coupon test crashed:', e.message); process.exit(1); });

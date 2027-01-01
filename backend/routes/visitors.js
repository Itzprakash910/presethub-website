const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();

// Anonymous daily counter: one number per day, no IP, cookie or user data is stored.
const SiteVisit = mongoose.model('SiteVisit', new mongoose.Schema({ day: { type: String, unique: true }, count: { type: Number, default: 0 } }));
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

async function totals() {
  const [sum, row] = await Promise.all([SiteVisit.aggregate([{ $group: { _id: null, n: { $sum: '$count' } } }]), SiteVisit.findOne({ day: today() }).lean()]);
  return { total: sum[0]?.n || 0, today: row?.count || 0 };
}
router.get('/', async (_req, res, next) => { try { res.json(await totals()); } catch (e) { next(e); } });
router.post('/', async (_req, res, next) => {
  try {
    await SiteVisit.updateOne({ day: today() }, { $inc: { count: 1 } }, { upsert: true });
    res.json(await totals());
  } catch (e) { next(e); }
});
module.exports = router;

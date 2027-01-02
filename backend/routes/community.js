const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();
const auth = require('../middleware/auth');
const { textPostLimiter } = require('../utils/security');
const { requireVerifiedEmail } = require('../utils/emailVerification');
const { PRESET_LOOKUP, presetScore } = require('../utils/ranking');
const { Preset, User, Download } = require('../models');

const PresetRequest = mongoose.model('PresetRequest', new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, index: true },
  author: String,
  text: { type: String, maxlength: 140 },
  votes: { type: [mongoose.Schema.Types.ObjectId], default: [] }
}, { timestamps: true }));

const card = p => ({ id: String(p._id), name: p.name, author: p.author, image: p.previewImage || '', price: p.price || 0 });
const FIELDS = 'name author previewImage price';

router.get('/', async (_req, res, next) => {
  try {
    const since = new Date(Date.now() - 7 * 864e5);
    const [top, requests] = await Promise.all([
      Preset.aggregate([{ $match: { status: 'approved', createdAt: { $gte: since } } }, PRESET_LOOKUP, { $addFields: { rankScore: presetScore } }, { $sort: { rankScore: -1, createdAt: -1 } }, { $limit: 1 }]),
      PresetRequest.aggregate([{ $addFields: { count: { $size: '$votes' } } }, { $sort: { count: -1, createdAt: -1 } }, { $limit: 10 }])
    ]);
    res.json({ weekly: top[0] ? card(top[0]) : null, requests: requests.map(r => ({ id: String(r._id), text: r.text, author: r.author, votes: r.count })) });
  } catch (e) { next(e); }
});

// Suggestions from the categories the person liked or downloaded, plus a reminder about unfinished uploads.
router.get('/me', auth, async (req, res, next) => {
  try {
    const downloaded = await Download.find({ userId: req.user.id }).sort({ createdAt: -1 }).limit(30).select('presetId').lean();
    const seen = await Preset.find({ $or: [{ likes: req.user.id }, { _id: { $in: downloaded.map(d => d.presetId) } }] }).limit(50).select('category').lean();
    const categories = [...new Set(seen.map(p => p.category))];
    const [forYou, drafts] = await Promise.all([
      categories.length ? Preset.find({ status: 'approved', category: { $in: categories }, authorId: { $ne: req.user.id }, _id: { $nin: seen.map(p => p._id) } }).sort({ downloads: -1 }).limit(6).select(FIELDS).lean() : [],
      Preset.find({ authorId: req.user.id, $or: [{ description: '' }, { previewImage: '' }] }).limit(3).select('name').lean()
    ]);
    res.json({ forYou: forYou.map(card), drafts: drafts.map(p => ({ id: String(p._id), name: p.name })) });
  } catch (e) { next(e); }
});

router.post('/requests', auth, requireVerifiedEmail, textPostLimiter, async (req, res, next) => {
  try {
    const text = String(req.body.text || '').replace(/\s+/g, ' ').trim();
    if (text.length < 5 || text.length > 140 || /https?:|www\./i.test(text)) return res.status(400).json({ error: 'Write 5 to 140 characters, without links.' });
    if (await PresetRequest.countDocuments({ userId: req.user.id }) >= 5) return res.status(400).json({ error: 'You can keep 5 requests. Delete one first.' });
    const user = await User.findById(req.user.id).select('name').lean();
    await PresetRequest.create({ userId: req.user.id, author: user?.name || 'User', text });
    res.status(201).json({ ok: true });
  } catch (e) { next(e); }
});

router.post('/requests/:id/vote', auth, textPostLimiter, async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ error: 'Invalid ID' });
    await PresetRequest.updateOne({ _id: req.params.id }, { $addToSet: { votes: req.user.id } });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// The writer can delete their own request; an admin can delete any.
router.delete('/requests/:id', auth, async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ error: 'Invalid ID' });
    const me = await User.findById(req.user.id).select('role').lean();
    const r = await PresetRequest.deleteOne({ _id: req.params.id, ...(me?.role === 'admin' ? {} : { userId: req.user.id }) });
    if (!r.deletedCount) return res.status(403).json({ error: 'You cannot delete this request.' });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

module.exports = router;

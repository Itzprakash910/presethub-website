const { PRESET_LOOKUP, presetScore } = require('../utils/ranking');
const express = require('express');
const mongoose = require('mongoose');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const auth = require('../middleware/auth');
const { optionalAuth } = require('../middleware/auth');
const { Preset, User, Download, Share, Order } = require('../models');
const { uploadFields, bulkUploadFields, uploadConcurrency, validateParsedUploads, safeImageContentType } = require('../middleware/upload');
const { uploadToMongo, deleteFromMongo, getStoredFileStream } = require('../config/mongoStorage');
const jwt = require('jsonwebtoken');
const { validate, presetValidation } = require('../utils/validators');
const { createNotification, evaluateAchievements } = require('../utils/notifications');
const { notifyMentions } = require('../utils/mentions');
const { checkPresetViral } = require('../utils/viral');
const { isProUser } = require('../utils/plans');
const { uploadLimiter, bulkLimiter } = require('../utils/security');
const { canDownloadPreset } = require('../utils/presetAccess');

const { seenRecently } = require('../utils/dedupe');
const SHARE_PLATFORMS = new Set(['whatsapp', 'telegram', 'facebook', 'twitter', 'x', 'instagram', 'linkedin', 'pinterest', 'reddit', 'email', 'sms', 'copy', 'native', 'link', 'menu', 'unknown', 'other']);
const cleanPlatform = v => { const p = String(v || '').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 40); return SHARE_PLATFORMS.has(p) ? p : 'other'; };

const router = express.Router();
const SITE_URL = (process.env.CLIENT_URL || 'https://presethub.site').replace(/\/+$/, '');

function escapeRegex(v) { return String(v || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function safeFilename(v) {
  return String(v || 'preset').replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 100) || 'preset';
}

function slugify(v) {
  return String(v || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'preset';
}


function publicAssetUrl(value) {
  const v = String(value || '').trim();
  if (!v) return `${SITE_URL}/assets/images/og-image.png`;
  if (/^https?:\/\//i.test(v)) return v;
  if (v.startsWith('/')) return `${SITE_URL}${v}`;
  if (v.startsWith('uploads/')) return `${SITE_URL}/${v}`;
  if (v.startsWith('/media/')) return `${SITE_URL}${v}`;
  if (v.startsWith('media/')) return `${SITE_URL}/${v}`;
  if (v.startsWith('previews/') || v.startsWith('presets/') || v.startsWith('avatars/')) return `${SITE_URL}/uploads/${v}`;
  return `${SITE_URL}/assets/images/og-image.png`;
}

// 0 = free. Paid presets must be inside the range checkout accepts (₹1 to ₹1,00,000).
function cleanPrice(v) {
  const n = Math.round((parseFloat(v) || 0) * 100) / 100;
  return n <= 0 ? 0 : Math.min(100000, Math.max(1, n));
}

function toPublicPreset(p) {
  return {
    id: p._id.toString(),
    name: p.name,
    description: p.description || '',
    category: p.category || 'General',
    tags: Array.isArray(p.tags) ? p.tags.slice(0, 10) : [],
    price: Number(p.price || 0),
    author: p.author || 'Creator',
    authorId: p.authorId?.toString() || '',
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    downloads: Number(p.downloads || 0),
    avgRating: Number(p.avgRating || 0),
    reviews: (p.reviews || []).map(r => ({
      id: r._id.toString(), userName: r.userName, rating: r.rating,
      comment: r.comment, createdAt: r.createdAt, helpful: r.helpful || 0
    })),
    previewImage: publicAssetUrl(p.previewImage),
    beforeImage: publicAssetUrl(p.beforeImage),
    views: Number(p.views || 0),
    likesCount: (p.likes || []).length,
    shares: Number(p.shares || 0),
    commentsCount: Number(p.commentsCount || 0),
    featuredScore: Number(p.featuredScore || 0)
  };
}

// ===== GET ALL PRESETS =====
router.get('/', async (req, res) => {
  // Query values must be plain strings: ?category[$ne]=x would otherwise reach MongoDB as an operator object.
  const str = v => (typeof v === 'string' ? v : '');
  const category = str(req.query.category).slice(0, 60);
  const price = str(req.query.price), rating = str(req.query.rating), sort = str(req.query.sort), q = str(req.query.q);
  const page = req.query.page, limit = req.query.limit ?? 20;
  const filter = { status: 'approved' };

  if (q) {
    const safeQ = escapeRegex(q).slice(0, 100);
    filter.$or = [
      { name: { $regex: safeQ, $options: 'i' } },
      { author: { $regex: safeQ, $options: 'i' } },
      { tags: { $in: [new RegExp(safeQ, 'i')] } },
      { description: { $regex: safeQ, $options: 'i' } }
    ];
  }
  if (category) filter.category = category;
  if (price === 'free') filter.price = 0;
  if (price === 'paid') filter.price = { $gt: 0 };
  if (rating && Number.isFinite(parseFloat(rating))) filter.avgRating = { $gte: parseFloat(rating) };

  let sortObj = { createdAt: -1 };
  if (sort === 'popular') sortObj = { downloads: -1 };
  else if (sort === 'rating') sortObj = { avgRating: -1 };
  else if (sort === 'price-low') sortObj = { price: 1 };
  else if (sort === 'price-high') sortObj = { price: -1 };

  const p = Math.max(1, parseInt(page, 10) || 1);
  const l = Math.min(50, Math.max(1, parseInt(limit, 10) || 20));

  // Boosted presets come first on page 1 of an unfiltered list.
  const plain = p === 1 && !q && !category && !price && !rating;
  const boosted = plain ? await Preset.find({ status: 'approved', boostUntil: { $gt: new Date() } }).sort({ boostUntil: -1 }).limit(6).lean() : [];
  const boostedIds = boosted.map(b => b._id);
  if (boostedIds.length) filter._id = { $nin: boostedIds };
  const [presetsRaw, total] = await Promise.all([
    sort === 'top'
      ? Preset.aggregate([{ $match: filter }, PRESET_LOOKUP, { $addFields: { rankScore: presetScore } }, { $sort: { rankScore: -1, createdAt: -1, _id: -1 } }, { $skip: (p - 1) * l }, { $limit: l }, { $project: { commentDocs: 0 } }])
      : Preset.find(filter).sort(sortObj).skip((p - 1) * l).limit(l).lean(),
    Preset.countDocuments(filter)
  ]);
  const presets = [...boosted.map(b => ({ ...b, boosted: true })), ...presetsRaw].slice(0, l);

  res.json({
    presets: presets.map(x => ({ ...toPublicPreset(x), boosted: !!x.boosted })),
    total, page: p, totalPages: Math.ceil(total / l), limit: l
  });
});

// ===== SMART SEARCH =====
router.get('/search', async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 2) return res.json([]);
  const safeQ = escapeRegex(q).slice(0, 100);
  const presets = await Preset.find({
    status: 'approved',
    $or: [
      { name: { $regex: safeQ, $options: 'i' } },
      { author: { $regex: safeQ, $options: 'i' } },
      { tags: { $in: [new RegExp(safeQ, 'i')] } },
      { description: { $regex: safeQ, $options: 'i' } }
    ]
  }).limit(10).lean();
  res.json(presets.map(toPublicPreset));
});

// ===== BULK UPLOAD (BEFORE /:id) =====
router.post('/bulk', auth, require('../utils/emailVerification').requireVerifiedEmail, uploadLimiter, uploadConcurrency, bulkUploadFields, async (req, res) => {
  try {
    validateParsedUploads(req);
    const user = await User.findById(req.user.id).select('name').lean();
    if (!user) return res.status(404).json({ error: 'User not found' });

    const presetFiles = req.files?.files || [];
    const previewFiles = req.files?.previewImages || [];

    if (presetFiles.length === 0) return res.status(400).json({ error: 'No preset files uploaded' });
    if (presetFiles.length > 8) return res.status(400).json({ error: 'Max 8 presets per bulk upload' });

    const common = {
      category: (req.body.category || 'General').trim().slice(0, 50),
      price: cleanPrice(req.body.price),
      description: (req.body.description || '').trim().slice(0, 500),
      tags: String(req.body.tags || '').split(',').map(t => t.trim().toLowerCase()).filter(Boolean).slice(0, 10)
    };

    const previewMap = {};
    for (const p of previewFiles) {
      const base = path.basename(p.originalname, path.extname(p.originalname)).toLowerCase();
      previewMap[base] = p;
    }

    const batchId = String(req.body.batchId || `batch-${Date.now()}-${uuidv4()}`).slice(0, 120);
    const created = [], failed = [];

    for (let i = 0; i < presetFiles.length; i++) {
      const file = presetFiles[i];
      let createdFileUrl = '';
      let createdPreviewUrl = '';
      let fileStorageKey = '', previewStorageKey = '';
      try {
        const fileBase = path.basename(file.originalname, path.extname(file.originalname)).toLowerCase();
        const displayName = path.basename(file.originalname, path.extname(file.originalname))
          .replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100) || 'Untitled Preset';
        const uploadId = `${req.user.id}:${batchId}:${i}`;

        const existing = await Preset.findOne({ uploadId }).lean();
        if (existing) {
          created.push({ id: existing._id.toString(), name: existing.name, hasPreview: !!existing.previewImage, resumed: true });
          continue;
        }

        const previewFile = previewMap[fileBase] || previewFiles[i];

        const fileKey = fileStorageKey = `presets/${uuidv4()}${path.extname(file.originalname)}`;
        const fileUrl = await uploadToMongo(file.buffer, fileKey, 'application/octet-stream', { kind: 'preset', presetUpload: true, userId: req.user.id, title: file.originalname });
        createdFileUrl = fileUrl;

        let previewImage = '';
        if (previewFile) {
          const pKey = previewStorageKey = `previews/${uuidv4()}${path.extname(previewFile.originalname)}`;
          previewImage = await uploadToMongo(previewFile.buffer, pKey, safeImageContentType(previewFile), { kind: 'preview', userId: req.user.id, title: file.originalname });
          createdPreviewUrl = previewImage;
          delete previewMap[fileBase];
        }

        const preset = await Preset.create({
          name: displayName,
          description: common.description || `Lightroom preset: ${displayName}`,
          category: common.category,
          tags: common.tags,
          price: common.price,
          author: user.name,
          authorId: user._id,
          fileUrl, previewImage, fileStorageKey, previewStorageKey,
          size: file.size,
          originalName: file.originalname,
          status: 'approved',
          bulkUploadBatch: batchId,
          uploadId
        });

        created.push({ id: preset._id.toString(), name: preset.name, hasPreview: !!previewImage });
      } catch (err) {
        await Promise.all([createdFileUrl ? deleteFromMongo(createdFileUrl).catch(() => {}) : Promise.resolve(), createdPreviewUrl ? deleteFromMongo(createdPreviewUrl).catch(() => {}) : Promise.resolve()]);
        console.error('Bulk file failed:', file.originalname, err.message);
        failed.push({ file: file.originalname, error: err.message });
      }
    }

    if (created.length) {
      await createNotification(req.user.id, 'upload', `✅ ${created.length} preset(s) are live now on PresetHub.`, '/?action=profile', 'Presets published');
      evaluateAchievements(req.user.id).catch(() => {});
    }
    res.status(201).json({
      success: true,
      created: created.length,
      failed: failed.length,
      presets: created,
      errors: failed,
      message: `${created.length} preset(s) published successfully`
    });
  } catch (err) {
    console.error('Bulk upload error:', err);
    if (err?.status === 400 || err?.code === 'INVALID_UPLOAD' || err?.code === 'LIMIT_TOTAL_SIZE') {
      return res.status(400).json({ error: err.message });
    }
    res.status(500).json({ error: 'Bulk upload failed' });
  }
});

// ===== FEATURED / TRENDING =====
const featuredCache = new Map(); // limit -> { at, rows }
router.get('/featured', async (req, res) => {
  try {
    const limit = Math.min(24, Math.max(1, parseInt(req.query.limit) || 8));
    const hit = featuredCache.get(limit);
    if (hit && Date.now() - hit.at < 60 * 1000) { res.set('Cache-Control', 'public, max-age=60'); return res.json(hit.rows); }
    const rows = await Preset.aggregate([
      { $match: { status: 'approved' } },
      { $lookup: { from: 'comments', localField: '_id', foreignField: 'presetId', as: 'commentDocs' } },
      { $addFields: {
        commentsCount: { $size: '$commentDocs' },
        likesCount: { $size: { $ifNull: ['$likes', []] } },
        featuredScore: { $add: [
          { $multiply: [{ $ifNull: ['$avgRating', 0] }, 20] },
          { $multiply: [{ $ln: { $add: [{ $ifNull: ['$views', 0] }, 1] } }, 4] },
          { $multiply: [{ $ln: { $add: [{ $size: { $ifNull: ['$likes', []] } }, 1] } }, 8] },
          { $multiply: [{ $ln: { $add: [{ $ifNull: ['$shares', 0] }, 1] } }, 6] },
          { $multiply: [{ $ln: { $add: [{ $size: '$commentDocs' }, 1] } }, 5] },
          { $multiply: [{ $ln: { $add: [{ $ifNull: ['$downloads', 0] }, 1] } }, 2] }
        ] }
      } },
      { $sort: { featuredScore: -1, updatedAt: -1 } },
      { $limit: limit },
      { $project: { commentDocs: 0 } }
    ]);
    const out = rows.map(toPublicPreset);
    featuredCache.set(limit, { at: Date.now(), rows: out });
    res.set('Cache-Control', 'public, max-age=60');
    res.json(out);
  } catch (err) {
    console.error('Featured presets error:', err);
    res.status(500).json({ error: 'Could not load featured presets' });
  }
});

// ===== GLOBAL SEARCH =====
router.get('/global-search', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    if (q.length < 2) return res.json({ presets: [], users: [], categories: [], tags: [] });
    const safeQ = escapeRegex(q).slice(0, 80);
    const rx = new RegExp(safeQ, 'i');
    const [presets, users, categoryDocs, tagDocs] = await Promise.all([
      Preset.find({ status: 'approved', $or: [
        { name: rx }, { author: rx }, { description: rx }, { category: rx }, { tags: { $in: [rx] } }
      ] }).sort({ downloads: -1, updatedAt: -1 }).limit(12).lean(),
      User.find({ status: 'active', $or: [{ name: rx }, { username: rx }] }).select('name username avatar followers').limit(8).lean(),
      Preset.aggregate([{ $match: { status: 'approved', category: rx } }, { $group: { _id: '$category', count: { $sum: 1 } } }, { $sort: { count: -1 } }, { $limit: 8 }]),
      Preset.aggregate([{ $match: { status: 'approved', tags: { $elemMatch: { $regex: safeQ, $options: 'i' } } } }, { $unwind: '$tags' }, { $match: { tags: { $regex: safeQ, $options: 'i' } } }, { $group: { _id: '$tags', count: { $sum: 1 } } }, { $sort: { count: -1 } }, { $limit: 12 }])
    ]);
    res.json({
      presets: presets.map(toPublicPreset),
      users: users.map(u => ({ id: u._id.toString(), name: u.name, username: u.username, avatar: u.avatar, followers: (u.followers || []).length })),
      categories: categoryDocs.map(x => ({ name: x._id, count: x.count })),
      tags: tagDocs.map(x => ({ name: x._id, count: x.count }))
    });
  } catch (err) {
    console.error('Global search error:', err);
    res.status(500).json({ error: 'Search failed' });
  }
});

// ===== GET SINGLE =====
// Category list for the homepage: [[name, count], ...] (approved presets only).
router.get('/categories', async (req, res) => {
  const rows = await Preset.aggregate([
    { $match: { status: 'approved', category: { $nin: [null, ''] } } },
    { $group: { _id: '$category', count: { $sum: 1 } } },
    { $sort: { count: -1, _id: 1 } },
    { $limit: 40 }
  ]);
  res.set('Cache-Control', 'public, max-age=300');
  res.json(rows.map(r => [r._id, r.count]));
});

router.get('/:id', async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id))
    return res.status(400).json({ error: 'Invalid ID' });
  const preset = await Preset.findOne({ _id: req.params.id, status: 'approved' }).lean();
  if (!preset) return res.status(404).json({ error: 'Preset not found' });
  res.json(toPublicPreset(preset));
});

// ===== SINGLE UPLOAD =====
router.post('/', auth, require('../utils/emailVerification').requireVerifiedEmail, uploadLimiter, uploadConcurrency, uploadFields, validate(presetValidation), async (req, res) => {
  let fileStorageKey = '';
  let previewStorageKey = '';
  let beforeStorageKey = '';
  try {
    validateParsedUploads(req);
    if (!req.files?.file?.[0]) return res.status(400).json({ error: 'Select a preset file to upload.' });
    if (req.files?.beforeImage?.[0] && !req.files?.previewImage?.[0]) return res.status(400).json({ error: 'Add a preview (after) image along with the before photo.' });
    const { name, description, category, tags, price } = req.body;
    const uploadId = String(req.body.uploadId || '').trim().slice(0, 100);
    const scopedUploadId = uploadId ? `${req.user.id}:${uploadId}` : '';
    if (scopedUploadId) {
      const existing = await Preset.findOne({ uploadId: scopedUploadId, authorId: req.user.id }).lean();
      if (existing) return res.status(200).json({ ...toPublicPreset(existing), resumed: true });
    }
    const user = await User.findById(req.user.id).select('name').lean();
    if (!user) return res.status(404).json({ error: 'User not found' });

    const file = req.files?.file?.[0];
    const preview = req.files?.previewImage?.[0];
    let fileUrl = '', previewImage = '';

    if (file) {
      fileStorageKey = `presets/${uuidv4()}${path.extname(file.originalname).toLowerCase()}`;
      fileUrl = await uploadToMongo(file.buffer, fileStorageKey, 'application/octet-stream', { kind: 'preset', userId: req.user.id, title: req.body.name });
    }
    if (preview) {
      previewStorageKey = `previews/${uuidv4()}${path.extname(preview.originalname).toLowerCase()}`;
      previewImage = await uploadToMongo(preview.buffer, previewStorageKey, safeImageContentType(preview), { kind: 'preview', userId: req.user.id, title: req.body.name });
    }

    const before = req.files?.beforeImage?.[0];
    let beforeImage = '';
    if (before) {
      beforeStorageKey = `previews/${uuidv4()}${path.extname(before.originalname).toLowerCase()}`;
      beforeImage = await uploadToMongo(before.buffer, beforeStorageKey, safeImageContentType(before), { kind: 'preview', userId: req.user.id, title: req.body.name });
    }

    const preset = await Preset.create({
      beforeImage, beforeStorageKey,
      name,
      description: description || '',
      category: category || 'General',
      tags: tags ? (typeof tags === 'string' ? tags.split(',') : (Array.isArray(tags) ? tags : [])).map(t => String(t).trim().toLowerCase().slice(0, 30)).filter(Boolean).slice(0, 10) : [],
      price: cleanPrice(price),
      author: user.name,
      authorId: user._id,
      fileUrl, fileStorageKey, previewImage, previewStorageKey,
      status: 'approved',
      size: file ? file.size : 0,
      originalName: file ? file.originalname : '',
      uploadId: scopedUploadId || undefined
    });

    await createNotification(req.user.id, 'upload', `✅ Your preset “${preset.name}” is live now and visible on PresetHub.`, `/preset/${preset._id}/${slugify(preset.name)}/`, 'Preset published');
    await notifyMentions({ text: `${preset.name}\n${preset.description || ''}`, authorId: req.user.id, link: `/preset/${preset._id}/${slugify(preset.name)}/`, context: 'a preset description' });
    res.status(201).json({ ...toPublicPreset(preset.toObject()), fileUrl: preset.fileUrl, originalName: preset.originalName, published: true });
  } catch (err) {
    console.error('Upload error:', err);
    // Nothing was published, so remove whatever was already stored.
    if (err?.code !== 11000) await Promise.all([fileStorageKey, previewStorageKey, beforeStorageKey].filter(Boolean).map(k => deleteFromMongo(k).catch(() => {})));
    if (err?.status === 400 || err?.code === 'INVALID_UPLOAD' || err?.code === 'LIMIT_TOTAL_SIZE') {
      return res.status(400).json({ error: err.message });
    }
    if (err?.code === 11000 && req.body?.uploadId) {
      const existing = await Preset.findOne({ uploadId: `${req.user.id}:${String(req.body.uploadId).trim().slice(0, 100)}`, authorId: req.user.id }).lean().catch(() => null);
      if (existing) {
        await Promise.all([
          fileStorageKey ? deleteFromMongo(fileStorageKey).catch(() => {}) : Promise.resolve(),
          previewStorageKey ? deleteFromMongo(previewStorageKey).catch(() => {}) : Promise.resolve(),
          beforeStorageKey ? deleteFromMongo(beforeStorageKey).catch(() => {}) : Promise.resolve()
        ]);
        return res.status(200).json({ ...toPublicPreset(existing), resumed: true });
      }
    }
    if (err?.code === 11000) return res.status(409).json({ error: 'This upload was already processed.', code: 'DUPLICATE_KEY' });
    res.status(500).json({ error: 'Upload failed' });
  }
});

// ===== SECURE DOWNLOAD =====
// The API never returns the storage URL. It issues a short-lived signed ticket,
// then streams the file after re-checking ownership/purchase permissions.
router.post('/:id/download', optionalAuth, async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ error: 'Invalid ID' });
  const preset = await Preset.findOne({ _id: req.params.id, status: 'approved' });
  if (!preset) return res.status(404).json({ error: 'Preset not found' });

  let hasPaidOrder = false;
  if (req.user && Number(preset.price || 0) > 0 && preset.authorId.toString() !== req.user.id && req.user.role !== 'admin') {
    hasPaidOrder = Boolean(await Order.exists({ presetId: preset._id, userId: req.user.id, status: 'paid' }));
  }
  if (!canDownloadPreset({ preset, userId: req.user?.id, userRole: req.user?.role, hasPaidOrder })) {
    if (!req.user) return res.status(401).json({ error: 'Please log in to purchase or download paid presets' });
    return res.status(403).json({ error: 'Please purchase this preset first' });
  }

  if (!preset.fileUrl) return res.status(404).json({ error: 'Preset file missing' });

  let counted = true;
  // Visitors who are not logged in: count one download per visitor and preset every 30 minutes.
  if (!req.user && seenRecently(`dl:${req.ip}:${preset._id}`, 30 * 60 * 1000)) counted = false;
  if (req.user) {
    const existingDownload = await Download.exists({ userId: req.user.id, presetId: preset._id });
    counted = !existingDownload;
    if (counted) {
      try { await Download.create({ userId: req.user.id, presetId: preset._id }); }
      catch (e) { if (e?.code === 11000) counted = false; else throw e; }
    }
    if (counted && preset.authorId.toString() !== req.user.id) {
      const user = await User.findById(req.user.id).select('name username').lean();
      await createNotification(preset.authorId, 'download', `⬇️ ${user?.name || user?.username || 'Someone'} downloaded your preset “${preset.name}”.`, `/preset/${preset._id}`, 'Preset download');
      evaluateAchievements(preset.authorId).catch(() => {});
    }
  }
  if (counted) {
    const fresh = await Preset.findByIdAndUpdate(preset._id, { $inc: { downloads: 1 } }, { new: true, projection: { downloads: 1 } }).lean();
    preset.downloads = fresh?.downloads || preset.downloads || 0;
    checkPresetViral(preset._id);
  }

  const token = jwt.sign(
    { purpose: 'preset-download', presetId: preset._id.toString(), userId: req.user?.id || null, ver: req.user ? Number((await User.findById(req.user.id).select('sessionVersion').lean())?.sessionVersion || 0) : 0 },
    process.env.JWT_SECRET,
    { expiresIn: '2m', algorithm: 'HS256' }
  );
  res.json({
    downloadUrl: `${SITE_URL}/api/presets/${preset._id}/file?token=${encodeURIComponent(token)}`,
    originalName: safeFilename(preset.originalName || `${slugify(preset.name)}.xmp`)
  });
});

router.get('/:id/file', async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).end();
    const payload = jwt.verify(String(req.query.token || ''), process.env.JWT_SECRET, { algorithms: ['HS256'] });
    if (payload.purpose !== 'preset-download' || payload.presetId !== req.params.id) return res.status(403).end();

    const preset = await Preset.findOne({ _id: req.params.id, status: 'approved' }).lean();
    if (!preset || !preset.fileUrl) return res.status(404).end();

    let ticketUser = null;
    if (payload.userId) {
      if (!mongoose.Types.ObjectId.isValid(payload.userId)) return res.status(403).end();
      ticketUser = await User.findById(payload.userId).select('status sessionVersion role').lean();
      if (!ticketUser || ticketUser.status === 'blocked' || ticketUser.status === 'deactivated') return res.status(403).end();
      if (Number.isInteger(payload.ver) && Number(payload.ver) !== Number(ticketUser.sessionVersion || 0)) return res.status(403).end();
    }

    let hasPaidOrder = false;
    if (payload.userId && Number(preset.price || 0) > 0 &&
        String(preset.authorId) !== String(payload.userId) && ticketUser.role !== 'admin') {
      hasPaidOrder = Boolean(await Order.exists({ presetId: preset._id, userId: payload.userId, status: 'paid' }));
    }
    if (!canDownloadPreset({ preset, userId: payload.userId, userRole: ticketUser?.role, hasPaidOrder })) {
      return payload.userId ? res.status(403).end() : res.status(401).end();
    }

    const stored = await getStoredFileStream(preset.fileUrl, preset.fileStorageKey, safeFilename(preset.originalName || `${slugify(preset.name)}.xmp`));
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFilename(stored.filename)}"`);
    if (stored.length) res.setHeader('Content-Length', String(stored.length));
    stored.stream.on('error', next).pipe(res);
  } catch (err) {
    if (err?.name === 'TokenExpiredError' || err?.name === 'JsonWebTokenError') return res.status(403).end();
    next(err);
  }
});

// ===== BULK DOWNLOAD =====
router.post('/bulk-download', auth, bulkLimiter, async (req, res) => {
  const bulkUser = await User.findById(req.user.id).select('subscription').lean();
  const bulkLimit = isProUser(bulkUser) ? 30 : 10;
  const ids = Array.isArray(req.body?.ids) ? [...new Set(req.body.ids.map(String))].slice(0, bulkLimit) : [];
  if (!ids.length) return res.status(400).json({ error: 'Select at least one preset' });
  const validIds = ids.filter(id => mongoose.Types.ObjectId.isValid(id));
  if (!validIds.length) return res.status(400).json({ error: 'No valid preset IDs' });
  const presets = await Preset.find({ _id: { $in: validIds }, status: 'approved' }).lean();
  const paidIds = presets.filter(p => !canDownloadPreset({ preset: p, userId: req.user.id, userRole: req.user.role })).map(p => p._id);
  let paid = [];
  if (paidIds.length) paid = await Order.find({ userId: req.user.id, presetId: { $in: paidIds }, status: 'paid' }).select('presetId').lean();
  const owned = new Set(paid.map(o => o.presetId.toString()));
  const downloads = [];
  const skipped = [];
  const downloadUser = await User.findById(req.user.id).select('sessionVersion').lean();
  const sessionVersion = Number(downloadUser?.sessionVersion || 0);
  for (const p of presets) {
    if (!canDownloadPreset({ preset: p, userId: req.user.id, userRole: req.user.role, hasPaidOrder: owned.has(p._id.toString()) })) {
      skipped.push({ id: p._id.toString(), name: p.name, reason: 'Purchase required' });
      continue;
    }
    if (!p.fileUrl) {
      skipped.push({ id: p._id.toString(), name: p.name, reason: 'File unavailable' });
      continue;
    }
    const token = jwt.sign(
      { purpose: 'preset-download', presetId: p._id.toString(), userId: req.user.id, ver: sessionVersion },
      process.env.JWT_SECRET, { expiresIn: '2m', algorithm: 'HS256' }
    );
    downloads.push({ id: p._id.toString(), name: p.name, url: `${SITE_URL}/api/presets/${p._id}/file?token=${encodeURIComponent(token)}`, filename: safeFilename(p.originalName || `${slugify(p.name)}.xmp`) });
  }
  if (!downloads.length) return res.status(403).json({ error: 'No downloadable presets in selection', skipped });
  const uniqueDownloads = [];
  for (const d of downloads) {
    const exists = await Download.exists({ userId: req.user.id, presetId: d.id });
    if (!exists) {
      try {
        await Download.create({ userId: req.user.id, presetId: d.id });
        uniqueDownloads.push(d.id);
      } catch (e) {
        if (e?.code !== 11000) throw e;
      }
    }
  }
  if (uniqueDownloads.length) {
    await Preset.updateMany({ _id: { $in: uniqueDownloads } }, { $inc: { downloads: 1 } });
    const affected = await Preset.find({ _id: { $in: uniqueDownloads } }).select('_id name authorId').lean();
    const actor = await User.findById(req.user.id).select('name username').lean();
    for (const p of affected) {
      if (String(p.authorId) !== String(req.user.id)) {
        await createNotification(p.authorId, 'download', `⬇️ ${actor?.name || actor?.username || 'Someone'} downloaded your preset “${p.name}”.`, `/preset/${p._id}`, 'Preset download');
        evaluateAchievements(p.authorId).catch(() => {});
      }
    }
  }
  res.json({ success: true, downloads, skipped, count: downloads.length });
});

// ===== DELETE =====
router.delete('/:id', auth, async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id))
    return res.status(400).json({ error: 'Invalid ID' });
  const preset = await Preset.findById(req.params.id);
  if (!preset) return res.status(404).json({ error: 'Preset not found' });
  if (preset.authorId.toString() !== req.user.id && req.user.role !== 'admin')
    return res.status(403).json({ error: 'Unauthorized' });

  if (req.user.role !== 'admin' && await Order.exists({ presetId: preset._id, status: 'paid' })) {
    return res.status(409).json({ error: 'This preset has paid buyers, so it cannot be deleted. Ask support to hide it instead.', code: 'HAS_BUYERS' });
  }
  const keyFromUrl = url => {
    if (!url) return null;
    const match = String(url).match(/\/media\/([a-f0-9]{24})(?:$|\?)/i);
    if (match) return match[0];
    const marker = '/uploads/';
    const idx = String(url).indexOf(marker);
    return idx >= 0 ? String(url).slice(idx + marker.length) : null;
  };
  if (preset.fileUrl) await deleteFromMongo(keyFromUrl(preset.fileUrl));
  if (preset.previewImage) await deleteFromMongo(keyFromUrl(preset.previewImage));
  if (preset.beforeImage) await deleteFromMongo(keyFromUrl(preset.beforeImage));

  await Preset.deleteOne({ _id: preset._id });
  res.json({ success: true });
});

// ===== UPDATE =====
router.put('/:id', auth, uploadLimiter, uploadConcurrency, uploadFields, async (req, res) => {
  let newFileUrl = '';
  let newPreviewUrl = '';
  let newBeforeUrl = '';
  try {
    validateParsedUploads(req);
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ error: 'Invalid ID' });
    const preset = await Preset.findById(req.params.id);
    if (!preset) return res.status(404).json({ error: 'Preset not found' });
    if (preset.authorId.toString() !== req.user.id && req.user.role !== 'admin') return res.status(403).json({ error: 'Unauthorized' });

    const { name, description, category, tags, price } = req.body;
    if (name !== undefined) {
      const cleanName = String(name).trim().slice(0, 100);
      if (!cleanName) return res.status(400).json({ error: 'Name cannot be empty.' });
      preset.name = cleanName;
    }
    if (description !== undefined) preset.description = String(description).trim().slice(0, 500);
    if (category !== undefined) preset.category = String(category).trim().slice(0, 50) || 'General';
    if (tags !== undefined) preset.tags = (typeof tags === 'string' ? tags.split(',') : tags).map(t => String(t).trim().toLowerCase()).filter(Boolean).slice(0, 10);
    if (price !== undefined && price !== '') preset.price = cleanPrice(price);

    const oldFileUrl = preset.fileUrl;
    const oldPreviewUrl = preset.previewImage;
    const file = req.files?.file?.[0];
    const preview = req.files?.previewImage?.[0];
    if (file) {
      const key = `presets/${uuidv4()}${path.extname(file.originalname).toLowerCase()}`;
      preset.fileStorageKey = key;
      preset.fileUrl = await uploadToMongo(file.buffer, key, 'application/octet-stream', { kind: 'preset', userId: req.user.id, title: preset.name });
      newFileUrl = preset.fileUrl;
      preset.size = file.size;
      preset.originalName = file.originalname;
    }
    if (preview) {
      const key = `previews/${uuidv4()}${path.extname(preview.originalname).toLowerCase()}`;
      preset.previewStorageKey = key;
      preset.previewImage = await uploadToMongo(preview.buffer, key, safeImageContentType(preview), { kind: 'preview', userId: req.user.id, title: preset.name });
      newPreviewUrl = preset.previewImage;
    }
    const oldBeforeUrl = preset.beforeImage;
    const before = req.files?.beforeImage?.[0];
    if (before) {
      const key = `previews/${uuidv4()}${path.extname(before.originalname).toLowerCase()}`;
      preset.beforeStorageKey = key;
      preset.beforeImage = await uploadToMongo(before.buffer, key, safeImageContentType(before), { kind: 'preview', userId: req.user.id, title: preset.name });
      newBeforeUrl = preset.beforeImage;
    }
    await preset.save();
    if (before && oldBeforeUrl) await deleteFromMongo(oldBeforeUrl).catch(() => {});
    if (description !== undefined) {
      await notifyMentions({ text: `${preset.name}\n${preset.description || ''}`, authorId: req.user.id, link: `/preset/${preset._id}/${slugify(preset.name)}/`, context: 'a preset description' });
    }
    if (file && oldFileUrl && oldFileUrl !== preset.fileUrl) await deleteFromMongo(oldFileUrl).catch(() => {});
    if (preview && oldPreviewUrl && oldPreviewUrl !== preset.previewImage) await deleteFromMongo(oldPreviewUrl).catch(() => {});
    res.json({ ...toPublicPreset(preset.toObject()), fileUrl: preset.fileUrl, originalName: preset.originalName });
  } catch (err) {
    if (newFileUrl) await deleteFromMongo(newFileUrl).catch(() => {});
    if (newBeforeUrl) await deleteFromMongo(newBeforeUrl).catch(() => {});
    if (newPreviewUrl) await deleteFromMongo(newPreviewUrl).catch(() => {});
    console.error('Preset update error:', err);
    if (err?.status === 400 || err?.code === 'INVALID_UPLOAD' || err?.code === 'LIMIT_TOTAL_SIZE' || /Invalid image|extension does not match|Only JPG|Unsupported preset|Invalid ZIP|Bulk upload total/i.test(String(err.message || ''))) return res.status(400).json({ error: err.message });
    res.status(500).json({ error: 'Preset update failed' });
  }
});

// ===== ENGAGEMENT =====
router.post('/:id/ad-impression', optionalAuth, async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id))
    return res.status(400).json({ error: 'Invalid ID' });
  const preset = await Preset.findById(req.params.id).select('authorId adImpressions').lean();
  if (!preset) return res.status(404).json({ error: 'Preset not found' });
  if (req.user && preset.authorId.toString() === req.user.id)
    return res.json({ success: true, message: 'Author view not counted' });
  if (seenRecently(`i:${req.user?.id || req.ip}:${req.params.id}`, 5 * 60 * 1000)) return res.json({ success: true, impressions: Number(preset.adImpressions || 0) });
  const fresh = await Preset.findByIdAndUpdate(req.params.id, { $inc: { adImpressions: 1 } }, { new: true, projection: { adImpressions: 1 } }).lean();
  res.json({ success: true, impressions: fresh?.adImpressions || 0 });
});

router.post('/:id/view', optionalAuth, async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id))
    return res.status(400).json({ error: 'Invalid ID' });
  const preset = await Preset.findOne({ _id: req.params.id, status: 'approved' }).select('name authorId views').lean();
  if (!preset) return res.status(404).json({ error: 'Preset not found' });
  // One counted view per visitor per preset per 30 minutes (stops counter inflation by looping the endpoint).
  if (seenRecently(`v:${req.user?.id || req.ip}:${req.params.id}`)) return res.json({ views: Number(preset.views || 0), milestone: null });
  const fresh = await Preset.findByIdAndUpdate(req.params.id, { $inc: { views: 1 } }, { new: true, projection: { name: 1, authorId: 1, views: 1 } }).lean();
  const milestones = [50,100,150,200,250,500,1000,2000,5000,10000];
  const views = Number(fresh?.views || 0);
  if (milestones.includes(views) && fresh?.authorId) {
    await createNotification(fresh.authorId, 'views-milestone', `🎉 Your preset “${fresh.name}” reached ${views} views!`, `/preset/${fresh._id}/${slugify(fresh.name)}/`, 'Preset milestone');
  }
  if (fresh?.authorId) evaluateAchievements(fresh.authorId).catch(() => {});
  checkPresetViral(req.params.id);
  res.json({ views, milestone: milestones.includes(views) ? views : null });
});

router.post('/:id/like', auth, async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ error: 'Invalid ID' });
    const preset = await Preset.findById(req.params.id).select('name authorId likes').lean();
    if (!preset) return res.status(404).json({ error: 'Preset not found' });

    const userId = new mongoose.Types.ObjectId(req.user.id);
    const alreadyLiked = (preset.likes || []).some(id => id.toString() === req.user.id);
    const update = alreadyLiked ? { $pull: { likes: userId } } : { $addToSet: { likes: userId } };
    await Preset.updateOne({ _id: preset._id }, update);
    const fresh = await Preset.findById(preset._id).select('likes').lean();
    if (!alreadyLiked && preset.authorId.toString() !== req.user.id) {
      const user = await User.findById(req.user.id).select('name').lean();
      await createNotification(preset.authorId, 'like',
        `❤️ ${user?.name || 'Someone'} liked your preset “${preset.name}”.`, `/preset/${preset._id}`, 'New preset like');
      evaluateAchievements(preset.authorId).catch(() => {});
    }
    checkPresetViral(preset._id);
    res.json({ likes: fresh?.likes?.length || 0, liked: !alreadyLiked });
  } catch (e) { next(e); }
});

// ===== SHARE =====
router.post('/:id/share', optionalAuth, async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ error: 'Invalid ID' });
    const preset = await Preset.findById(req.params.id).select('name authorId shares').lean();
    if (!preset) return res.status(404).json({ error: 'Preset not found' });

    const safePlatform = cleanPlatform((req.body || {}).platform);
    const inc = { shares: 1 };
    inc[`shareStats.${safePlatform}`] = 1;
    const fresh = await Preset.findByIdAndUpdate(preset._id, { $inc: inc }, { new: true, projection: { shares: 1 } }).lean();

    if (req.user) {
      await Share.create({ presetId: preset._id, userId: req.user.id, platform: safePlatform });
      if (preset.authorId.toString() !== req.user.id) {
        const user = await User.findById(req.user.id).select('name username').lean();
        await createNotification(preset.authorId, 'share',
          `↗️ ${user?.name || user?.username || 'Someone'} shared “${preset.name}” on ${safePlatform}.`, `/preset/${preset._id}`, 'Preset shared');
      }
    }
    evaluateAchievements(preset.authorId).catch(() => {});
    checkPresetViral(preset._id);
    res.json({
      success: true, shares: fresh?.shares || 0, platform: safePlatform,
      shareUrl: `${SITE_URL}/preset/${preset._id}/${slugify(preset.name)}/`
    });
  } catch (e) { next(e); }
});


// ===== SHARE STATS =====
router.get('/:id/share-stats', auth, async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id))
    return res.status(400).json({ error: 'Invalid ID' });
  const preset = await Preset.findById(req.params.id).lean();
  if (!preset) return res.status(404).json({ error: 'Preset not found' });

  const platforms = preset.shareStats instanceof Map
    ? Object.fromEntries(preset.shareStats)
    : (preset.shareStats || {});

  if (preset.authorId.toString() !== req.user.id && req.user.role !== 'admin') {
    return res.json({ totalShares: preset.shares || 0, platforms });
  }

  const shares = await Share.find({ presetId: preset._id }).sort({ sharedAt: -1 }).limit(20).lean();
  const uniqueSharers = await Share.distinct('userId', { presetId: preset._id });
  const userIds = shares.map(s => s.userId).filter(Boolean);
  const users = await User.find({ _id: { $in: userIds } }).select('name username').lean();
  const map = Object.fromEntries(users.map(u => [u._id.toString(), u.name || u.username]));

  res.json({
    totalShares: preset.shares || 0,
    uniqueSharers: uniqueSharers.length,
    platforms,
    recent: shares.map(s => ({
      userName: map[s.userId?.toString()] || 'Anonymous',
      platform: s.platform,
      sharedAt: s.sharedAt
    }))
  });
});

module.exports = router;
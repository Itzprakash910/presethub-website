const { creatorScore } = require('../utils/ranking');
const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const auth = require('../middleware/auth');
const { User, Preset, Download, SupportRequest } = require('../models');
const { uploadAvatar, uploadConcurrency, validateParsedUploads, safeImageContentType } = require('../middleware/upload');
const { uploadToMongo } = require('../config/mongoStorage');
const { createNotification, evaluateAchievements, sendWebPush } = require('../utils/notifications');

const { tickForFollowers } = require('../utils/tick');
const { isProUser } = require('../utils/plans');
const { uploadLimiter } = require('../utils/security');

const router = express.Router();
function cleanSocialLinks(value) {
  const out = {};
  for (const key of ['instagram','youtube','twitter','website']) {
    const v = String(value?.[key] || '').trim();
    out[key] = /^(https?:\/\/)/i.test(v) ? v.slice(0, 300) : '';
  }
  return out;
}



router.get('/', async (req, res) => {
  const users = await User.find({ status: 'active' }).select('name username avatar followers').limit(500).lean();
  const counts = await Preset.aggregate([
    { $match: { status: 'approved' } },
    { $group: { _id: '$authorId', count: { $sum: 1 } } }
  ]);
  const map = Object.fromEntries(counts.map(c => [c._id.toString(), c.count]));
  res.json(users.map(u => ({
    id: u._id.toString(), name: u.name, username: u.username, avatar: u.avatar,
    followers: (u.followers || []).length, tick: tickForFollowers((u.followers || []).length),
    presetCount: map[u._id.toString()] || 0
  })));
});

router.get('/me', auth, async (req, res) => {
  const user = await User.findById(req.user.id).select('-password -passwordResetTokenHash -passwordResetExpires -pushSubscriptions -sessionVersion -token').lean();
  if (!user) return res.status(404).json({ error: 'User not found' });
  res.json({ ...user, id: user._id.toString() });
});

router.put('/me', auth, async (req, res) => {
  const { name, username, bio, avatar, socialLinks, email } = req.body;
  const user = await User.findById(req.user.id);
  if (!user) return res.status(404).json({ error: 'User not found' });

  let emailChanged = false;
  if (username && username !== user.username) {
    if (!/^[a-zA-Z0-9_]{3,30}$/.test(String(username).trim())) return res.status(400).json({ error: 'Invalid username' });
    if (await User.exists({ username: username.toLowerCase(), _id: { $ne: user._id } }))
      return res.status(409).json({ error: 'Username taken' });
    user.username = username.toLowerCase();
  }
  if (email && email !== user.email) {
    const normalizedEmail = String(email).trim().toLowerCase();
    if (!(await bcrypt.compare(String(req.body.currentPassword || ''), user.password || ''))) return res.status(401).json({ error: 'Enter your current password to change your email.', code: 'PASSWORD_REQUIRED' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) return res.status(400).json({ error: 'Invalid email' });
    if (await User.exists({ email: normalizedEmail, _id: { $ne: user._id } }))
      return res.status(409).json({ error: 'Email taken' });
    user.email = normalizedEmail;
    if (require('../utils/emailVerification').enabled()) user.emailVerified = false;
    emailChanged = true;
  }
  if (name) user.name = String(name).trim().slice(0, 50);
  if (bio !== undefined) user.bio = String(bio).trim().slice(0, 500);
  if (avatar) { const av = String(avatar).trim(); if (!/^\/media\/[a-f0-9]{24}$/i.test(av)) return res.status(400).json({ error: 'Invalid avatar media URL' }); user.avatar = av; }
  if (socialLinks) user.socialLinks = { ...(user.socialLinks?.toObject?.() || {}), ...cleanSocialLinks(socialLinks) };

  await user.save();
  if (emailChanged && user.emailVerified === false) require('../utils/emailVerification').sendVerification(user).catch(() => {});
  const safe = user.toObject();
  for (const k of ['password', 'token', 'passwordResetTokenHash', 'passwordResetExpires', 'pushSubscriptions', 'sessionVersion', 'botLinkHash', 'botLinkExpires']) delete safe[k];
  safe.id = safe._id.toString();
  res.json(safe);
});

router.put('/me/avatar', auth, uploadLimiter, uploadConcurrency, uploadAvatar, async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No profile image selected' });
    validateParsedUploads(req);
    if (req.file.size > 5 * 1024 * 1024) return res.status(400).json({ error: 'Profile image must be 5MB or smaller' });
    const key = `avatars/${uuidv4()}${path.extname(req.file.originalname).toLowerCase()}`;
    const url = await uploadToMongo(req.file.buffer, key, safeImageContentType(req.file), { kind: 'avatar', userId: req.user.id });
    if (!url) throw new Error('Storage returned no URL');
    await User.updateOne({ _id: req.user.id }, { avatar: url });
    res.json({ success: true, avatar: url, message: 'Profile image updated' });
  } catch (e) {
    console.error('Avatar error:', e);
    if (e?.status === 400 || e?.code === 'INVALID_UPLOAD' || e?.code === 'LIMIT_TOTAL_SIZE') return res.status(400).json({ error: e.message });
    if (/Invalid image|extension does not match|Only JPG|No profile image/i.test(String(e.message || ''))) return res.status(400).json({ error: e.message });
    res.status(500).json({ error: 'Profile image upload failed. Please try again.' });
  }
});

router.get('/top', async (req, res) => {
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  const hasLocation = Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
  const pipeline = [
    { $match: { status: 'active' } },
    { $lookup: { from: 'presets', localField: '_id', foreignField: 'authorId', as: 'presets' } },
    { $lookup: { from: 'textposts', localField: '_id', foreignField: 'authorId', pipeline: [{ $match: { status: 'approved' } }, { $project: { _id: 1 } }], as: 'texts' } },
    { $addFields: { approved: { $filter: { input: '$presets', as: 'p', cond: { $eq: ['$$p.status', 'approved'] } } } } },
    { $project: {
      name: 1, username: 1, avatar: 1, location: 1, 'subscription.expiry': 1,
      presetCount: { $size: '$approved' },
      textCount: { $size: '$texts' },
      totalDownloads: { $sum: '$approved.downloads' },
      totalViews: { $sum: '$approved.views' },
      totalLikes: { $sum: { $map: { input: '$approved', as: 'p', in: { $size: { $ifNull: ['$$p.likes', []] } } } } },
      followers: { $size: { $ifNull: ['$followers', []] } }
    }},
    { $addFields: { rankScore: creatorScore } }
  ];
  if (hasLocation) {
    // Haversine distance in km. Creators without a saved location are ranked after nearby creators.
    pipeline.push({ $addFields: {
      distanceKm: { $cond: [
        { $and: [ { $ne: ['$location.lat', null] }, { $ne: ['$location.lng', null] } ] },
        { $multiply: [
          6371,
          { $acos: { $add: [
            { $multiply: [ { $sin: { $degreesToRadians: lat } }, { $sin: { $degreesToRadians: '$location.lat' } } ] },
            { $multiply: [ { $cos: { $degreesToRadians: lat } }, { $cos: { $degreesToRadians: '$location.lat' } }, { $cos: { $subtract: [ { $degreesToRadians: '$location.lng' }, { $degreesToRadians: lng } ] } } ] }
          ] } }
        ] },
        null
      ]
    } } });
    pipeline.push({ $addFields: { nearbyRank: { $cond: [{ $ne: ['$distanceKm', null] }, 0, 1] } } });
    pipeline.push({ $sort: { nearbyRank: 1, distanceKm: 1, rankScore: -1, _id: 1 } });
  } else {
    pipeline.push({ $sort: { rankScore: -1, followers: -1, _id: 1 } });
  }
  pipeline.push({ $project: { location: 0 } }, { $limit: 10 });
  const top = await User.aggregate(pipeline);
  res.json(top.map(u => ({ ...u, tick: tickForFollowers(u.followers), isPro: isProUser(u), id: u._id.toString(), distanceKm: Number.isFinite(u.distanceKm) ? Math.round(u.distanceKm * 10) / 10 : null })));
});

router.post('/me/location', auth, async (req, res) => {
  const lat = Number(req.body?.lat);
  const lng = Number(req.body?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) return res.status(400).json({ error: 'Invalid location' });
  await User.updateOne({ _id: req.user.id }, { $set: { 'location.lat': lat, 'location.lng': lng, 'location.updatedAt': new Date() } });
  res.json({ success: true });
});

router.post('/me/support-request', auth, async (req, res) => {
  const type = ['password_reset','delete_account','account_access','block_review','other'].includes(String(req.body?.type)) ? String(req.body.type) : 'other';
  const message = String(req.body?.message || '').trim().slice(0, 1000);
  if (!message) return res.status(400).json({ error: 'Request message is required' });
  const user = await User.findById(req.user.id).select('name email telegramId').lean();
  const request = await SupportRequest.create({ userId: req.user.id, telegramId: user?.telegramId || '', name: user?.name || '', email: user?.email || '', type, message });
  res.status(201).json({ success: true, id: request._id.toString(), message: 'Request submitted to admin' });
});

router.get('/me/dashboard', auth, async (req, res) => {
  const [user, presets, downloads, unread] = await Promise.all([
    User.findById(req.user.id).select('name username avatar followers following subscription notifications achievements').lean(),
    Preset.find({ authorId: req.user.id }).sort({ createdAt: -1 }).limit(12).lean(),
    Download.countDocuments({ userId: req.user.id }),
    User.aggregate([
      { $match: { _id: new mongoose.Types.ObjectId(req.user.id) } },
      { $project: { count: { $size: { $filter: { input: '$notifications', as: 'n', cond: { $eq: ['$$n.read', false] } } } } } }
    ])
  ]);
  if (!user) return res.status(404).json({ error: 'User not found' });
  const ids = presets.map(p => p._id);
  const agg = ids.length ? await Preset.aggregate([{ $match: { _id: { $in: ids } } }, { $group: { _id: null, downloads: { $sum: '$downloads' }, views: { $sum: '$views' }, likes: { $sum: { $size: '$likes' } }, shares: { $sum: '$shares' }, revenue: { $sum: '$totalRevenue' } } }]) : [];
  const a = agg[0] || { downloads: 0, views: 0, likes: 0, shares: 0, revenue: 0 };
  res.json({
    user: { id: user._id.toString(), name: user.name, username: user.username, avatar: user.avatar },
    followers: (user.followers || []).length,
    following: (user.following || []).length,
    downloads,
    unreadNotifications: unread[0]?.count || 0,
    stats: a,
    achievements: user.achievements || [],
    presets: presets.map(p => ({ id: p._id.toString(), name: p.name, status: p.status, price: p.price, downloads: p.downloads, views: p.views, likes: (p.likes || []).length, shares: p.shares, previewImage: p.previewImage, createdAt: p.createdAt }))
  });
});

router.get('/me/downloads', auth, async (req, res) => {
  const downloads = await Download.find({ userId: req.user.id }).select('presetId').lean();
  const ids = [...new Set(downloads.map(d => d.presetId.toString()))];
  const presets = await Preset.find({ _id: { $in: ids }, status: 'approved' }).lean();
  res.json(presets.map(p => ({
    id: p._id.toString(), name: p.name, description: p.description || '', category: p.category || 'General',
    tags: Array.isArray(p.tags) ? p.tags.slice(0,10) : [], price: p.price, author: p.author, authorId: p.authorId.toString(),
    createdAt: p.createdAt, updatedAt: p.updatedAt, downloads: p.downloads || 0, avgRating: p.avgRating || 0,
    previewImage: p.previewImage, views: p.views || 0, likesCount: (p.likes || []).length, shares: p.shares || 0,
    reviews: (p.reviews || []).map(r => ({ id: r._id.toString(), userName: r.userName, rating: r.rating, comment: r.comment, createdAt: r.createdAt, helpful: r.helpful || 0 }))
  })));
});

router.post('/me/wishlist/:presetId', auth, async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.presetId))
    return res.status(400).json({ error: 'Invalid ID' });
  const user = await User.findById(req.user.id).select('wishlist').lean();
  if (!user) return res.status(404).json({ error: 'User not found' });

  const exists = (user.wishlist || []).some(id => id.toString() === req.params.presetId);
  if (exists) await User.updateOne({ _id: user._id }, { $pull: { wishlist: new mongoose.Types.ObjectId(req.params.presetId) } });
  else await User.updateOne({ _id: user._id }, { $addToSet: { wishlist: new mongoose.Types.ObjectId(req.params.presetId) } });
  const fresh = await User.findById(user._id).select('wishlist').lean();
  res.json({ wishlist: (fresh?.wishlist || []).map(id => id.toString()) });
});

router.get('/me/wishlist/presets', auth, async (req, res) => {
  const user = await User.findById(req.user.id).select('wishlist').lean();
  const presets = await Preset.find({ _id: { $in: user?.wishlist || [] }, status: 'approved' }).lean();
  res.json(presets.map(p => ({ id:p._id.toString(), name:p.name, description:p.description||'', category:p.category||'General', tags:p.tags||[], price:p.price, author:p.author, authorId:p.authorId.toString(), createdAt:p.createdAt, updatedAt:p.updatedAt, downloads:p.downloads||0, avgRating:p.avgRating||0, previewImage:p.previewImage, views:p.views||0, likesCount:(p.likes||[]).length, shares:p.shares||0 })));
});

router.get('/me/subscription', auth, async (req, res) => {
  const user = await User.findById(req.user.id).select('subscription referral').lean();
  if (!user) return res.status(404).json({ error: 'User not found' });
  const sub = user.subscription || {};
  const ref = user.referral || {};
  res.json({
    isPremium: Boolean(sub.expiry && new Date(sub.expiry) > new Date()),
    isPro: Boolean(sub.expiry && new Date(sub.expiry) > new Date()),
    plan: sub.plan || '',
    expiry: sub.expiry || null,
    adWatchCount: sub.adWatchCount || 0,
    adRewardDays: sub.adRewardDays || 0,
    referralCode: ref.code || null,
    referralCount: ref.referralCount || 0,
    referralRewardDays: ref.referralRewardDays || 0
  });
});

// Disabled: this endpoint granted 10 free Pro days per 10 calls with no proof that any ad was watched
// (and the website never calls it), so anyone could script unlimited free Pro. Re-enable only with server-side ad verification.
router.post('/ads/watched', auth, (req, res) => res.status(410).json({ error: 'This feature is no longer available.' }));

router.post('/referrals/generate', auth, async (req, res) => {
  const user = await User.findById(req.user.id);
  if (!user) return res.status(404).json({ error: 'User not found' });
  if (!user.referral) user.referral = {};
  if (!user.referral.code) {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    let code = '';
    for (let attempt = 0; attempt < 8; attempt++) {
      code = '';
      const bytes = crypto.randomBytes(8);
      for (let i = 0; i < 8; i++) code += chars.charAt(bytes[i] % chars.length);
      if (!(await User.exists({ 'referral.code': code }))) break;
    }
    user.referral.code = code;
  }
  try {
    await user.save();
  } catch (e) {
    if (e?.code === 11000) return res.status(409).json({ error: 'Could not generate a unique referral code. Please retry.', code: 'DUPLICATE_KEY' });
    throw e;
  }
  res.json({ referralCode: user.referral.code });
});

router.get('/me/notifications', auth, async (req, res) => {
  const user = await User.findById(req.user.id).select('notifications').lean();
  if (!user) return res.status(404).json({ error: 'User not found' });
  res.json((user.notifications || []).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)));
});

router.post('/notifications/read/:id', auth, async (req, res) => {
  await User.updateOne(
    { _id: req.user.id, 'notifications._id': req.params.id },
    { $set: { 'notifications.$.read': true } }
  );
  res.json({ success: true });
});

router.post('/notifications/read-all', auth, async (req, res) => {
  await User.updateOne({ _id: req.user.id }, { $set: { 'notifications.$[].read': true } });
  res.json({ success: true });
});

router.get('/:id/follow-status', auth, async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id))
    return res.status(400).json({ error: 'Invalid ID' });
  const target = await User.findOne({ _id: req.params.id, status: 'active' }).select('followers following').lean();
  if (!target) return res.status(404).json({ error: 'User not found' });
  res.json({
    following: (target.followers || []).some(id => id.toString() === req.user.id),
    followsViewer: (target.following || []).some(id => id.toString() === req.user.id)
  });
});

router.get('/:id', async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id))
    return res.status(400).json({ error: 'Invalid ID' });
  const user = await User.findOne({ _id: req.params.id, status: 'active' }).select('name username avatar bio socialLinks verified followers following achievements subscription').lean();
  if (!user) return res.status(404).json({ error: 'User not found' });
  const stats = await Preset.aggregate([
    { $match: { authorId: user._id, status: 'approved' } },
    { $group: { _id: null, count: { $sum: 1 }, downloads: { $sum: '$downloads' } } }
  ]);
  const s = stats[0] || { count: 0, downloads: 0 };
  res.json({
    id: user._id.toString(), name: user.name, username: user.username,
    avatar: user.avatar, bio: user.bio, socialLinks: user.socialLinks || {},
    verified: !!user.verified, totalPresets: s.count, totalDownloads: s.downloads,
    followers: (user.followers || []).length, following: (user.following || []).length, achievements: user.achievements || [],
    tick: tickForFollowers((user.followers || []).length), isPro: isProUser(user)
  });
});

router.get('/:id/presets', async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id))
    return res.status(400).json({ error: 'Invalid ID' });
  const owner = await User.findOne({ _id: req.params.id, status: 'active' }).select('_id').lean();
  if (!owner) return res.status(404).json({ error: 'User not found' });
  const presets = await Preset.find({ authorId: req.params.id, status: 'approved' }).lean();
  res.json(presets.map(p => ({
    id: p._id.toString(), name: p.name, description: p.description,
    category: p.category, tags: p.tags || [], price: p.price,
    author: p.author, authorId: p.authorId.toString(),
    createdAt: p.createdAt, updatedAt: p.updatedAt,
    downloads: p.downloads, avgRating: p.avgRating,
    previewImage: p.previewImage, views: p.views,
    likesCount: (p.likes || []).length, shares: p.shares,
    reviews: (p.reviews || []).map(r => ({ id: r._id.toString(), userName: r.userName, rating: r.rating, comment: r.comment, createdAt: r.createdAt, helpful: r.helpful || 0 }))
  })));
});

router.post('/:id/follow', auth, async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ error: 'Invalid ID' });
    if (req.params.id === req.user.id) return res.status(400).json({ error: 'Cannot follow self' });

    const [target, current] = await Promise.all([
      User.findOne({ _id: req.params.id, status: 'active' }).select('name username followers').lean(),
      User.findById(req.user.id).select('name username following').lean()
    ]);
    if (!target || !current) return res.status(404).json({ error: 'User not found' });

    const following = (target.followers || []).some(id => id.toString() === req.user.id);
    if (following) {
      await Promise.all([
        User.updateOne({ _id: target._id }, { $pull: { followers: current._id } }),
        User.updateOne({ _id: current._id }, { $pull: { following: target._id } })
      ]);
      const fresh = await User.findById(target._id).select('followers').lean();
      return res.json({ following: false, followersCount: fresh?.followers?.length || 0 });
    }

    const added = await User.updateOne(
      { _id: target._id, followers: { $ne: current._id } },
      { $addToSet: { followers: current._id } }
    );
    await User.updateOne({ _id: current._id }, { $addToSet: { following: target._id } });
    if (added.modifiedCount > 0) {
      await createNotification(target._id, 'follow', `👋 ${current.name || current.username || 'Someone'} started following you! Open their profile to connect.`, `/profile/${current._id}`, 'New follower');
      evaluateAchievements(target._id).catch(() => {});
    }
    const fresh = await User.findById(target._id).select('followers').lean();
    res.json({ following: true, followersCount: fresh?.followers?.length || 0 });
  } catch (e) { next(e); }
});;

router.get('/push/public-key', auth, async (req, res) => {
  res.json({ enabled: !!(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY && process.env.VAPID_SUBJECT), publicKey: process.env.VAPID_PUBLIC_KEY || '' });
});

router.post('/push/subscribe', auth, async (req, res) => {
  const sub = req.body?.subscription;
  if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) return res.status(400).json({ error: 'Invalid push subscription' });
  // One browser belongs to one account: remove this endpoint from every account first.
  await User.updateMany({ 'pushSubscriptions.endpoint': sub.endpoint }, { $pull: { pushSubscriptions: { endpoint: sub.endpoint } } });
  await User.updateOne({ _id: req.user.id }, { $push: { pushSubscriptions: { endpoint: sub.endpoint, expirationTime: sub.expirationTime || null, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth }, createdAt: new Date() } } });
  res.json({ success: true });
});

router.delete('/push/subscribe', auth, async (req, res) => {
  const endpoint = String(req.body?.endpoint || '');
  if (endpoint) await User.updateOne({ _id: req.user.id }, { $pull: { pushSubscriptions: { endpoint } } });
  res.json({ success: true });
});

router.get('/:id/earnings', auth, async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ error: 'Invalid ID' });
  if (req.user.id !== req.params.id && req.user.role !== 'admin')
    return res.status(403).json({ error: 'Unauthorized' });
  if (!mongoose.Types.ObjectId.isValid(req.params.id))
    return res.status(400).json({ error: 'Invalid ID' });

  const user = await User.findById(req.params.id).select('name email').lean();
  if (!user) return res.status(404).json({ error: 'User not found' });

  const presets = await Preset.find({ authorId: req.params.id }).select('name category downloads adImpressions totalRevenue').lean();
  const stats = presets.map(p => ({
    id: p._id.toString(), name: p.name, category: p.category,
    downloads: p.downloads || 0, impressions: p.adImpressions || 0, revenue: p.totalRevenue || 0
  }));
  const total = stats.reduce((s, p) => s + p.revenue, 0);
  res.json({
    user: { id: user._id.toString(), name: user.name, email: user.email },
    totalImpressions: stats.reduce((s, p) => s + p.impressions, 0),
    totalRevenue: total,
    totalDownloads: stats.reduce((s, p) => s + p.downloads, 0),
    presets: stats,
    canWithdraw: total >= 100
  });
});

module.exports = router;
module.exports.createNotification = createNotification;
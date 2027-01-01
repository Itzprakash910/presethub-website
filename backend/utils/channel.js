/**
 * Telegram channel auto-posting: one post per interval.
 * Order: daily highlight, then new uploads, then trending, then a rotation of older items.
 * What was sent is stored in MongoDB, so restarts and deploys do not repeat posts.
 * A failed send is not recorded, so it is tried again on the next run.
 */
const mongoose = require('mongoose');
const { Preset, TextPost } = require('../models');

const ChannelPost = mongoose.model('ChannelPost', new mongoose.Schema({
  key: { type: String, unique: true }, // preset:<id>, text:<id> or daily:<date>
  lastPostedAt: Date,
  trendingAt: Date
}));

const HOUR = 60 * 60 * 1000;
const num = (name, fallback, min) => Math.max(min, Number(process.env[name] || fallback) || fallback);
const site = () => (process.env.CLIENT_URL || 'https://presethub.site').replace(/\/+$/, '');
const istHour = now => Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Kolkata' }).format(now));
const istDay = now => now.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

// CHANNEL_QUIET_HOURS="23-7" means nothing is posted from 11 pm to 7 am India time.
function isQuiet(now) {
  const [from, to] = String(process.env.CHANNEL_QUIET_HOURS ?? '23-7').split('-').map(Number);
  if (!Number.isInteger(from) || !Number.isInteger(to) || from === to) return false;
  const h = istHour(now);
  return from < to ? h >= from && h < to : h >= from || h < to;
}

function message(kind, item, heading) {
  const url = `${site()}/${kind === 'preset' ? 'preset' : 'shayari'}/${item._id}/`;
  const text = kind === 'preset'
    ? `${heading}\n\n🎨 ${item.name}\nby ${item.author}\n${Number(item.price) > 0 ? `₹${item.price}` : 'Free'} Lightroom preset`
    : `${heading}\n\n${item.title ? `${item.title}\n\n` : ''}${String(item.text).slice(0, 700)}\n\n— ${item.author}`;
  const image = kind === 'preset' && item.previewImage ? new URL(item.previewImage, site()).href : '';
  return { text, url, image };
}

async function telegram(method, body) {
  try {
    const res = await fetch(`https://api.telegram.org/bot${process.env.BOT_TOKEN}/${method}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000)
    });
    if (!res.ok) console.warn(`Channel ${method} failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
    return res.ok;
  } catch (e) { console.warn(`Channel ${method} failed: ${e.message}`); return false; }
}

async function send({ text, url, image }) {
  const base = { chat_id: process.env.TELEGRAM_CHANNEL_ID, reply_markup: { inline_keyboard: [[{ text: '👉 Open on PresetHub', url }]] } };
  if (image && await telegram('sendPhoto', { ...base, photo: image, caption: text.slice(0, 1000) })) return true;
  return telegram('sendMessage', { ...base, text: text.slice(0, 3900) });
}

const SOURCES = { preset: Preset, text: TextPost };
const FIELDS = { preset: 'name author price previewImage createdAt viralNotifiedAt', text: 'title text author createdAt viralNotifiedAt' };

// First approved item matching `query` whose channel record passes `wanted`.
async function find(query, sort, wanted) {
  for (const kind of Math.random() < 0.5 ? ['preset', 'text'] : ['text', 'preset']) {
    const items = await SOURCES[kind].find({ status: 'approved', ...query }).sort(sort).limit(500).select(FIELDS[kind]).lean();
    const records = await ChannelPost.find({ key: { $in: items.map(i => `${kind}:${i._id}`) } }).lean();
    const byKey = new Map(records.map(r => [r.key, r]));
    const item = items.find(i => wanted(byKey.get(`${kind}:${i._id}`)));
    if (item) return { kind, item, record: byKey.get(`${kind}:${item._id}`) };
  }
  return null;
}

async function pick(now) {
  const recent = new Date(now - 48 * HOUR);
  const fresh = await find({ createdAt: { $gte: recent } }, { createdAt: 1 }, r => !r);
  if (fresh) return { ...fresh, heading: fresh.kind === 'preset' ? '🆕 New preset' : '🆕 New shayari / prompt' };
  const hot = await find({ viralNotifiedAt: { $gte: recent } }, { viralNotifiedAt: -1 }, r => !r?.trendingAt);
  if (hot) return { ...hot, heading: '🔥 Trending now', trending: true };

  // Rotation: never-posted items first, otherwise the one posted longest ago (not within the repeat gap).
  const cutoff = now - num('CHANNEL_REPEAT_HOURS', 72, 1) * HOUR;
  const unseen = await find({}, { views: -1, _id: -1 }, r => !r);
  if (unseen) return { ...unseen, heading: '✨ From PresetHub' };
  const old = await ChannelPost.find({ key: /^(preset|text):/, lastPostedAt: { $lte: new Date(cutoff) } }).sort({ lastPostedAt: 1 }).limit(20).lean();
  for (const record of old) {
    const [kind, id] = record.key.split(':');
    const item = await SOURCES[kind].findOne({ _id: id, status: 'approved' }).select(FIELDS[kind]).lean();
    if (item) return { kind, item, record, heading: '✨ From PresetHub' };
  }
  return null;
}

let busy = false;
async function runOnce(date = new Date()) {
  if (busy || isQuiet(date)) return false;
  busy = true;
  try {
    const now = date.getTime();
    const dailyKey = `daily:${istDay(date)}`;
    let choice = null;
    if (istHour(date) >= num('CHANNEL_DAILY_HOUR', 9, 0) && !await ChannelPost.findOne({ key: dailyKey }).lean()) {
      const { preset } = await require('../routes/features').getDailyPicks();
      if (preset) choice = { kind: 'preset', item: { ...preset, _id: preset.id }, heading: '🌟 Preset of the day', dailyKey };
    }
    choice = choice || await pick(now);
    if (!choice || !await send(message(choice.kind, choice.item, choice.heading))) return false;
    const set = { lastPostedAt: date };
    // A trending item counts as trending-posted however it first reached the channel today.
    if (choice.trending || choice.item.viralNotifiedAt) set.trendingAt = date;
    await ChannelPost.updateOne({ key: `${choice.kind}:${choice.item._id}` }, { $set: set }, { upsert: true });
    if (choice.dailyKey) await ChannelPost.updateOne({ key: choice.dailyKey }, { $set: { lastPostedAt: date } }, { upsert: true });
    return true;
  } catch (e) { console.warn('Channel auto-post failed:', e.message); return false; }
  finally { busy = false; }
}

function start() {
  if (!process.env.BOT_TOKEN || !process.env.TELEGRAM_CHANNEL_ID || process.env.CHANNEL_AUTOPOST === 'off') return;
  setTimeout(runOnce, 60 * 1000).unref?.();
  setInterval(runOnce, num('CHANNEL_POST_MINUTES', 10, 5) * 60 * 1000).unref?.();
}

module.exports = { start, runOnce, isQuiet };

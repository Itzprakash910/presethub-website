const axios = require('axios');
const FormData = require('form-data');
const mongoose = require('mongoose');
const { Readable } = require('stream');

const MAX_BYTES = 19 * 1024 * 1024; // Bot API getFile download ceiling is 20 MB.
const COLLECTION = 'telegram_media';

function config() {
  const token = String(process.env.TELEGRAM_STORAGE_BOT_TOKEN || '').trim();
  const channelId = String(process.env.TELEGRAM_STORAGE_CHANNEL_ID || '').trim();
  if (!token || !channelId) throw new Error('Telegram storage is not configured: set TELEGRAM_STORAGE_BOT_TOKEN and TELEGRAM_STORAGE_CHANNEL_ID');
  if (!/^-100\d+$/.test(channelId)) throw new Error('TELEGRAM_STORAGE_CHANNEL_ID must be a private channel ID in -100... format');
  return { token, channelId };
}
function enabled() { return String(process.env.TELEGRAM_STORAGE_ENABLED || 'false').toLowerCase() === 'true'; }
function model() {
  if (mongoose.models.TelegramMedia) return mongoose.models.TelegramMedia;
  const schema = new mongoose.Schema({
    _id: { type: mongoose.Schema.Types.ObjectId, auto: true },
    fileId: { type: String, required: true, select: false },
    fileUniqueId: { type: String, required: true },
    messageId: { type: Number, required: true },
    channelId: { type: String, required: true, select: false },
    fileName: { type: String, required: true },
    contentType: { type: String, default: 'application/octet-stream' },
    length: { type: Number, required: true },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
    createdAt: { type: Date, default: Date.now }
  }, { collection: COLLECTION, versionKey: false });
  schema.index({ createdAt: -1 });
  schema.index({ fileUniqueId: 1 });
  return mongoose.model('TelegramMedia', schema);
}
// Caption shown under each file in the private storage channel: who uploaded it and what it is.
const KINDS = { preset: '🎨 Preset file', preview: '🖼 Preview image', avatar: '👤 Profile photo', ad: '📢 Ad image' };
async function buildCaption(metadata = {}) {
  let who = '';
  if (metadata.userId && mongoose.isValidObjectId(metadata.userId)) {
    const user = await mongoose.model('User').findById(metadata.userId).select('name username').lean().catch(() => null);
    if (user) who = `\n👤 ${user.name || 'User'}${user.username ? ` (@${user.username})` : ''}\n🆔 ${metadata.userId}`;
  }
  const title = metadata.title ? `\n📌 ${String(metadata.title).slice(0, 100)}` : '';
  return `${KINDS[metadata.kind] || 'File'}${title}${who}`.slice(0, 1000);
}
async function uploadToTelegram(buffer, key, contentType, metadata = {}) {
  if (!enabled()) throw new Error('Telegram storage is disabled. Set TELEGRAM_STORAGE_ENABLED=true.');
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw new Error('Empty upload');
  if (buffer.length > MAX_BYTES) throw new Error(`Telegram Bot API storage supports website downloads up to 19 MiB per file. Received ${(buffer.length / 1048576).toFixed(1)} MiB.`);
  const { token, channelId } = config();
  const name = String(key || `upload-${Date.now()}`).split('/').pop().replace(/[^\w.\-]/g, '_').slice(0, 150) || 'upload.bin';
  const form = new FormData();
  form.append('chat_id', channelId);
  form.append('document', buffer, { filename: name, contentType: contentType || 'application/octet-stream' });
  form.append('disable_notification', 'true');
  form.append('caption', await buildCaption(metadata));
  const response = await axios.post(`https://api.telegram.org/bot${token}/sendDocument`, form, {
    headers: form.getHeaders(), maxBodyLength: MAX_BYTES + 1024 * 1024, timeout: 120000
  });
  if (!response.data?.ok || !response.data?.result?.document?.file_id) throw new Error('Telegram did not confirm the file upload');
  const message = response.data.result;
  const doc = message.document;
  let saved;
  try {
    saved = await model().create({
      fileId: doc.file_id, fileUniqueId: doc.file_unique_id, messageId: message.message_id,
      channelId, fileName: name, contentType: contentType || 'application/octet-stream',
      length: Number(doc.file_size || buffer.length), metadata
    });
  } catch (err) {
    // Avoid orphaning a channel message if MongoDB cannot persist its lookup record.
    await axios.post(`https://api.telegram.org/bot${token}/deleteMessage`, {
      chat_id: channelId, message_id: message.message_id
    }, { timeout: 15000 }).catch(() => {});
    throw err;
  }
  return `${(process.env.CLIENT_URL || 'https://presethub.site').replace(/\/+$/, '')}/media/${saved._id}`;
}
async function findTelegramMedia(id) {
  if (!mongoose.isValidObjectId(id)) return null;
  return model().findById(id).select('+fileId +channelId').lean();
}
async function openTelegramMedia(id) {
  const doc = await findTelegramMedia(id);
  if (!doc) return null;
  const { token } = config();
  const result = await axios.get(`https://api.telegram.org/bot${token}/getFile`, {
    params: { file_id: doc.fileId }, timeout: 30000
  });
  const filePath = result.data?.result?.file_path;
  if (!result.data?.ok || !filePath) throw new Error('Telegram file path unavailable');
  const url = `https://api.telegram.org/file/bot${token}/${filePath}`;
  const download = await axios.get(url, { responseType: 'stream', timeout: 120000, maxRedirects: 3 });
  return { stream: download.data, meta: doc };
}
async function deleteTelegramMedia(id) {
  const doc = await findTelegramMedia(id);
  if (!doc) return;
  const { token } = config();
  try {
    await axios.post(`https://api.telegram.org/bot${token}/deleteMessage`, {
      chat_id: doc.channelId, message_id: doc.messageId
    }, { timeout: 15000 });
  } catch (err) {
    // Metadata is removed only after Telegram accepted deletion; keep it for manual reconciliation otherwise.
    console.warn('Telegram message deletion was not confirmed:', err.response?.data?.description || err.message);
    return;
  }
  await model().deleteOne({ _id: doc._id });
}
module.exports = { buildCaption, MAX_BYTES, enabled, uploadToTelegram, findTelegramMedia, openTelegramMedia, deleteTelegramMedia };

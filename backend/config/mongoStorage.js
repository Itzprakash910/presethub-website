const path = require('path');
const mongoose = require('mongoose');
const { GridFSBucket, ObjectId } = mongoose.mongo;
const telegram = require('./telegramStorage');

const PUBLIC_URL = (process.env.CLIENT_URL || 'https://presethub.site').replace(/\/+$/, '');
const BUCKET_NAME = 'presethub_media';
function gridBucket() {
  if (!mongoose.connection.db) throw new Error('MongoDB is not connected');
  return new GridFSBucket(mongoose.connection.db, { bucketName: BUCKET_NAME });
}
function mediaUrl(id) { return `${PUBLIC_URL}/media/${id.toString()}`; }

// New uploads go to Telegram when enabled. MongoDB stores only file metadata and
// Telegram file/message identifiers; existing GridFS files remain readable.
async function uploadToMongo(buffer, key, contentType, metadata = {}) {
  if (telegram.enabled()) return telegram.uploadToTelegram(buffer, key, contentType, metadata);
  if (String(process.env.STORAGE_PROVIDER || '').toLowerCase() === 'telegram') {
    throw new Error('STORAGE_PROVIDER=telegram requires TELEGRAM_STORAGE_ENABLED=true');
  }
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw new Error('Empty upload');
  const safeName = path.basename(String(key || `upload-${Date.now()}`)).slice(0, 180);
  const uploadStream = gridBucket().openUploadStream(safeName, {
    contentType: contentType || 'application/octet-stream',
    metadata: { ...metadata, storageKey: String(key || ''), originalKey: String(key || ''), uploadedAt: new Date() }
  });
  await new Promise((resolve, reject) => {
    uploadStream.once('finish', resolve); uploadStream.once('error', reject); uploadStream.end(buffer);
  });
  return mediaUrl(uploadStream.id);
}
async function deleteFromMongo(key) {
  if (!key) return;
  const value = String(key);
  const match = value.match(/\/media\/([a-f0-9]{24})(?:$|\?)/i);
  if (!match || !mongoose.isValidObjectId(match[1])) return;
  const telegramDoc = await telegram.findTelegramMedia(match[1]).catch(() => null);
  if (telegramDoc) return telegram.deleteTelegramMedia(match[1]);
  try { await gridBucket().delete(new ObjectId(match[1])); }
  catch (err) { if (!/FileNotFound/i.test(String(err.message))) console.warn('GridFS delete failed:', err.message); }
}
async function getStoredFileStream(fileUrl, storageKey = '', filename = '') {
  const value = String(fileUrl || '').trim();
  const match = value.match(/\/media\/([a-f0-9]{24})(?:$|\?)/i);
  if (!match || !mongoose.isValidObjectId(match[1])) throw new Error('Stored media not found');
  const telegramFile = await telegram.openTelegramMedia(match[1]);
  if (telegramFile) return {
    stream: telegramFile.stream, contentType: telegramFile.meta.contentType || 'application/octet-stream',
    length: telegramFile.meta.length, filename: filename || telegramFile.meta.fileName,
    metadata: telegramFile.meta.metadata || {}
  };
  const id = new ObjectId(match[1]);
  const db = mongoose.connection.db;
  const meta = await db.collection(`${BUCKET_NAME}.files`).findOne({ _id: id });
  if (!meta) throw new Error('Stored media not found');
  return { stream: gridBucket().openDownloadStream(id), contentType: meta.contentType || 'application/octet-stream',
    length: meta.length, filename: filename || meta.filename, metadata: meta.metadata || {} };
}
function isMongoStorageConfigured() { return false; }
async function getDirectUploadUrl() { throw new Error('Direct storage URLs are disabled.'); }
module.exports = { uploadToMongo, deleteFromMongo, getDirectUploadUrl, isMongoStorageConfigured, gridBucket, getStoredFileStream, BUCKET_NAME };

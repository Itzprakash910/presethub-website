const multer = require('multer');
const path = require('path');

const IMAGE_EXTS = ['.jpg', '.jpeg', '.png', '.webp'];
const PRESET_EXTS = ['.xmp', '.dng', '.lrtemplate', '.cube', '.3dl', '.look', '.costyle', '.xml', '.json', '.zip'];
const SINGLE_UPLOAD_MAX_BYTES = 38 * 1024 * 1024;
const BULK_UPLOAD_MAX_BYTES = 50 * 1024 * 1024;
const IMAGE_UPLOAD_MAX_BYTES = 5 * 1024 * 1024; // avatar and ad images
const PREVIEW_IMAGE_MAX_BYTES = 15 * 1024 * 1024; // preset preview posters
const requestFileBytes = new WeakMap();
const MAX_CONCURRENT_UPLOADS = 1;
let activeUploads = 0;

function boundedMemoryStorage(maxBytes) {
  return {
    _handleFile(req, file, cb) {
      const chunks = [];
      let size = 0;
      let completed = false;
      const finish = (err, info) => {
        if (completed) return;
        completed = true;
        cb(err, info);
      };

      file.stream.on('data', chunk => {
        if (completed) return;
        const total = (requestFileBytes.get(req) || 0) + chunk.length;
        if (total > maxBytes) {
          chunks.length = 0;
          const err = new Error(`Uploaded files cannot exceed ${Math.floor(maxBytes / (1024 * 1024))}MB per request`);
          err.code = 'LIMIT_TOTAL_SIZE';
          err.status = 400;
          return finish(err);
        }
        requestFileBytes.set(req, total);
        size += chunk.length;
        chunks.push(chunk);
      });
      file.stream.on('error', err => finish(err));
      file.stream.on('end', () => finish(null, { buffer: Buffer.concat(chunks, size), size }));
    },
    _removeFile(req, file, cb) {
      delete file.buffer;
      cb(null);
    }
  };
}

function uploadConcurrency(req, res, next) {
  if (activeUploads >= MAX_CONCURRENT_UPLOADS) {
    return res.status(503).json({ error: 'Uploads are busy. Please try again shortly.' });
  }
  activeUploads++;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    activeUploads--;
  };
  res.once('finish', release);
  res.once('close', release);
  next();
}

function invalidUpload(message) {
  const err = new Error(message);
  err.code = 'INVALID_UPLOAD';
  err.status = 400;
  return err;
}

function detectImageType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  if (buffer[0] === 0xFF && buffer[1] === 0xD8 && buffer[2] === 0xFF) return 'image/jpeg';
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89,0x50,0x4E,0x47,0x0D,0x0A,0x1A,0x0A]))) return 'image/png';
  if (buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return null;
}

function validateUploadedFile(file) {
  const ext = path.extname(file.originalname).toLowerCase();
  const isImage = ['previewImage', 'previewImages', 'beforeImage', 'avatar', 'image'].includes(file.fieldname);

  if (isImage) {
    if (!IMAGE_EXTS.includes(ext)) throw invalidUpload('Only JPG, JPEG, PNG or WEBP images are allowed');
    const detected = detectImageType(file.buffer);
    if (!detected || !['image/jpeg','image/png','image/webp'].includes(detected)) {
      throw invalidUpload('Invalid image file signature');
    }
    if (ext === '.jpg' || ext === '.jpeg') {
      if (detected !== 'image/jpeg') throw invalidUpload('Image extension does not match file content');
    } else if (ext === '.png') {
      if (detected !== 'image/png') throw invalidUpload('Image extension does not match file content');
    } else if (ext === '.webp') {
      if (detected !== 'image/webp') throw invalidUpload('Image extension does not match file content');
    }
    return;
  }

  if (!PRESET_EXTS.includes(ext)) {
    throw invalidUpload('Unsupported preset format. Allowed: XMP, DNG, LRTEMPLATE, CUBE, 3DL, LOOK, COSTYLE, XML, JSON, ZIP.');
  }

  // Preset files are never executed by the server. They are stored as opaque
  // downloads and are always served with Content-Disposition: attachment.
  if (!Buffer.isBuffer(file.buffer) || file.buffer.length === 0) throw invalidUpload('Empty preset file');
  if (ext === '.zip' && file.buffer.subarray(0,4).toString('hex') !== '504b0304' && file.buffer.subarray(0,4).toString('hex') !== '504b0506') {
    throw invalidUpload('Invalid ZIP preset file');
  }
  if (ext === '.zip') {
    try {
      require('../utils/security').zipSafety(file.buffer);
    } catch (err) {
      err.code = 'INVALID_UPLOAD';
      err.status = 400;
      throw err;
    }
  }
}

const fileFilter = (req, file, cb) => {
  // Multer's fileFilter runs before memoryStorage has exposed the complete
  // buffer, so extension filtering happens here; content/magic validation is
  // performed immediately after parsing in the route-level helper below.
  const isImage = ['previewImage', 'previewImages', 'beforeImage', 'avatar', 'image'].includes(file.fieldname);
  const ext = path.extname(file.originalname).toLowerCase();
  if (isImage && IMAGE_EXTS.includes(ext)) return cb(null, true);
  if (!isImage && PRESET_EXTS.includes(ext)) return cb(null, true);
  return cb(invalidUpload(isImage ? 'Only JPG, JPEG, PNG or WEBP images are allowed' : 'Unsupported preset format. Allowed: XMP, DNG, LRTEMPLATE, CUBE, 3DL, LOOK, COSTYLE, XML, JSON, ZIP.'), false);
};

const uploadFields = multer({
  storage: boundedMemoryStorage(SINGLE_UPLOAD_MAX_BYTES),
  fileFilter,
  limits: { fileSize: 19 * 1024 * 1024, files: 3, fields: 20, fieldSize: 64 * 1024, parts: 26 }
}).fields([
  { name: 'file', maxCount: 1 },
  { name: 'previewImage', maxCount: 1 },
  { name: 'beforeImage', maxCount: 1 }
]);

const bulkUploadFields = multer({
  storage: boundedMemoryStorage(BULK_UPLOAD_MAX_BYTES),
  fileFilter,
  limits: { fileSize: 19 * 1024 * 1024, files: 16, fields: 24, fieldSize: 64 * 1024, parts: 48 }
}).fields([
  { name: 'files', maxCount: 8 },
  { name: 'previewImages', maxCount: 8 }
]);

const uploadAdImage = multer({
  storage: boundedMemoryStorage(IMAGE_UPLOAD_MAX_BYTES),
  fileFilter,
  limits: { fileSize: IMAGE_UPLOAD_MAX_BYTES, files: 1, fields: 30, fieldSize: 64 * 1024, parts: 32 }
}).single('image');

const uploadAvatar = multer({
  storage: boundedMemoryStorage(IMAGE_UPLOAD_MAX_BYTES),
  fileFilter,
  limits: { fileSize: IMAGE_UPLOAD_MAX_BYTES, files: 1, fields: 10, fieldSize: 64 * 1024, parts: 12 }
}).single('avatar');

function validateParsedUploads(req) {
  const all = [
    ...(req.files?.file || []),
    ...(req.files?.files || []),
    ...(req.files?.previewImage || []),
    ...(req.files?.beforeImage || []),
    ...(req.files?.previewImages || []),
    ...(req.file ? [req.file] : [])
  ];
  for (const file of all) {
    validateUploadedFile(file);
    if (['previewImage', 'previewImages', 'beforeImage'].includes(file.fieldname) && file.size > PREVIEW_IMAGE_MAX_BYTES) throw invalidUpload('Each preview image must be 15MB or smaller');
  }
  const total = all.reduce((sum, file) => sum + Number(file.size || file.buffer?.length || 0), 0);
  if ((req.files?.files?.length || 0) > 0 && total > BULK_UPLOAD_MAX_BYTES) {
    throw invalidUpload('Bulk upload total size cannot exceed 50MB per request');
  }
  return true;
}

function safeImageContentType(file) { return detectImageType(file?.buffer) || 'application/octet-stream'; }

module.exports = {
  uploadFields, bulkUploadFields, uploadAvatar, uploadAdImage, uploadConcurrency,
  validateParsedUploads, detectImageType, safeImageContentType, boundedMemoryStorage
};

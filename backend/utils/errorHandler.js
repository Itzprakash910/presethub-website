const { errorAlert } = require('./alerts');
const errorHandler = (err, req, res, next) => {
  console.error('❌ Error:', err.stack);

  if (err?.code === 11000) {
    const fields = Object.keys(err.keyPattern || err.keyValue || {});
    const field = fields[0] || 'record';
    const messages = {
      email: 'An account with this email already exists.',
      username: 'That username is already in use.',
      uploadId: 'This upload has already been processed.',
      code: 'This share link code already exists.'
    };
    console.warn('⚠️ MongoDB duplicate-key conflict:', { field, index: err?.index || undefined });
    return res.status(409).json({ error: messages[field] || 'This record already exists.', code: 'DUPLICATE_KEY', field });
  }
  if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: 'File too large: preset max 19MB, preview image max 15MB, profile and ad images max 5MB.' });
  if (err.code === 'LIMIT_TOTAL_SIZE' || err.code === 'INVALID_UPLOAD') return res.status(400).json({ error: err.message });
  if (err.code === 'LIMIT_UNEXPECTED_FILE') return res.status(400).json({ error: 'Unexpected file field.' });
  if (err.message && /Only JPG|Unsupported preset format|File type|Invalid image|extension does not match|Invalid ZIP|ZIP |Bulk upload total size|Invalid ZIP|unsafe|compression ratio|too many files/i.test(err.message)) return res.status(400).json({ error: err.message });
  if (err.name === 'ValidationError') return res.status(400).json({ error: err.message });
  if (err.name === 'JsonWebTokenError') return res.status(401).json({ error: 'Invalid token' });
  if (err.name === 'TokenExpiredError') return res.status(401).json({ error: 'Token expired' });
  if (err.name === 'CastError') return res.status(400).json({ error: 'Invalid ID format' });

  if (!err.status || err.status >= 500) errorAlert(err, req);
  res.status(err.status || 500).json({
    error: process.env.NODE_ENV === 'production' ? 'Internal server error' : err.message
  });
};

module.exports = errorHandler;
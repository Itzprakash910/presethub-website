'use strict';

function canDownloadPreset({ preset, userId, userRole, hasPaidOrder = false }) {
  if (!preset || Number(preset.price || 0) <= 0) return Boolean(preset);
  if (!userId) return false;
  return String(preset.authorId) === String(userId) || userRole === 'admin' || hasPaidOrder === true;
}

module.exports = { canDownloadPreset };

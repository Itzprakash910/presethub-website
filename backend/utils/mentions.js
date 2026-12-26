'use strict';

function extractMentionUsernames(value) {
  const usernames = new Set();
  const text = String(value || '').slice(0, 5000);
  const mentions = /(?:^|[\s([{])@([a-zA-Z0-9_]{3,30})(?![a-zA-Z0-9_-])/g;
  for (const match of text.matchAll(mentions)) usernames.add(match[1].toLowerCase());
  return [...usernames].slice(0, 100);
}

async function notifyMentions({ text, authorId, link, context }) {
  const usernames = extractMentionUsernames(text);
  if (!usernames.length) return [];
  const { User } = require('../models');
  const { createNotification } = require('./notifications');
  let users;
  try {
    users = await User.find({ username: { $in: usernames }, status: 'active' }).select('_id username').lean();
    const found = new Set(users.map(user => String(user.username || '').toLowerCase()));
    const legacy = usernames.filter(username => !found.has(username));
    if (legacy.length) {
      const escaped = legacy.map(username => new RegExp(`^${username.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'));
      const fallback = await User.find({ username: { $in: escaped }, status: 'active', _id: { $nin: users.map(user => user._id) } }).select('_id username').lean();
      users.push(...fallback);
    }
  } catch (error) {
    console.warn('Mention lookup failed:', error?.message || error);
    return [];
  }
  const recipients = users.filter(user => String(user._id) !== String(authorId));
  const results = await Promise.allSettled(recipients.map(user =>
    createNotification(
      user._id,
      'mention',
      `🔔 You were mentioned in ${String(context || 'a PresetHub post').slice(0, 80)}.`,
      link,
      'You were mentioned'
    )
  ));
  results.forEach(result => {
    if (result.status === 'rejected') console.warn('Mention notification failed:', result.reason?.message || result.reason);
  });
  return recipients.map(user => String(user._id));
}

module.exports = { extractMentionUsernames, notifyMentions };

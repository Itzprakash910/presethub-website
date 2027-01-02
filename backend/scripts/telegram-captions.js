/* One-time: adds the uploader's name under files that are already in the Telegram storage channel. */
require('dotenv').config();
const mongoose = require('mongoose');
const { Preset } = require('../models');
const { buildCaption, findTelegramMedia } = require('../config/telegramStorage');

const idOf = url => (String(url || '').match(/\/media\/([a-f0-9]{24})/) || [])[1];
const wait = ms => new Promise(done => setTimeout(done, ms));

async function edit(doc, caption) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_STORAGE_BOT_TOKEN}/editMessageCaption`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: doc.channelId, message_id: doc.messageId, caption })
    });
    const data = await res.json().catch(() => ({}));
    if (data.ok || /not modified/i.test(data.description || '')) return true;
    if (res.status !== 429) { console.warn(doc.messageId, data.description); return false; }
    await wait(((data.parameters?.retry_after || 30) + 1) * 1000); // Telegram asked us to slow down.
  }
  return false;
}

(async () => {
  await mongoose.connect(process.env.MONGODB_URI);
  let done = 0, failed = 0;
  for await (const p of Preset.find().select('name authorId fileUrl previewImage beforeImage').lean().cursor()) {
    for (const [url, kind] of [[p.fileUrl, 'preset'], [p.previewImage, 'preview'], [p.beforeImage, 'preview']]) {
      const doc = idOf(url) && await findTelegramMedia(idOf(url));
      if (!doc) continue;
      (await edit(doc, await buildCaption({ kind, title: p.name, userId: String(p.authorId) }))) ? done++ : failed++;
      console.log(`updated ${done}, failed ${failed}`);
      await wait(3500);
    }
  }
  await mongoose.disconnect();
})().catch(e => { console.error(e.message); process.exit(1); });

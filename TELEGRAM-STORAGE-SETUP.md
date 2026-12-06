# PresetHub Telegram Storage setup (v3.26)

## What changes
- New preset packages, preview images, avatars and other calls through `uploadToMongo()` are uploaded as documents to the private Telegram channel.
- MongoDB remains the application database and stores the Telegram `file_id`, channel message ID, filename, MIME type, size and ownership metadata.
- Existing GridFS files remain readable. New uploads use Telegram when `TELEGRAM_STORAGE_ENABLED=true`.
- The public `/media/:id` route and signed preset-download flow keep their existing authorization checks.
- Bot API download limit means this implementation caps each file at 19 MiB. Bulk request total is capped at 50 MiB.

## Telegram setup
1. Open the private channel and add `@presethubStorage_bot` as an administrator.
2. Enable **Post Messages**. Do not make the channel public.
3. Set Render environment variables:
   - `STORAGE_PROVIDER=telegram`
   - `TELEGRAM_STORAGE_ENABLED=true`
   - `TELEGRAM_STORAGE_BOT_TOKEN=<BotFather token>`
   - `TELEGRAM_STORAGE_CHANNEL_ID=-100...`
4. Never put the bot token in frontend code, GitHub, or a public issue.

## Get the channel ID safely
After making the bot an admin, publish a new message in the channel. On Termux, run the following command; paste your bot token only at the hidden prompt. The command prints only channel IDs and does not save the token:

```bash
read -rsp "Bot token: " BOT_TOKEN; echo
curl -s "https://api.telegram.org/bot${BOT_TOKEN}/getUpdates" > "$PREFIX/tmp/tg-updates.json"
node -e "const x=require(process.env.PREFIX+'/tmp/tg-updates.json'); for(const u of (x.result||[])){const c=u.channel_post?.chat||u.my_chat_member?.chat; if(c) console.log(c.id,c.title||'',c.type||'')}"
unset BOT_TOKEN
```

If getUpdates is empty, post a fresh channel message after adding the bot. If a webhook is already configured, getUpdates may be unavailable; remove the webhook only if you understand the effect on the existing bot integration, or use a separate storage bot.

## Important
- The invite URL `https://t.me/+...` is not the numeric channel ID.
- Telegram Bot API `getFile` download limit is 20 MB; this code uses 19 MiB to leave headroom. Larger DNG/ZIP files will be rejected. To support larger files, use a local Bot API server or MTProto client; this patch does not claim 2 GB support.
- Keep existing MongoDB URI and do not drop the `presethub_media` GridFS bucket. Legacy files continue to be served.
- Deleting a Telegram-backed media record attempts to delete its channel message first. If Telegram rejects deletion, metadata is retained for reconciliation.
- Run a staging upload and a paid-preset download test before switching production traffic.

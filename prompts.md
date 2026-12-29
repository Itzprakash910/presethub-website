# Codebase fix prompts (log)

## 3.26.5 — Razorpay checkout blocked ("This content is blocked")

Report: on the Razorpay payment page the browser shows "This content is blocked. Contact the site owner to fix the issue." (screenshot, mobile Chrome, purple Razorpay header).

Cause: Razorpay Standard Checkout creates an iframe from `api.razorpay.com` inside the site. The Content-Security-Policy `frame-src` and `connect-src` lists did not allow Razorpay, so the frame was blocked. The checkout theme colour is `#7c5cff`, which matches the purple header in the report.

Done:
- `backend/server.js`: `https://*.razorpay.com` added to `frameSrc` and `connectSrc` in both Helmet CSP blocks.
- `security:check`: new regression check (75/75 pass).
- Live header checked on a booted server: Razorpay now present in `frame-src` and `connect-src`.

Still open:
- Two Helmet CSP blocks in `server.js`. The later one is what the browser receives, and it does not allow `5gvci.com`, `3nbf4.com` and `libtl.com` that the earlier block lists. Decide and keep one block.
- If one bank still shows the blocked message after this fix, that bank page refuses to load inside a frame (its own `X-Frame-Options`). Check the admin Alerts page for "CSP violation reported by a browser" entries to see the blocked host, and ask Razorpay support about redirect mode for that payment method.

## 3.26.4 — Checklist pass from reference reels: ad sections, bot 2FA, CI, autosave

Prompt: "Website ko in videos ke hisaab se check karo: settings UX, micro-interactions, production readiness (speed, looks, security, reliability) aur SEO / AI search. Jo already hai use skip karo, jo missing hai use fix karo. Razorpay-only aur ₹1 trial ke rules mat badlo."

Done:
- Ads per section: `placement` field (all / featured / presets / text), admin "Show in" select, front-end `adsFor(section)`. Older ads default to `all`.
- Telegram bot: admin write actions (block, unblock, approve, reject, support status) are web-only when `ADMIN_REQUIRE_2FA=on` or the admin has 2FA on. Read-only commands unchanged. Uses `ADMIN_PATH` for the link when it is set.
- Admin ad form: autosave of a new ad's text fields in localStorage; cleared after a successful save.
- CI: syntax check of every `.js` file in `security.yml`.
- Uptime: `.github/workflows/uptime.yml` checks `/healthz` (database up) and `/api/presets` every 30 minutes.
- Cache: `app.js?v=3.26.10` (all pages + sw precache), SW `presethub-static-v28`, `admin.js?v=3.26.4`.
- `security:check` new check for the bot rule. BOT-GUIDE updated.

Checked, already in place (no change):
- Razorpay only; Cashfree, PhonePe, YOUPI: no new orders, webhooks and sweepers still on. ₹1 Pro trial once per account and per mobile number.
- CSRF checks, Helmet, rate limits, upload signature checks, webhook signature checks.
- Admin TOTP 2FA gate (`ADMIN_REQUIRE_2FA`), admin audit log, alerts for 5xx and security events (Gmail + Telegram).
- Connection pool (`maxPoolSize`); indexes on presets, text posts, ads, orders.
- Server-rendered listing and shayari pages, sitemap.xml, canonical tags, JSON-LD, BreadcrumbList, FAQPage.
- WebP thumbnails, lazy loading, cache headers, prefetch on hover, skeleton loaders, toasts, confirm for destructive actions, admin undo.
- Health endpoints `/health` and `/healthz`. Site controls (maintenance, read-only, IP block, sign out all).
- Mobile layouts (creator dashboard 3.26.3, admin cards 3.26.2), focus-visible styles.

Still open (needs you, or a bigger pass):
- Sentry / external error tracking: not added (needs an account and DSN). Alerts already cover 5xx and security events.
- Lint and type check: the project has no ESLint or TypeScript. Only the syntax check is in CI.
- Staging: create a second Render service with its own database and test there first.
- Load test: run a small test (autocannon or k6) on `/`, `/presets` and one detail page, and record the numbers here.
- Fonts: Inter and Noto Sans Devanagari are named in CSS but no font file is loaded, so there is nothing to preload. To add them: self-host woff2 files with `font-display: swap`, and preload only the main weight.
- Per-feature flags (trial, ad placements): only site-wide controls exist. Add flags in `siteControls` when needed.
- Search box on every long admin list; preset upload autosave (file inputs cannot be stored safely).
- FAQ: add an answer-ready question ("Lightroom preset kya hota hai?") and mirror it in the FAQPage JSON-LD.
- Home title tag is about 68 characters. Consider a shorter one after checking Search Console.
- Native confirm() dialogs could use the in-app modal style. Check home ad cards at 360px with live ads.

Verification: `node --check` on all .js files, 0 errors. Backend self-tests all pass (bot 60, consent 8, TOTP 6, QR 7, fixes 25, razorpay 8, email 23, hardening 25, others as listed in the test chain). `security:check` 74/74. `npm audit` not run in this environment.

## 3.26.3 — Creator dashboard responsive + UI/UX

Prompt: "Frontend ke sabhi files check karo (UI, text, styles, colours, buttons, code miss to nahi); mobile/desktop/iOS width ke hisaab se responsive karo; dashboard page ka UI/UX mobile phone ke liye theek karo."

Done:
- creator.html: dark-mode init before first paint, theme toggle in header, no aria-live on the whole dashboard.
- creator.css: rewritten mobile-first (one column under 720px). Fixes horizontal overflow at 360px, card-tables on phones, safe-area insets, 16px inputs, 44px+ tap targets, dark-mode badge contrast.
- creator.js: data-labels for cards, named Pro swatches, payout disabled-reason hint, jump chips, theme toggle, method switch without refetch, `--accent-ink` for readable button text on every Pro accent.
- style.css: `body.dark` gets `--surface`/`--card` (cookie banner was unreadable in dark mode). Version bumped to 3.26.6 across pages, server.js and sw.js; SW cache v27.

Checked (no change needed): all 18 HTML pages at 360px and 1280px: no horizontal overflow, no JS errors; wiring check PASS (157 API calls, every button has a handler); dashboard field names match backend `/creator/dashboard`; all dashboard icons exist.

Still open (not done in this pass):
- admin.html / admin.css were not reworked (CHANGELOG 3.26.2 says mobile card tables exist there).
- Cookie banner takes about 300px of a phone screen; consider a compact bar on phones.
- Preset/text cards on the public home page were not checked with live API data.

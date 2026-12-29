# Changelog

## 3.26.5 — Razorpay checkout blocked by Content-Security-Policy
- **Cause:** the checkout modal (`checkout.js`) opens an iframe from `api.razorpay.com` inside the PresetHub page. The Content-Security-Policy `frame-src` and `connect-src` lists did not include Razorpay, so the browser blocked the frame and showed "This content is blocked. Contact the site owner to fix the issue."
- **Fix:** `https://*.razorpay.com` added to `frame-src` and `connect-src` in both Helmet policy blocks in `backend/server.js`. Only Razorpay hosts were added; nothing else was loosened.
- **Verified:** the live `Content-Security-Policy` header from a booted server now includes Razorpay in `frame-src` and `connect-src`. `security:check` has a regression check (75/75 pass).
- **Note for the owner:** two Helmet policy blocks exist in `server.js`. The browser receives the later one. The earlier block allows some ad and Telegram SDK hosts (`5gvci.com`, `3nbf4.com`, `libtl.com`) that the later block does not. This was not changed. Decide which hosts should be allowed and keep one policy block.

## 3.26.4 — Checklist pass: ad sections, bot 2FA, CI, autosave
- **Ads per section:** home-page ads have a `placement` (all, featured, presets, text). Featured Presets, सभी Presets and Shayari & Text Prompts each show only the ads for that section. Older ads have no placement and keep showing everywhere. The admin ad form has a "Show in" choice. Ranking by click-through rate is unchanged.
- **Telegram bot, two-step rule:** Block, Unblock, Approve, Reject and support status changes no longer run from the bot when two-step verification is required (`ADMIN_REQUIRE_2FA=on`, or the admin has an authenticator app). The bot shows a button to the web admin panel. Read-only admin commands still work. Admins with 2FA should use the web panel for these actions.
- **Admin ad form autosave:** a new ad's text fields are kept in this browser until the ad is saved. The image file is never stored.
- **CI:** every `.js` file is syntax-checked in the security workflow before the self-tests.
- **Uptime check:** new `uptime.yml` calls `/healthz` (database must be up) and `/api/presets` every 30 minutes. A failed run sends GitHub's failure e-mail. Set the repository variable `SITE_URL` if the address changes.
- **Cache:** `app.js?v=3.26.10` on all pages and in the service worker; static cache `presethub-static-v28`; `admin.js?v=3.26.4`.
- **Checks:** `security:check` has a new check for the bot two-step rule (74/74 pass).

## 3.26.3 — Creator dashboard: mobile layout, dark mode, contrast
- **Mobile overflow fixed:** the dashboard was about 290px wider than a 360px phone, so the right side (KPI cards, presets table columns, header) was cut off. The grid now uses `minmax(0, 1fr)` and every child can shrink.
- **Phone layout:** presets and payout history become stacked cards with labels on phones and stay tables on desktop. KPIs show two per row on phones and three on desktop (no orphan card). Header nav scrolls sideways on phones; theme toggle sits beside the logo.
- **Section jump chips** (Earnings, Payouts, Posts, Boost) so long pages are easier to move through on a phone.
- **Dark mode:** the dashboard now follows the same `presethub_theme` choice as the site (it never applied before, because this page does not load `app.js`). A sun/moon toggle is in the header.
- **Dark mode cookie banner:** `--surface` and `--card` are now set for dark mode in `style.css`; the banner text was unreadable.
- **Pro colour swatches** show names (Gold, Rose, Ocean, Emerald, Classic); button text switches to white on the dark Classic accent for contrast.
- **Payouts:** the request button now says why it is off (not configured, no details, payout in progress, below minimum). UPI/Bank switching no longer refetches the dashboard.
- **Forms:** inputs use 16px text (no iOS zoom on focus), 46px tap height, and safe-area padding on notched phones. Toasts appear under the header on phones so the cookie banner does not hide them.
- **Screen readers:** the whole dashboard is no longer re-announced after each action (`aria-live` moved to the toast only).
- **Icons:** "Request payout" uses the money-transfer icon (it showed an arrow before).
- **Versions:** `creator.css`/`creator.js` 3.26.3, `style.css` 3.26.6 (all pages), service worker cache `presethub-static-v27`.

## Unreleased
- **Search:** searches can now be bookmarked and shared via `?q=`; selecting a category clears stale search results and the previous query.
- **Search API:** category and tag matches are returned as separate result groups.
- **Razorpay only:** Cashfree, PhonePe and YOUPI code, routes, webhooks, sweepers and settings are removed. Presets, Pro plans, the ₹1 trial, tips, boosts, coupons and refunds all use `/api/payments/razorpay/*`. Old orders stay in the database as history.
- **Referrals:** a referral counts once, only after the new account's e-mail is verified, and never for yourself (`utils/referral.js`). `REFERRAL_EVERY` and `REFERRAL_REWARD_DAYS` are configurable.
- **Cleanup:** `scripts/payments-cleanup.js` reports old orders, can expire pending legacy orders (`--expire-legacy`), and marks earlier referrals as counted (`--backfill-referrals`). Run it once after deploy.
 — Razorpay checkout and payment backend fixes
- **Payments:** Razorpay is the only active gateway (presets, Pro plans, tips, boosts). Checkout signature and webhook signature are verified before any order is fulfilled.
- **₹1 trial:** new `trial` plan (7 days, ₹1, env `PRO_TRIAL_DAYS` / `PRO_TRIAL_PRICE`), once per account.
- **Retired gateways (Cashfree, PhonePe, YOUPI):** no new orders (HTTP 410). Their webhooks, status refresh and sweepers stay on so payments already in flight still complete.
- **Fixes:** Order model accepts `trial` and `razorpay`; `/youpi/refresh` routes Razorpay orders correctly; verify never returns 500 after a captured payment.
- **Sign-in codes:** a device that passed the e-mail code skips it on later logins (password still checked; `TRUSTED_DEVICE_DAYS`, default 30). Password change or reset signs every device out of trust. Admins only if `ADMIN_TRUST_DEVICE=on`; admin two-step is never skipped.
- **Mail quota:** `OTP_DAILY_LIMIT` caps code e-mails per day (UTC). `GET /api/admin/otp-usage` shows today's count.
- **E-mail templates:** one branded layout for login, signup and password-reset codes and e-mail verification. Security policy, legal links, grievance officer, and a plain-text part.
- **Razorpay SDK:** server uses the official `razorpay` SDK (2.9.9) for orders and payment lookups. Create-order failures return 500. The checkout modal shows `payment.failed` reasons and keeps the modal open for a retry.
- **Razorpay refunds:** `refund.processed` webhook reverses a full refund (Pro time, preset earnings, tips, boosts, access). Partial refunds are only recorded.
- **Coupons on Razorpay:** `/coupon/check` and checkout use the same rules as before (usage limits, one use per account, no coupon on tips, boosts or the trial).
- **₹1 trial:** one per account and one per mobile number (stored as a keyed hash, key in `PHONE_HASH_KEY`). A second paid trial on the same number is held for a manual refund.
- **Abandoned checkouts:** Razorpay orders unpaid after an hour are checked with Razorpay, then expired and their coupon use is released. A late payment still fulfils.
- **Security:** preset upload resume no longer leaks other creators' file URLs (upload IDs are scoped to the uploader); owner cannot delete a preset with paid buyers; email change needs the current password and re-verification; `/users/:id/presets` reviews hide reviewer IDs; `/users/top` hides exact locations; admin password reset is Super-Admin only; support role can work support requests; user deletion keeps orders; password change keeps the current device signed in.
- **Tests:** `razorpay:test` added to `npm test`; `security-check` allowlist includes the Razorpay webhook; `PAYMENT_PROVIDER` removed from `.env.example`.

## 3.26.2 — Fixes from Search Console, PageSpeed and ads testing
- **Ads/promotions:** "Save ad" failed with "Too many fields" (form sends 11 fields, limit was 10). Limits raised, so ads can be created and show between presets.
- **Search Console:** removed `bluetooth`/`interest-cohort` from Permissions-Policy (Googlebot reported "Unrecognized feature"); `robots.txt` now allows `/api/ads/feed`; `/index.html` 301-redirects to `/`.
- **PageSpeed:** profile photos are served as 320px WebP (a 3.6 MB original was shown at 68x90).
- **Admin Users:** full row/column table (role, status, Pro plan + expiry, presets, views, downloads, earnings, orders/spent, followers, joined, last active) and a Manage window: make/remove admin with role, give/remove Pro days, block, delete, reset password, sign out, notify.

## 3.26.1 — Super-admin controls
- **Admin > Site controls & security** (Super Admin only): maintenance/read-only mode, IP block list (with expiry; your own and allow-listed IPs can never be blocked), emergency "sign out all users", per-user "Sign out everywhere", and an **environment health** checklist (shows only Set/Missing/Weak, never values).
- **ADMIN_PATH:** optional secret admin URL; `/admin` and `/admin.html` then return 404 and raise an info alert.
- **Tests:** `controls:test`, `secrets:scan` (no keys/passwords/personal e-mails in code), wiring and exposure checks run in `npm test`.

## 3.26.2 (addendum 2026-12-03) — Gmail mail system, alerts, admin UI, wiring check
- **Gmail e-mail:** `GMAIL_USER` + `GMAIL_APP_PASSWORD` (Google App password). One shared sender (`utils/mailer.js`) now serves signup/login codes, password-reset link, e-mail verification and admin alerts. Resend still works as fallback.
- **OTP codes** are now 6 letters+digits (e.g. `K7P4ZB`, no 0/O/1/I/L), 10 min, single use, 5 tries, HMAC-stored.
- **Alerts (Gmail + Telegram):** non-admin touching the admin API, admin without 2FA blocked, bursts of access-denied answers, placeholder admin account found.
- **Placeholder admin guard:** `@example.com` / `your-admin-email@` admins are never auto-created and raise a critical alert.
- **Admin UI:** mobile card tables with column labels, 14 missing icons (no more black squares), tidier buttons and sticky section nav.
- **Tests:** `npm run wiring:check` (every frontend API call has a backend route, every button has a handler), mail self-test, 52 security checks incl. "no code/secret files in the public folder".

## 3.26.2 (2026-12-03) — Admin hardening, schema, CI scanning
- **Admin 2FA gate:** `ADMIN_REQUIRE_2FA=on` (set in `render.yaml`) blocks the admin API for any admin without an authenticator app. Enable 2FA for your admin account first (`/api/auth/mfa/setup`).
- **Admin auto-lock:** admin panel signs out after 15 minutes of inactivity.
- **Admin UI:** sticky header + section nav, clearer tables/cards, visible focus states, security note.
- **Headers:** Permissions-Policy now also denies usb, bluetooth, serial, motion sensors and FLoC.
- **Legal/FAQ accuracy:** removed the wrong "YOUPI PG only" wording from Terms, FAQ, Download Guide and checkout toasts (site supports Cashfree/PhonePe).
- **SEO/AEO:** `FAQPage` structured data on the FAQ page (matches visible text).
- **CI:** CodeQL code-scanning workflow added. `security:check` now 45 checks.

## 3.25.7 (2026-12-03) — Email OTP, hardening, cleanup
- **New: email one-time code (OTP) on signup and login.** 6-digit code from `crypto.randomInt`, emailed through Resend, valid 10 minutes, single use, max 5 wrong tries, 60 s resend cooldown, max 5 emails/hour per address. Only an HMAC of the code is stored (new `otpchallenges` collection, auto-deleted by TTL index).
  - Signup: `POST /api/auth/signup` now sends the code and creates nothing yet; `POST /api/auth/signup/verify` creates the account (email marked verified).
  - Login: after the correct password, `POST /api/auth/login/verify` finishes the login. Admins with an authenticator app keep TOTP instead.
  - `POST /api/auth/otp/resend` only works for a signup/login that is already waiting (no mail-bombing of random addresses).
  - Turns itself off when `RESEND_API_KEY`/`MAIL_FROM` are missing, or with `EMAIL_OTP=off`.
- Share short-link codes now use `crypto.randomInt` (was `Math.random`).
- Privacy Policy updated (one-time code, Resend) — version `2026-12-03`.
- New tests: `npm run otp:test`; two new static checks in `security:check` (now 40).
- Cleanup: old per-version changelogs merged here; old audit/pagespeed reports removed; payment setup guides moved to `docs/`.

---

## PresetHub v3.26.2 – audit hardening patch

## Security fixes
- Removed startup-time privilege escalation: an existing non-admin account matching `ADMIN_EMAIL` is never promoted.
- Automatic first-admin creation now requires `ADMIN_PASSWORD` with at least 12 characters.
- Explicit `create-admin` bootstrap refuses to change an existing admin password or promote an existing non-admin account implicitly.

## Resource protection
- Reduced bulk upload count to at most 8 preset files and 8 preview images (16 total multipart files).
- Retained the 25 MB per-file parser cap and reduced aggregate bulk request cap to 200 MB. Because Multer memory storage buffers before aggregate validation, configure a matching or lower request-body cap at the reverse proxy and avoid high-concurrency bulk uploads on small instances.

## Deployment
- Added a hosting-neutral deployment guide for Node.js 20.x, MongoDB Atlas/GridFS, trusted proxy configuration, gateway webhooks, admin bootstrap and off-site backups.
- Added root preflight, test and security-check scripts.
- Preserved Cashfree, PhonePe and legacy Youpi payment modules and their webhook routes.

## Verification
- JavaScript syntax: 91 files checked, zero syntax errors.
- Backend self-tests: 151 passed, zero failed (bot 60, consent 8, TOTP 6, QR 7, fixes 13, PhonePe 12, profile 6, coupon 6, rate-limit 10, hardening 23).
- Static security checks: 38 passed after adding admin-bootstrap regression checks.
- Dependency installation and online vulnerability audit could not be completed in this environment; run `npm install` and `npm audit` before production release.

---

## PresetHub v3.25.5 — PageSpeed / console-error fix release

Based on the PageSpeed Insights reports (mobile + desktop, Nov 6 2026) and a code audit.

## Fixed
| Problem (report) | Cause | Fix |
|---|---|---|
| `…/auth/me` 401 ×4 in console (Best Practices 96) | Every page load asks `/api/auth/me`; logged-out visitors got 401 | `routes/auth.js`: no credentials at all → `200 {user:null}` (invalid/expired tokens still 401). `app.js`: guard in `openAccount()` |
| Render-blocking requests (80 ms desktop / 440 ms mobile) | `style.css` **and** `cookie-consent.css` blocked first paint | `cookie-consent.css` merged into `style.css`; link removed from all pages, `server.js` SEO head and `sw.js` |
| Hero image 1200×630 shown at ~550×290 (Improve image delivery) | One big PNG for every viewport | `hero-640.webp` + `srcset/sizes`; srcset dropped when the real featured preview replaces it |
| `/media/*` `net::ERR_FAILED` ×14 + 503 on API | GridFS streams kept running after the visitor cancelled; no `Content-Length`/304 → pool exhaustion under load | `/media`: ETag + 304, `Content-Length`, stream destroyed on client abort |
| Multi-MB preview images | Originals served for 500 px cards | Optional `/media/:id?w=320..1200` → WebP thumbnail via `sharp` (cached, max 2 parallel). Falls back to original if `sharp` missing. Cards/featured/hero request `?w=` |
| Minify JS/CSS, no compression | Sources served as-is | `utils/assetMinify.js`: esbuild minify + gzip/brotli in memory, `?v=` URLs cached 1 year, ETag/304. Sources in `/frontend` unchanged. `sw.js` excluded |
| Non-composited animations (`background-position`) | Skeleton shimmer | Shimmer now uses `transform` on `::after`; `prefers-reduced-motion` respected |
| "Links rely on color" (Accessibility 97) | Footer links (`@HeyOmii`) only coloured | Footer links underlined |
| llms.txt "Timed out fetching resource" | Served only by generic static handler | Explicit `/llms.txt` route (`text/markdown`, cached) |
| Image/font caching | No cache headers on static images | `Cache-Control: public, max-age=604800` for images/fonts |

## Other
- HSTS `includeSubDomains`/`preload` now switchable with `HSTS_INCLUDE_SUBDOMAINS=off`, `HSTS_PRELOAD=off`.
- Version bumped to 3.25.5 (all `?v=` URLs, `sw.js` cache names bumped so users get the new CSS/JS).
- `esbuild` and `sharp` added as **optionalDependencies** (install failure cannot break deploy).

## Not code bugs (action needed outside the ZIP)
- **503 on `/api/presets`, `/api/texts`, `/api/features/*`** are not returned by this code (only `/media` returns 503 when Mongo is not connected). They come from the host/proxy (cold start or overload on Render) — keep the instance warm (ping `/healthz`), use a paid/always-on plan, and check Mongo Atlas connectivity.
- Existing 2.29 MiB GridFS previews: thumbnails now fix delivery size; re-uploading as WebP still saves storage.
- Remaining "Reduce unused JS (55 KiB)" needs splitting `app.js` into route-level chunks (larger refactor).

## Deploy-log follow-up (Render, commit c9321d9)
- **Telegram 409 loop**: restart back-off was reset to zero as soon as the bot "started", so it retried every 20 s forever and kept kicking the other instance out. Now: back-off resets only after 90 s of stable polling, 409 waits 1→10 min with a clear log message, and the command menu is set once per process (stops the 429 flood).
- **Mongoose duplicate index warning** (`createdAt`): removed the extra `index: true` on AuditLogEntry (TTL index already covers it).

## Multi-tab audit fixes (approved #1–#4)
- **Cross-tab auth sync** (`app.js`): login, logout and account deletion are announced through a `BroadcastChannel('presethub-auth')`; other tabs re-read `/auth/me`, close open modals and refresh (fixes "tab B still shows user X while the cookie belongs to Y").
- **Double checkout** (`routes/cashfree.js`): a second `create-order` for the same user + preset + coupon within 10 minutes returns the already-open unpaid order (`reused: true`) instead of creating another payable order. Other order kinds are unchanged.
- **Pending profile** (`app.js`): `presethub_pending_profile` now stores `{uid, payload, t}`; only the same account applies it, entries older than 7 days or without uid are dropped.
- Not changed (not approved): profile last-write-wins, coupon check on paid orders only, Youpi payment route.

## PhonePe Payment Gateway (Standard Checkout v2) — new third provider
- `utils/phonepe.js`: OAuth token (cached, single-flight, retried once on 401), `POST /checkout/v2/pay`, `GET /checkout/v2/order/{id}/status`, webhook auth (`Authorization = SHA256(username:password)`), paise amount check.
- `routes/phonepe.js`: `create-order`, `subscribe`, `tip`, `boost` (same validation/coupons as Cashfree via shared `registerCheckoutRoutes`), `webhook`, `refresh/:orderId`, stale-order sweep. Orders are fulfilled **only** after PhonePe's status API says `COMPLETED` and the amount matches; webhook body is never trusted alone.
- `routes/payments.js`: `activeProvider()` now Cashfree → PhonePe → YOUPI, or force with `PAYMENT_PROVIDER=phonepe`. Order model enum + all `provider $in` filters include `phonepe`. Return page `/refresh` dispatches to PhonePe.
- Frontend: PhonePe = full-page redirect to the hosted checkout (`app.js`, `creator.js` boost); coupon dialog unchanged, phone number not required.
- Env: `PHONEPE_ENV`, `PHONEPE_CLIENT_ID`, `PHONEPE_CLIENT_SECRET`, `PHONEPE_CLIENT_VERSION`, `PHONEPE_WEBHOOK_USERNAME`, `PHONEPE_WEBHOOK_PASSWORD`, `PAYMENT_PROVIDER` (also in `.env.example` and `render.yaml`).
- Test: `node backend/scripts/phonepe-selftest.js` (mocked API/DB, 12 checks).

## Full-project review fixes
- `server.js`: `unhandledRejection` (log + throttled admin alert, site keeps running) and `uncaughtException` (alert, graceful shutdown, Render restarts the instance).
- `routes/presets.js`: list filters accept plain strings only (`?category[$ne]=x` no longer reaches MongoDB), NaN-safe `page`/`limit`/`rating`.
- `frontend/features.js`: toast now forwards its duration (streak message was cut short); `app.js`: `loadCategories(force)` honours `force`.
- `.env.example`: documented `AUTO_PUBLISH_LEGACY_PENDING`, `RENDER_EXTERNAL_HOSTNAME`.
- CI (`security.yml`) now also runs `npm test` (bot, consent, totp, qr, fixes, phonepe self-tests + security check); `npm test` includes the PhonePe test.

## Multi-tab leftovers fixed
- **Profile lost-update** (`models/index.js`, `routes/auth.js`, `app.js`): new `profileRev` counter. The client sends the revision it last saw; if the profile was saved in another tab/device meanwhile, the server answers `409 PROFILE_CONFLICT` with the current profile (atomic compare-and-increment, so two simultaneous saves cannot both win). The tab adopts the latest profile, drops its queued retry and asks the user to save again. Requests without `baseRev` (offline replay) still work.
- **Coupon used twice from two tabs** (`routes/cashfree.js` `resolveCoupon`, shared by Cashfree and PhonePe): besides one paid use per account, a second *unpaid* checkout with the same coupon for a different item is refused for 30 minutes. Retrying the same item is not blocked (presets reuse their open order).
- New self-tests: `profile-selftest.js`, `coupon-selftest.js` (in `npm test` and CI).
- Known limit: two simultaneous *subscription* checkouts of the same plan with one coupon are not blocked (retry of the same item is intentionally allowed).

## Security hardening pass (checklist audit)
- **New files**: `SECURITY.md`, `AUDIT.md` (git-ignored; delete after reading), `.github/dependabot.yml`, `deploy/{nginx.conf,htaccess,web.config}.example`, `utils/{rateLimit,passwordPolicy,honeypot,captcha,mailer,emailVerification}.js`, `middleware/adminIp.js`.
- **Rate limits** shared in MongoDB with memory fallback; `TRUST_PROXY_HOPS` configurable.
- **Public forms**: honeypot (always on), optional Cloudflare Turnstile (`TURNSTILE_*`), common-password denylist.
- **Admin**: optional `ADMIN_IP_ALLOWLIST`. **Server**: crash handlers, slow-client timeouts, CSP violation reports (`/api/csp-report`).
- **Injection guard**: deep-nesting bypass closed, malformed URL no longer 500, repeated query params collapsed.
- **E-mail verification** (soft; `REQUIRE_VERIFIED_EMAIL=on` to enforce), resend action in the account menu.
- **Account deletion** removes more personal data; broken duplicate delete handler fixed. **Polling** pauses on hidden tabs.
- New self-tests: ratelimit, hardening (in `npm test` and CI); security-check now 36 checks.

## Pre-launch audit round (see AUDIT.md — delete it after reading)
- New pages: `copyright-policy.html`, `community-guidelines.html` (footer links on all pages, sitemap).
- Checkout shows billing terms (one-time, no auto-renewal, refund link); account deletion also removes Boost records and unlinks consent proofs; ad-check timer pauses in hidden tabs and stops after warning.
- All asset URLs unified to `?v=3.25.5` (they are cached for a year); `backend/.npmrc` (`save-exact`).
- Still needs you: commit a `package-lock.json`, run `npm audit`, Atlas network rules, `TRUST_PROXY_HOPS`.

## v3.26.2 — footer consistency (all pages look like Home)
- `content.css`: removed the footer overrides (margin 40px, 15.2px headings, different grid, underlined links, single column on phones) that made every content page differ from Home. All static pages now use the footer rules of `style.css` only.
- Server-rendered pages (preset view, profile, shayari/text, tags, preset lists; `server.js`, `seo/listPages.js`, `seo/shayariPages.js`): the footer was placed *inside* the page container (narrower, inset by 16px on phones). It now sits after `</main>`, full width, exactly like Home; `style.css` removes the extra bottom spacing so the gap above the footer is Home's 48px.
- Verified in a real browser at 1280px and 390px: footer width, padding, margin, radius, grid columns, gaps, heading and link sizes are identical to Home on all 15 static pages and on the server-rendered page structures.
- Assets bumped to `?v=3.26.2` (+ service-worker cache names) so visitors get the new CSS despite the 1-year cache.

---

## PresetHub v3.25.4

## Performance and accessibility
- Removed the external Google Fonts stylesheet request and switched to system font fallbacks to avoid font network failures and reduce render-blocking requests.
- Added intrinsic hero image dimensions and high-priority async decoding for the featured hero preview.
- Ensured the dynamically selected hero preview is eager/high-priority while below-the-fold featured cards remain lazy-loaded.
- Improved contrast for shayari tags and creator badges, plus visible link and keyboard-focus affordances.

## Security headers
- Added a narrow `script-src-elem` allowlist for the AdSense AMP runtime and existing trusted providers to address the reported CSP block.
- Removed unused Google Fonts CSP origins.
- Enabled production HSTS with one-year max-age, includeSubDomains and preload. Confirm all subdomains are HTTPS-only before deployment.

## Preserved
- MongoDB / GridFS storage, authentication, admin, Telegram bot, preset flows, subscription and payment routes were not intentionally removed or rewritten.

## Known follow-up
- The ~2.29 MiB featured preview in the Lighthouse report is a live MongoDB GridFS media object and is not present in this source ZIP. Re-upload an optimized WebP/AVIF preview (recommended 100–250 KB) or configure an image transformation service. Existing media data was not modified.
- Re-run mobile and desktop PageSpeed after deployment; verify AdSense, Cashfree, login, protected downloads and CSP in browser DevTools.

---

## PresetHub v3.25.3 — review fixes (bugs, logic, SEO, privacy)

## Bugs fixed
- **Users looked logged out on shared/mobile networks** (`routes/auth.js`): a second rate limiter inside the auth router counted `GET /api/auth/me` (called on every page load). After 15 calls in 15 minutes from one IP the API returned 429 and the app treated it as "not logged in". Reads are now skipped; only writes are counted.
- **Moderation was undone on every restart** (`server.js`): all `pending` presets were set to `approved` at each boot. Now opt-in via `AUTO_PUBLISH_LEGACY_PENDING=on` (one-time migration).
- **Paid but not fulfilled** (`routes/payments.js`): if fulfilment threw after the order became `paid`, nothing retried and nobody knew. The error is now stored on the order and a critical admin alert is sent.
- **Download counter inflation** (`routes/presets.js`): logged-out visitors counted a download on every call (also raised Featured ranking). Now one per visitor + preset per 30 minutes.
- **Referral**: the referrer was rewarded before the new account was saved (and with a read-modify-write that lost counts under load). Reward now follows a successful save and uses atomic `$inc`.
- **Signup scalability**: signup loaded every username in the database. Now an indexed lookup per candidate.
- **Account deletion** is blocked while a payout is `requested`/`approved` (money would be lost).
- **Logout** works even when the session already expired.
- **Graceful shutdown** (`server.js`): HTTP server and MongoDB are now closed before exit (10 s limit).

## SEO / analytics
- Missing presets, profiles and unknown URLs now return **HTTP 404** (they returned 200 with the home page = soft 404).
- `sitemap.xml`: duplicate URLs removed, cached for 1 hour (it ran 6 DB queries per request), only creators that have published presets, image URLs resolved with `seoAssetUrl`.
- Server-rendered pages (preset, profile, shayari, lists) now include the consent-gated `tracking.js`, so GA4 / Pixel work on the pages Google visitors land on.
- JSON-LD `aggregateRating` only when real reviews exist (was always at least 1). `hreflang` is `en-IN` (was `hi` on English pages).

## Security / privacy (DPDP)
- Password-reset token is removed from the address bar immediately and never sent to GA as page URL.
- Short-link clicks no longer store IP addresses; `ShareClick` rows expire after 180 days; click counter is atomic.
- `/me` and profile responses no longer include the Telegram link hash.

## Tests
- New `npm run fixes:test` (13 checks), included in `npm test`. Security check allow-list now includes public `POST /logout`.
- Asset cache-bust version `?v=3.25.3`.

## Still open (decisions for the owner, not changed)
- `CASHFREE_ENV=sandbox` in `render.yaml`; switch to `production` before real money.
- Admin two-step verification is optional per admin; consider enforcing it.
- Email is not verified at signup (`verified: true`).
- Uploads are buffered in RAM; lockout counters are in memory (reset on restart); backups live on Render's disk (copy off-site).
- Deleting a creator account also deletes presets that other people bought.
- Google Fonts are loaded from Google (privacy policy mentions it); self-hosting would remove that transfer.

---

## PresetHub v3.25.2 — bug, security, bot and compliance fixes

## Bugs fixed
- **Admin/creator pages were cached publicly** (`server.js`): `no-store` was overwritten by `public, max-age=300`. Private pages now stay `no-store`.
- **Coupon uses leaked** (`routes/cashfree.js`): a use reserved at checkout is now given back when the order expires, is cancelled or fails.
- **Coupon scope**: coupons now apply only to presets and Pro plans (not tips or boosts), and each account can use a coupon once after a paid order.
- **Pro vs paid presets** (`routes/presets.js`): `/download` and `/bulk-download` let Pro users through, but `/file` then returned 403 (and a download was counted). Paid presets now always need a purchase, consistently. Pro keeps ad-free, badge and 30-item bulk download. To make Pro include paid presets instead, change `/:id/file` and `/media/:id` too.
- **Password rules in the UI**: signup, reset and change-password forms require 10 characters (matching the server). Login no longer blocks older, shorter passwords.
- **Rate-limit alert** now reports the real limit instead of a fixed "300".

## Security
- **Login lockout** is now keyed by account + IP, so a stranger can no longer lock a real user (or the admin) out. A higher per-account ceiling (5x) still blocks distributed guessing.
- **Login timing**: unknown emails now run the same bcrypt work, so timing no longer reveals registered emails.

## Round 2 (users, admin, bot review)
- **Free Pro exploit closed** (`routes/users.js`): `POST /api/users/ads/watched` gave 10 Pro days for every 10 calls with no proof an ad was watched, and the website never uses it. It now returns 410. Re-enable only with server-side ad verification.
- **Telegram link code** (`bot.js`): added a global attempt ceiling (40 per 10 minutes) so the 6-digit code cannot be guessed from many throw-away Telegram accounts.
- Reviewed and found sound: admin role guard and audit trail, refund flow, payout balance and race guard, block/delete protection for admins.

## Round 3 (second full review: presets, shares, texts, payments)
- **Share stats could bloat a preset document** (`routes/presets.js`): `POST /presets/:id/share` is open to anyone and created a new `shareStats.<platform>` key for every distinct text. It now accepts a fixed list of platforms (others count as `other`).
- **View and ad-impression counters could be inflated** by calling the open endpoints in a loop (this also pushed presets up the Featured ranking and triggered milestone notifications). Presets and text posts now count one view per visitor per 30 minutes (impressions: 5 minutes), via `utils/dedupe.js`. Views are counted only for approved presets.
- **Abandoned checkouts never closed** (`utils/cashfree.js`, `routes/cashfree.js`, `server.js`): Cashfree orders expired after 30 days, so unpaid orders stayed open and held coupon uses. Orders now expire after 60 minutes, and a sweeper (every 15 minutes) closes stale orders, releases their coupon use, and still fulfils a late PAID one.
- **Short links** (`routes/share.js`): the platform value is validated, an existing link for the same preset and platform is reused, and each user is capped at 1000 links.
- **Preset upload and edit**: single uploads now clean tags the same way as edits (max 10, 30 characters each) and clamp the price; editing can no longer set an empty preset name.
- **`GET /presets/featured`** joined every comment on every request; the result is now cached for 60 seconds.

## Round 4 (security review)
- **Service worker cached private API data** (`frontend/sw.js`): now an allowlist of public endpoints only; old caches are purged and the cache is cleared on logout (`app.js`).
- **Host-header-safe redirects** (`server.js`) and **`/.well-known/security.txt`** (with `Expires`).
- **JWT algorithm pinned to HS256** on every sign/verify, including preset download tickets.
- **New files**: `SECURITY.md`, `docs/SECURITY-REVIEW.md`, `backend/scripts/security-check.js` (`npm run security:check`), `.github/workflows/security.yml`, `.github/dependabot.yml`.

## Round 5: Telegram bot rewrite (`backend/bot.js`, `utils/botKit.js`)
- One command registry drives every command, `/help`, the Telegram menu, "did you mean" suggestions and the inline buttons. 53 commands incl. `/free`, `/toprated`, `/top`, `/saved`, `/orders`, `/earnings`, `/referral`, `/privacy`, `/forgetme`, and admin `/support`, `/errors`, `/botstats`.
- New welcome (different for visitors, linked users, blocked accounts, admins) with inline buttons and a persistent reply keyboard; deep link `/start preset_<id>`.
- Inline UI: preset cards (Download, Like, Save, Share, Open), paged lists with filters and sort, account hub, 7-step upload wizard with buttons, shayari browser and guided posting, account-help flow, admin panel with confirmations before Block and Reject.
- Wrong commands and buttons: mistyped commands get suggestions, missing arguments show usage and an example, stale buttons explain themselves, odd input is sanitised.
- Errors: classified (usage, auth, forbidden, not found, rate limit, server down, server error, database, Telegram), the user gets a clear message with a reference code, and serious errors reach the admin with the same reference. `/errors` and `/botstats` for admins.
- Fixed bugs from the old bot: the "❓ Help" keyboard button only sent the text "/help"; commands typed during upload became the preset name; the Pro text promised free paid presets; Markdown broke on names with `*` or `_`; preview photo failures were not caught; no ID validation before API calls; the bot could be stuck "not started" because `launch()` never resolves, and a 409 during overlapping deploys was not recovered. `server.js` no longer re-starts the bot every 15 s (the bot restarts itself with backoff).
- Docs: `docs/BOT-GUIDE.md` (generated from the registry). Tests: `npm run bot:test` (60 checks).

## Round 6: PDF checklists (27-step security + India privacy playbook)
- **Admin two-step verification** (TOTP, no new packages): setup and backup codes in Admin → System, login asks for the code, each code works once. The old `ADMIN_MFA_REQUIRED` setting did nothing and the Privacy Policy claimed a feature that did not exist; both fixed.
- **Consent**: granular cookie banner (Analytics / Advertising / Marketing, Reject, Customize, withdraw from the footer), GA4 and Meta Pixel now wait for their own purpose, every choice is recorded (3 years, no IP). Signup requires Terms/Privacy acceptance and an 18+ confirmation and stores the record. Cookie Policy now has the tool table.
- **No placeholders**: the Privacy and Refund pages read business and grievance-officer details from `LEGAL_*` / `GRIEVANCE_*` variables (`/api/legal/contact`); fallbacks are truthful.
- **Policy matches the code**: Google AdSense, Telegram, push, location, fonts and retention periods are disclosed; account deletion no longer deletes order records the policy says are kept.
- **Data minimisation**: the bot stores no profile for visitors who have not linked an account (old placeholder profiles are purged); unlinking removes the stored Telegram profile; support requests expire after one year.
- **Backups are encrypted** (AES-256-GCM, `BACKUP_ENC_KEY` or derived from `PAYOUT_ENC_KEY`) with `scripts/decrypt-backup.js`.
- **Bug**: `Permissions-Policy: geolocation=()` blocked the "nearby creators" feature; now `geolocation=(self)`.
- Docs: `docs/SECURITY-27-CHECKLIST.md`, `docs/PRIVACY-COMPLIANCE-CHECKLIST.md`, `docs/DATA-MAP.md`, `docs/INCIDENT-RESPONSE.md`. `npm test` runs bot, consent, TOTP and security checks (26 static checks).

## Round 7: Share Preset QR (screenshot bug)
- **Cause of "QR image is temporarily unavailable":** the QR came from a third-party service (quickchart.io) that was unreachable, and every shared link was being sent to that service. QR codes are now generated in the browser by `frontend/qr.js` (no service, works offline). The encoder was checked with a real decoder (OpenCV) on 2,100+ codes: versions 1-10, every mask, all four error-correction levels, Unicode.
- **New QR card** (`frontend/share-card.js`): preview image, preset name, creator with follower count, rating and review count, likes, views, downloads, price, category, the QR, the short link and the site name. Buttons: **Download QR Card** (PNG), **QR only** (PNG), **Share image** (where the phone supports it) and **Copy Short Link**. "Copy Image + Link" is removed. If the preview image or creator data cannot be loaded, the card still builds; if the card fails, a plain working QR is shown.
- **Scanning opens the full website with the preset**: the short link goes straight to `/?preset=<id>` (preview, download or buy, like, save, comments, reviews, share), not to the static SEO page. QR scans are counted separately (`?src=qr`). The SEO preset page's "Open & Download" button now opens the same view instead of the home page.
- **Bugs found while testing**: the one-time service-worker reload could interrupt a visitor and drop a deep link (now it waits until no dialog is open, and `?preset=` stays in the address bar); server-rendered pages still requested old asset versions (`?v=3.2.0`/`3.4.0`).
- Tests: `npm run qr:test` (7), `python3 backend/scripts/e2e/share-qr.py` (15 checks in headless Chromium: deep link, card, both downloads, QR decoded from the PNGs, failure cases), `security:check` (28).

## Config
- `render.yaml`: note added that `CASHFREE_ENV` is `sandbox` (test mode). Switch to `production` for real payments.
- Cache-bust version `?v=3.25.2` on frontend assets and service worker.

## Known, not changed
- Uploads are buffered in RAM (up to 100 MB per preset, 300 MB per bulk request). Consider streaming to GridFS on a small Render instance.
- Lockout counters are in memory (reset on restart).
- Signup still says "User already exists" (email enumeration trade-off).
- Admin refund of an order whose earnings were already paid out reduces the creator's balance only down to zero (no negative balance), so that money is not recovered automatically.
- `GET /api/users/:id/earnings` shows gross sales (not the creator share) and a `canWithdraw` flag that the real payout flow does not use.

---

## PresetHub v3.25.0 — UI fixes from device screenshots

## Footer (every page)
- The same footer as the homepage on every public page, including privacy, refund, terms, shayari, preset and list pages.
- Icons (social, Install App, Telegram, camera) now load on static pages: `icons.css` is linked on every page. These pages were missing it.
- Footer Legal list has a **Cookie settings** link that reopens the consent banner.

## Streak and My dashboard moved to the profile menu
- Removed from the homepage "Today on PresetHub" strip.
- Profile menu: "N-day streak · Check in" (runs the daily check-in) and "My dashboard" (opens the creator dashboard). Both require sign-in.

## Ads between presets
- New `GET /api/ads/feed` returns up to 12 active ads (impressions counted once per load).
- A sponsored card appears after every 6 presets. It uses the same card size, layout and buttons as a preset, with a "Sponsored" tag.
- Clicks open the advertiser link in a new tab (http and https only) and are counted (`POST /api/ads/:id/click`).
- The old single banner above the feed is gone.

## Header: Pro (subscription) button
- A round crown button with the same size as the other header buttons. The label stays available to screen readers.

## Cookie settings and banner
- The floating "Cookie settings" pill that covered content is removed. The footer link does the same job.
- On phones the banner buttons sit in a two-column grid, so labels are no longer cut off.

## Preset cards
- The action row wraps: icon buttons on one row, "Open" full width below. Nothing is pushed out of the card.

## Checks run
- Syntax of all JS files; undefined names in the changed files; HTML local links; one footer per public page.

## Not verified here
- The layouts above are checked by code and markup only. Look at the homepage, a preset card, a shayari page, the privacy page and the header on a phone after deploy.
- Feed checks (presets, categories, shayari, ads, tags, daily picks) need a live run against the database.


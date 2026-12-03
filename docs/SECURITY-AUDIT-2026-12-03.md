# PresetHub — Security & readiness review (3 Dec 2026)

Method: static review of the code (not a penetration test), checked against the 27-point checklist, the 30-vulnerability list, the 103-point production list, the BOLA/IDOR and health audit prompts, and the DPDP privacy playbook.

## Changes made
| # | Change | Why |
|---|---|---|
| 1 | Email OTP on signup + login (`utils/emailOtp.js`, `routes/auth.js`, `app.js`) | Stops fake-email signups and password-only account takeover |
| 2 | Share short codes use `crypto.randomInt` | `Math.random` is predictable (checklist: predictable tokens) |
| 3 | Privacy Policy + version bumped for the OTP email | Policy must match real data flows |
| 4 | New `otp:test` (15 checks) and 2 new static checks (40/40 pass) | Regression protection |
| 5 | Removed old per-version changelogs, old audit/pagespeed reports; payment guides moved to `docs/` | Repo cleanup |

## Verified OK in code (already in place)
HS256-pinned JWT + session versioning, httpOnly/Secure/SameSite cookies, double-submit CSRF, helmet CSP without unsafe-inline scripts, strict CORS allow-list, bcrypt(12) + common-password denylist, shared Mongo rate limits + lockout, honeypot/Turnstile, NoSQL-operator guard, escaped regex search, signed + timing-safe payment webhooks, server-side prices, admin router auth + role + optional TOTP/IP allow-list, encrypted backups, audit log, account deletion, security.txt, consent-aware analytics, robots/llms/sitemap for AEO/GEO.

## Not verified (could not be done in this environment)
- `npm install` / `npm audit` (no network) — **run `npm audit --omit=dev` yourself.**
- No `package-lock.json` is committed: run `npm install` in `backend/`, commit the lockfile, deploy with `npm ci`.
- No live server, MongoDB, Resend, or payment sandbox was run. The OTP logic was tested with an in-memory stand-in only; test real signup/login once on staging.
- Full line-by-line IDOR review of all 18 route files was not completed; spot checks only. Do the two-account test (A tries B's data) before launch.

## Low-severity observations (not changed)
- CSP `style-src 'unsafe-inline'` and `img-src https:` are broad (needed by current UI/ads).
- `middleware/auth.js` re-issues the auth cookie from a Bearer token; harmless today, remove when Bearer clients are retired.
- `bot.js` downloads `ticket.downloadUrl` from your own API; keep `API_BASE` fixed to your domain.

## You must do (outside the code)
1. Render env: `RESEND_API_KEY` + `MAIL_FROM` (verified domain, SPF/DKIM/DMARC) so OTP emails work; otherwise OTP stays off.
2. `CASHFREE_ENV=production` only after live keys + a real test payment. Rotate any key ever shared in chats.
3. 2FA on GitHub, Render, Atlas, Cloudflare, domain, Gmail. Test an Atlas restore.
4. Cloudflare in front → `TRUST_PROXY_HOPS=2`. Optional: `TURNSTILE_*`, `ADMIN_IP_ALLOWLIST`, `REQUIRE_VERIFIED_EMAIL=on`.
5. Fill `LEGAL_ENTITY_NAME`, `LEGAL_ADDRESS`, `GRIEVANCE_OFFICER_*` (legal pages need real details). Have an Indian lawyer review Terms/Privacy before heavy marketing.

## Addendum: gap review against the new guides (admin panel, DPDP, launch/SEO, 103-point)
| Guide item | Status |
|---|---|
| Admin roles, audit log, server-side checks, refund approval above Rs 5,000 | Already in place |
| Admin 2FA | **Now enforceable** (`ADMIN_REQUIRE_2FA=on`) |
| Admin auto logout | **Added** (15 min) |
| Admin UI polish | **Added** |
| Data export / delete account (DPDP, #84/#85) | Already in place (`/api/auth/my-data`, account deletion) |
| Wrong payment provider named in Terms/FAQ | **Fixed** |
| FAQ schema, sitemap, robots (AI bots allowed), llms.txt, canonical, OG | Present / added |
| Static pages need unique titles, GSC/Bing submission, backlinks, content | **You must do** (cannot be done in code) |
| Lockfile + `npm audit` | **You must do** (no network here) |

Honest note: nobody can guarantee #1 on Google. The code now removes technical blockers; ranking needs useful content, backlinks and time.

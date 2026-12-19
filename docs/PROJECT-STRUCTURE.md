# PresetHub project structure

Map of the repository at version 3.26.2, generated on 2026-12-19 from the tracked files. Update this file when files are added or removed. Secrets are never stored here: real values live only in Render's environment settings (the names are in `backend/.env.example`).

```
.github/
  workflows/
    codeql.yml                      # CodeQL code scanning on push and pull requests
    security.yml                    # Security workflow: npm audit and the backend test suite
  dependabot.yml                    # Dependency update pull requests (npm for backend, GitHub Actions)
backend/
  config/
    db.js                           # MongoDB connection and pool settings
    mongoStorage.js                 # GridFS storage for preset files and images
    telegramStorage.js              # Telegram channel storage option for preset files
  middleware/
    adminIp.js                      # Admin IP allowlist (ADMIN_IP_ALLOWLIST)
    adminMfa.js                     # Admin two-step gate: account has an authenticator app AND this session passed its code
    auth.js                         # Session and bot token checks, admin role lookup
    upload.js                       # Upload checks: file types, size, magic bytes, zip safety
  models/
    index.js                        # All Mongoose schemas (User, Preset, Order, Payout, Coupon, Boost, AuditLogEntry and others)
  routes/
    admin.js                        # Admin APIs: overview, users, payouts, refunds, coupons, boosts, audit log, roles
    ads.js                          # Home ads API
    auth.js                         # Sign-up, login, MFA, profile, my-data export, bot link code, account deletion
    cashfree.js                     # Cashfree checkout (preset, Pro, tip, boost), coupon check, signed webhook
    chat.js                         # Support chat
    collections.js                  # Preset collections (playlists)
    comments.js                     # Comments on presets
    creator.js                      # Creator dashboard, payout details, payout requests, Pro theme
    features.js                     # Daily picks, streak, leaderboard, feed, reports, creator overview
    legal.js                        # Business and grievance-officer contact details for legal pages
    payments.js                     # Shared payment logic and order fulfilment
    phonepe.js                      # PhonePe checkout and webhook
    presets.js                      # Presets: list, categories, search, upload, download, bulk
    reviews.js                      # Verified-buyer reviews
    search.js                       # Search API
    share.js                        # Share links and click tracking
    texts.js                        # Shayari and text prompts API
    users.js                        # User profiles, follow, notifications, sign-in e-mail change
  scripts/
    e2e/
      share-qr.py                   # End-to-end share QR check (Python)
    bot-selftest.js                 # Bot checks; with --docs it regenerates docs/BOT-GUIDE.md
    consent-selftest.js             # Cookie consent and tracking checks
    controls-selftest.js            # Super-admin controls: permissions, IP block guard, maintenance guard
    coupon-selftest.js              # Coupon rules, one paid use per account, two-tab checkout race
    decrypt-backup.js               # Decrypts an encrypted backup file (keys from env)
    fixes-selftest.js               # Regression checks for earlier fixes
    generate-vapid.js               # Creates web-push keys (npm run generate-vapid)
    hardening-selftest.js           # Password policy, honeypot, admin IP allowlist, injection guard, e-mail verification
    mail-selftest.js                # Mailer checks with a fake transport (no real e-mail sent)
    otp-selftest.js                 # E-mail OTP checks with an in-memory store
    phonepe-selftest.js             # PhonePe gateway checks (mocked API)
    profile-selftest.js             # Profile edit conflict checks (two tabs saving the same profile)
    qr-selftest.js                  # QR encoder checks
    ratelimit-selftest.js           # Rate-limit store and in-memory fallback checks
    secrets-scan.js                 # Looks for secrets and personal details written in code
    security-check.js               # Static security checks (npm run security:check)
    session-selftest.js             # Session tokens, bot token, admin 2FA session gate, MFA claim, e-mail change rule
    totp-selftest.js                # Authenticator (TOTP) checks
    wiring-check.js                 # Checks that routes, pages and scripts are wired together
  seo/
    footer.js                       # Shared site footer for server-rendered pages
    listPages.js                    # Server-rendered list pages (presets, tags, categories, profiles)
    shayariPages.js                 # Server-rendered shayari pages
  utils/
    alerts.js                       # Admin alerts (Telegram, e-mail, panel), process handlers, DB monitor
    assetMinify.js                  # Minifies the CSS and JS that the server serves
    backupCrypto.js                 # Encrypts and decrypts backup files
    boosts.js                       # Boost prices and timing
    botKit.js                       # Shared bot helpers: API calls, error messages, command registry
    captcha.js                      # Captcha check for sign-up and forms (Turnstile)
    cashfree.js                     # Cashfree REST client and webhook signature check
    coupons.js                      # Coupon rules and discount maths
    crypto.js                       # AES-256-GCM encryption for payout details and MFA secrets
    dedupe.js                       # Duplicate checks for uploads and presets
    emailOtp.js                     # E-mail one-time codes for sign-in
    emailVerification.js            # Verification e-mail links
    errorHandler.js                 # Error mapping (production-safe messages)
    features.js                     # Streak, creator level, caption generator, daily index
    honeypot.js                     # Hidden-field trap for bots on forms
    imageResize.js                  # Image resizing (sharp) for avatars and previews
    legal.js                        # Legal page helpers
    mailer.js                       # Shared mailer (nodemailer) and the user e-mail helper
    notifications.js                # In-app notifications
    passwordPolicy.js               # Password rules and the common-password block
    payouts.js                      # Payout rules, UPI/IFSC/account validation, creator share
    permissions.js                  # Admin role permission map and refund limit
    phonepe.js                      # PhonePe API client
    plans.js                        # Pro plans and prices (overridable with env vars)
    rateLimit.js                    # Rate limiter with shared store and in-memory fallback
    security.js                     # Lockout, rate limits, bot guard, zip checks, safety helpers
    siteControls.js                 # Super-admin site controls: maintenance mode, IP blocks, environment report
    tick.js                         # Follower-based verification tick
    totp.js                         # Authenticator-app codes (TOTP) with replay protection
    validators.js                   # Request validation rules
    viral.js                        # Viral detection and broadcast
  .env.example                      # Environment variable template (no secrets)
  .npmrc                            # npm settings (commit the lockfile, install with npm ci)
  backup.js                         # MongoDB JSON backup (daily timer and npm run backup)
  bot.js                            # Telegram bot (Telegraf): menu, /link, admin commands, channel posts
  create-admin.js                   # Grants the admin role to an e-mail address (npm run create-admin)
  models.js                         # Re-export of models/index.js (compatibility)
  package.json                      # Backend dependencies, scripts and version
  server.js                         # Entry point: security headers, routes, SEO pages, sitemap, cron jobs
deploy/
  htaccess.example                  # Example Apache config for hosts other than Render
  nginx.conf.example                # Example Nginx config for hosts other than Render
  web.config.example                # Example IIS config for hosts other than Render
docs/
  archive/
    SECURITY-27-CHECKLIST.md        # Archived: earlier checklist snapshot (superseded)
    SECURITY-REVIEW.md              # Archived: earlier review (superseded)
  BOT-GUIDE.md                      # Telegram bot command guide (generated from the bot command list)
  CASHFREE-SETUP.md                 # Cashfree sandbox and production setup
  COMPLIANCE.md                     # DPDP, consumer rules, launch SEO, admin guide and breach plan
  DATA-MAP.md                       # Personal data and tracker inventory
  DEPLOYMENT-NEUTRAL.md             # Deploying on a host other than Render
  INCIDENT-RESPONSE.md              # What to do in a breach or a leaked key
  PRIVACY-COMPLIANCE-CHECKLIST.md   # Privacy policy checked against actual practice
  PROJECT-STRUCTURE.md              # This file: map of the repository
  README.md                         # Index of the docs, with the status of each one
  SECURITY-AUDIT-2026-12-03.md      # Latest security and readiness review, with follow-up
  TELEGRAM-STORAGE-SETUP.md         # Storing preset files in a private Telegram channel
  YOUPI-PAYMENT-SETUP.md            # YOUPI payment setup (legacy fallback)
frontend/
  assets/
    icons-pack/
      svg/
        *.svg                       # SVG icons used as CSS masks (85 files)
    icons/
      apple-touch-icon.png          # PWA icon
      favicon.ico                   # PWA favicon
      icon-192.png                  # PWA icon 192 px
      icon-48.png                   # PWA icon 48 px
      icon-512.png                  # PWA icon 512 px
      icon-96.png                   # PWA icon 96 px
      icon-maskable-512.png         # Maskable PWA icon 512 px
    images/
      hero-640.webp                 # Homepage hero image (640 px WebP)
      og-image.png                  # Social share image (Open Graph)
      presethub-p-logo.jpg          # Logo
    LICENSE-FONTAWESOME.txt         # Font Awesome icon license
  about.html                        # About page
  admin-controls.js                 # Admin: site controls and security (super admin)
  admin-users.js                    # Admin: per-user "Manage" window (role, Pro, block, delete, reset)
  admin-v32.js                      # Admin panels: overview, alerts, system, subscriptions, reports, moderation
  admin.css                         # Admin panel styles
  admin.html                        # Admin panel page (private, noindex)
  admin.js                          # Admin panel core logic (overlaps admin-v32.js, see the follow-up in the security audit)
  ads-init.js                       # AdSense queue init (external so the strict CSP allows it)
  ads.txt                           # AdSense publisher file (must stay at root)
  app.js                            # Main site logic: catalogue, checkout, auth UI, menus
  apple-touch-icon.png              # iOS home-screen icon
  async-css.js                      # Switches stylesheets marked data-async-css from print to all once loaded
  blog.html                         # Blog page
  community-guidelines.html         # Community guidelines page
  contact.html                      # Contact page
  content.css                       # Styles for content pages and footer
  cookie-consent.css                # Cookie banner styles
  cookie-consent.js                 # Consent manager (granular, withdrawable, recorded)
  cookies.html                      # Cookie policy page
  copyright-policy.html             # Copyright policy page
  creator-program.html              # Creator program page
  creator.css                       # Creator dashboard styles (uses the site theme variables)
  creator.html                      # Creator dashboard page (private, noindex)
  creator.js                        # Creator dashboard: profile, earnings, viral posts, prompts, payout requests
  download-app.html                 # Install-app page
  download-app.js                   # Install-app prompt
  download-guide.html               # Download guide page
  faq.html                          # FAQ page
  favicon.ico                       # Browser favicon
  features.js                       # Daily picks, streak, leaderboard, follow feed, creator earnings, collections
  googlebd85aa1dfde78f37.html       # Search Console verification file (must stay at root)
  icons.css                         # Local icon pack masks (cached by the service worker; no icon CDN needed)
  index.html                        # Homepage
  legal.js                          # Fills business and grievance-officer details on legal pages
  lightroom-guide.html              # Lightroom guide page
  llms.txt                          # Site summary for AI models
  manifest.json                     # PWA manifest
  privacy.html                      # Privacy policy (DPDP)
  qr.js                             # QR encoder in the browser (no link is sent to a QR service)
  refund-policy.html                # Refund, cancellation and shipping policy
  robots.txt                        # Crawler rules (AI crawler groups, sensitive paths blocked)
  security.txt                      # Security contact for researchers
  share-card.js                     # Share card generator
  style.css                         # Main theme (light and dark variables)
  sw.js                             # Service worker: cache, offline fallback, push
  terms.html                        # Terms of use page
  texts.js                          # Shayari section and cards
  tools.html                        # Free tools page
  tools.js                          # Caption/hashtag generator and text-on-photo tool (runs in the browser)
  tracking.js                       # GA4 and Meta Pixel loader (only after cookie consent)
scripts/
  preflight.js                      # Pre-deploy check: required files and core dependencies (npm run preflight)
.gitignore                          # Files excluded from git (secrets, node_modules, backups)
CHANGELOG.md                        # Release history
LICENSE                             # License
README.md                           # Start here: what the project is, how to run, test and deploy it
SECURITY.md                         # Security policy, how to report a bug, what to do if a key leaks
package.json                        # Root scripts (start, postinstall, test, preflight) and version
render.yaml                         # Render deploy blueprint (services and env keys)
```

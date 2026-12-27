require('dotenv').config();

const express = require('express');
const { SITE_FOOTER } = require('./seo/footer');
require('express-async-errors');
const cors = require('cors');
const path = require('path');
const helmet = require('helmet');
const morgan = require('morgan');
const rateLimit = require('./utils/rateLimit');
const cookieParser = require('cookie-parser');
const fs = require('fs');
const crypto = require('crypto');

const authRoutes = require('./routes/auth');
const presetRoutes = require('./routes/presets');
const userRoutes = require('./routes/users');
const reviewRoutes = require('./routes/reviews');
const paymentRoutes = require('./routes/payments');
const adminRoutes = require('./routes/admin');
const shareRoutes = require('./routes/share');
const commentRoutes = require('./routes/comments');
const chatRoutes = require('./routes/chat');
const adsRoutes = require('./routes/ads');
const searchRoutes = require('./routes/search');
const errorHandler = require('./utils/errorHandler');
const { connectDB } = require('./config/db');
const textRoutes = require('./routes/texts');
const featureRoutes = require('./routes/features');
const collectionRoutes = require('./routes/collections');
const creatorRoutes = require('./routes/creator');
const registerShayariRoutes = require('./seo/shayariPages');
const registerListPages = require('./seo/listPages');
const { botGuard } = require('./utils/security');
const { securityGuard, status5xxWatcher, installProcessHandlers, startMonitors, securityAlert } = require('./utils/alerts');
const { GridFSBucket, ObjectId } = require('mongoose').mongo;
const { startBot, stopBot, getBotStatus } = require('./bot');

let SEO_TRACKING_TAG = '';
let httpServer = null;
const app = express();

const ROBOTS_TXT = `# Search engines and all other crawlers
User-agent: *
Allow: /
Allow: /presets/
Allow: /tags/
Allow: /shayari/
Allow: /llms.txt
Allow: /api/presets
Allow: /api/texts
Allow: /api/features/daily
Allow: /api/features/leaderboard
Allow: /api/users/top
Allow: /api/ads/home
Allow: /api/ads/feed
Disallow: /api/presets/*/download
Disallow: /api/presets/*/file
Disallow: /api/
Disallow: /admin
Disallow: /s/

User-agent: OAI-SearchBot
User-agent: ChatGPT-User
User-agent: Claude-SearchBot
User-agent: Claude-User
User-agent: PerplexityBot
User-agent: Perplexity-User
Allow: /
Allow: /presets/
Allow: /tags/
Allow: /shayari/
Allow: /llms.txt
Allow: /api/presets
Allow: /api/texts
Allow: /api/features/daily
Allow: /api/features/leaderboard
Allow: /api/users/top
Allow: /api/ads/home
Allow: /api/ads/feed
Disallow: /api/presets/*/download
Disallow: /api/presets/*/file
Disallow: /api/
Disallow: /admin
Disallow: /s/

User-agent: GPTBot
User-agent: ClaudeBot
User-agent: Google-Extended
Allow: /
Allow: /presets/
Allow: /tags/
Allow: /shayari/
Allow: /llms.txt
Allow: /api/presets
Allow: /api/texts
Allow: /api/features/daily
Allow: /api/features/leaderboard
Allow: /api/users/top
Allow: /api/ads/home
Allow: /api/ads/feed
Disallow: /api/presets/*/download
Disallow: /api/presets/*/file
Disallow: /api/
Disallow: /admin
Disallow: /s/

Sitemap: https://presethub.site/sitemap.xml
`;
const PORT = Number(process.env.PORT || 4000);

let projectRoot = path.join(__dirname, '..');
let frontendRoot = path.join(projectRoot, 'frontend');
if (!fs.existsSync(frontendRoot)) {
  projectRoot = __dirname;
  frontendRoot = path.join(projectRoot, 'frontend');
}

const SITE_URL = (process.env.CLIENT_URL || 'https://presethub.site').replace(/\/+$/, '');
const SITE_CREATOR = 'Omprakash (HeyOmii)';
const SITE_SOCIAL = 'https://www.instagram.com/heyomii_____08?stkn=cHQ5M3B4NzY0aGZn';
const ICONS_CSS = '/icons.css?v=3.26.2';

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  if (process.env.NODE_ENV === 'production') {
    console.error('❌ JWT_SECRET required (32+ chars)');
    process.exit(1);
  }
  console.warn('⚠️  JWT_SECRET short — dev only');
}

async function ensureAdminUser() {
  const email = String(process.env.ADMIN_EMAIL || '').toLowerCase().trim();
  const { User } = require('./models');
  try {
    const fake = await User.find({ role: 'admin', email: /@(example\.(com|org|net)|test\.com|domain\.com)$|^your-admin-email@/i }).select('email').lean();
    if (fake.length) require('./utils/alerts').adminAlert({ type: 'security', severity: 'critical', title: 'Placeholder ADMIN account exists - delete it now', fingerprint: 'fake-admin', throttleMs: 12 * 60 * 60 * 1000, details: { accounts: fake.map(f => f.email).join(', '), fix: 'Run npm run delete-placeholder-admins, or remove the account deliberately in the admin panel.' } });
  } catch (_) {}
  if (email && /@(example\.(com|org|net)|test\.com|domain\.com)$|^your-admin-email@/i.test(email)) {
    console.warn('⚠️ ADMIN_EMAIL is a placeholder address; no admin privileges or accounts are created from this value.');
  }
}

async function autoPublishPendingPresets() {
  try {
    const { Preset, User } = require('./models');
    await User.collection.updateMany({ token: { $exists: true } }, { $unset: { token: '' } }).catch(() => {});
    if (String(process.env.AUTO_PUBLISH_LEGACY_PENDING || '').toLowerCase() !== 'on') return;
    const result = await Preset.updateMany({ status: 'pending' }, { $set: { status: 'approved' } });
    if (result.modifiedCount) console.log(`✅ Auto-published ${result.modifiedCount} legacy preset(s).`);
  } catch (err) {
    console.warn('⚠️ Legacy preset auto-publish skipped:', err.message);
  }
}

function ensureStructure() {
  const dirs = [path.join(projectRoot, 'backups')];
  for (const dir of dirs) {
    try {
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    } catch (err) {
      console.warn(`⚠️  Cannot create ${dir}:`, err.message);
    }
  }

  const required = {
    'robots.txt': ROBOTS_TXT,
    'ads.txt': `google.com, ${(process.env.ADSENSE_CLIENT || 'ca-pub-3554311294133493').replace(/^ca-/, '')}, DIRECT, f08c47fec0942fa0\n`,
    'manifest.json': JSON.stringify({
      name:'PresetHub – Free & Premium Lightroom Presets Marketplace',
      short_name:'PresetHub',
      description:'Discover, preview, download and sell free and premium Lightroom presets by creators on PresetHub.',
      id:'/', start_url:'/', scope:'/', display:'standalone',
      orientation:'portrait-primary', theme_color:'#d4a373', background_color:'#f8f6f2',
      lang:'en-IN', dir:'ltr',
      icons:[
        {src:'/assets/icons/icon-192.png',sizes:'192x192',type:'image/png',purpose:'any maskable'},
        {src:'/assets/icons/icon-512.png',sizes:'512x512',type:'image/png',purpose:'any maskable'}
      ],
      shortcuts:[
        {name:'Upload Preset',short_name:'Upload',description:'Upload a new Lightroom preset',url:'/?action=upload',icons:[{src:'/assets/icons/icon-192.png',sizes:'192x192',type:'image/png'}]},
        {name:'Profile',short_name:'Profile',description:'Open your PresetHub profile',url:'/?action=profile',icons:[{src:'/assets/icons/icon-192.png',sizes:'192x192',type:'image/png'}]},
        {name:'Notifications',short_name:'Notifications',description:'View your notifications',url:'/?action=notifications',icons:[{src:'/assets/icons/icon-192.png',sizes:'192x192',type:'image/png'}]},
        {name:'Logout',short_name:'Logout',description:'Log out of PresetHub',url:'/?action=logout',icons:[{src:'/assets/icons/icon-192.png',sizes:'192x192',type:'image/png'}]}
      ]
    }, null, 2)
  };
  for (const [name, content] of Object.entries(required)) {
    const file = path.join(frontendRoot, name);
    try {
      if (name === 'manifest.json' || !fs.existsSync(file)) fs.writeFileSync(file, content);
    } catch (err) {
      console.warn(`⚠️  Cannot write ${file}:`, err.message);
    }
  }

  const essentialPages = ['privacy.html','terms.html','about.html','faq.html','contact.html','blog.html','creator-program.html','download-guide.html','lightroom-guide.html','download-app.html'];
  for (const name of essentialPages) {
    const file = path.join(frontendRoot, name);
    try {
      if (!fs.existsSync(file)) {
        const title = name.replace('.html','').replace(/-/g, ' ');
        fs.writeFileSync(file, `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} | PresetHub</title><meta name="robots" content="index,follow"><link rel="stylesheet" href="/style.css"></head><body><main class="container" style="padding:40px 0"><a class="logo" href="/"><img class="brand-logo" src="/assets/images/presethub-p-logo.jpg" alt="PresetHub logo">Preset<span>Hub</span></a><h1>${title}</h1><p>PresetHub information page.</p></main></body></html>`);
      }
    } catch (err) { console.warn(`⚠️ Cannot create ${file}:`, err.message); }
  }
}
try { ensureStructure(); } catch (err) { console.error('ensureStructure error:', err); }

app.disable('x-powered-by');
const SITE_HOST = (() => { try { return new URL(SITE_URL).host.toLowerCase(); } catch (_) { return 'presethub.site'; } })();
app.set('trust proxy', Number.isInteger(Number(process.env.TRUST_PROXY_HOPS)) && process.env.TRUST_PROXY_HOPS !== '' ? Number(process.env.TRUST_PROXY_HOPS) : 1);

app.use((req, res, next) => {
  if (process.env.NODE_ENV === 'production' && req.headers['x-forwarded-proto'] === 'http') {
    const reqHost = String(req.headers.host || '').toLowerCase();
    const okHosts = new Set([SITE_HOST, `www.${SITE_HOST}`, String(process.env.RENDER_EXTERNAL_HOSTNAME || '').toLowerCase()].filter(Boolean));
    return res.redirect(301, `https://${okHosts.has(reqHost) ? reqHost : SITE_HOST}${req.originalUrl}`);
  }
  next();
});
app.use((req, res, next) => {
  const host = String(req.headers.host || '').toLowerCase();
  if (host === 'www.presethub.site' && (req.method === 'GET' || req.method === 'HEAD')) {
    return res.redirect(301, `https://presethub.site${req.originalUrl}`);
  }
  next();
});

app.get('/robots.txt', (req, res) => {
  res.type('text/plain; charset=utf-8').set('Cache-Control', 'public, max-age=3600').send(ROBOTS_TXT);
});

const allowedOrigins = new Set(
  [process.env.CLIENT_URL, SITE_URL, 'https://www.presethub.site'].filter(Boolean).map(x => x.replace(/\/+$/, ''))
);

const TURNSTILE_HOSTS = require('./utils/captcha').enabled() ? ['https://challenges.cloudflare.com'] : [];

app.use(require('./utils/siteControls').blockedIpGuard);

// ============ SECURITY (Helmet) — updated CSP ============
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: [
        "https://www.googletagmanager.com",
        "https://connect.facebook.net",
        "'self'",
        "https://pagead2.googlesyndication.com",
        "https://googleads.g.doubleclick.net",
        "https://checkout.razorpay.com", "https://api.razorpay.com",
        "https://cdn.ampproject.org",
        // Monetag Vignette Banner SW + Telegram Mini App SDK
        "https://5gvci.com",
        "https://3nbf4.com",
        "https://libtl.com",
        "https://*.libtl.com",
        ...TURNSTILE_HOSTS
      ],
      scriptSrcElem: [
        "'self'",
        "https://www.googletagmanager.com",
        "https://connect.facebook.net",
        "https://pagead2.googlesyndication.com",
        "https://googleads.g.doubleclick.net",
        "https://checkout.razorpay.com", "https://api.razorpay.com",
        "https://cdn.ampproject.org",
        "https://5gvci.com",
        "https://3nbf4.com",
        "https://libtl.com",
        "https://*.libtl.com",
        ...TURNSTILE_HOSTS
      ],
      styleSrc: ["'self'", "'unsafe-inline'"],
      fontSrc: ["'self'", "data:"],
      imgSrc: ["'self'", "data:", "blob:", "https:"],
      connectSrc: [
        "https://www.google-analytics.com",
        "https://*.google-analytics.com",
        "https://analytics.google.com",
        "https://*.analytics.google.com",
        "https://www.googletagmanager.com",
        "https://www.facebook.com",
        "https://connect.facebook.net",
        "'self'",
        "https://pagead2.googlesyndication.com",
        "https://*.google.com",
        "https://*.googlesyndication.com",
        "https://*.doubleclick.net",
        "https://5gvci.com",
        "https://*.5gvci.com",
        "https://3nbf4.com",
        "https://*.3nbf4.com",
        "https://libtl.com",
        "https://*.libtl.com",
      ].filter(Boolean),
      frameSrc: [
        "'self'",
        "https://googleads.g.doubleclick.net",
        "https://*.google.com",
        "https://5gvci.com",
        "https://*.5gvci.com",
        "https://3nbf4.com",
        "https://*.3nbf4.com",
        "https://libtl.com",
        "https://*.libtl.com",
        ...TURNSTILE_HOSTS
      ],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'self'"],
      workerSrc: ["'self'", 'blob:'],
      reportUri: ['/api/csp-report'],
      upgradeInsecureRequests: process.env.NODE_ENV === 'production' ? [] : null
    }
  },
  crossOriginEmbedderPolicy: false,
  strictTransportSecurity: process.env.NODE_ENV === 'production'
    ? { maxAge: 31536000, includeSubDomains: process.env.HSTS_INCLUDE_SUBDOMAINS !== 'off', preload: process.env.HSTS_PRELOAD !== 'off' }
    : false,
  crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
  crossOriginResourcePolicy: { policy: 'cross-origin' }
}));

app.use(cors({
  origin(origin, cb) {
    if (!origin) return cb(null, true);
    if (process.env.NODE_ENV !== 'production' && process.env.ALLOW_DEV_CORS === 'true') return cb(null, true);
    cb(null, allowedOrigins.has(origin.replace(/\/+$/, '')));
  },
  credentials: false,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));

app.use((req, res, next) => {
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self), usb=(), serial=(), accelerometer=(), gyroscope=(), magnetometer=()');
  next();
});

app.use(cookieParser());
app.use(botGuard);
app.use(status5xxWatcher);
app.use(['/api/auth', '/api/payments', '/api/admin', '/api/users/me', '/api/creator'], (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  next();
});

function ensureCsrfCookie(req, res, next) {
  if (!req.path.startsWith('/api/')) return next();
  if (!req.cookies?.ph_csrf) {
    res.cookie('ph_csrf', crypto.randomBytes(24).toString('hex'), {
      httpOnly: false,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 30 * 24 * 60 * 60 * 1000,
      path: '/'
    });
  }
  if (req.path.startsWith('/api/') && req.path !== '/api/csp-report' && !['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.cookies?.ph_auth) {
    const supplied = String(req.get('X-CSRF-Token') || '');
    const expected = String(req.cookies.ph_csrf || '');
    if (!supplied || !expected || supplied !== expected) {
      securityAlert(req, 'CSRF validation failed on an authenticated request', { reason: supplied ? 'token mismatch' : 'token missing' }, 'warning', 15 * 60 * 1000);
      return res.status(403).json({ error: 'CSRF validation failed. Refresh the page and try again.', code: 'CSRF_FAILED' });
    }
  }
  next();
}
app.use(ensureCsrfCookie);

morgan.token('path', req => String(req.originalUrl || '').split('?')[0]);
app.use(morgan(process.env.NODE_ENV === 'production' ? ':remote-addr :method :path :status :res[content-length] - :response-time ms' : 'dev'));

const READ_METHODS = ['GET', 'HEAD', 'OPTIONS'];
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.API_LIMIT_PER_15MIN || 1200),
  standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many requests. Please try again later.' },
  handler: (req, res, next, options) => { securityAlert(req, 'API rate limit exceeded (possible scraping / DoS)', { limit: options.max, window: '15 min' }, 'warning', 20 * 60 * 1000); res.status(429).json(options.message); }
});
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 30,
  skip: (req) => READ_METHODS.includes(req.method),
  standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Please try again later.' },
  handler: (req, res, next, options) => { securityAlert(req, 'Too many login/signup attempts blocked (possible brute force)', { limit: 30, window: '15 min', path: req.originalUrl.split('?')[0] }, 'critical', 20 * 60 * 1000); res.status(429).json(options.message); }
});
app.use('/api/', apiLimiter);
app.use('/api/auth', authLimiter);

const writeLimiter = rateLimit({
  windowMs: 60 * 1000, max: 60,
  skip: (req) => READ_METHODS.includes(req.method),
  standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many write requests. Please slow down.' }
});
app.use('/api/presets', writeLimiter);
app.use('/api/texts', writeLimiter);
app.use('/api/comments', writeLimiter);
app.use('/api/reviews', writeLimiter);
app.use('/api/chat', writeLimiter);

app.post('/api/csp-report', express.json({ type: ['application/csp-report', 'application/reports+json', 'application/json'], limit: '10kb' }), (req, res) => {
  try {
    const r = (req.body && (req.body['csp-report'] || (Array.isArray(req.body) ? req.body[0]?.body : req.body))) || {};
    const blocked = String(r['blocked-uri'] || r.blockedURL || r.blockedUri || '').slice(0, 200);
    const directive = String(r['violated-directive'] || r.effectiveDirective || '').slice(0, 80);
    if (!/^(chrome|moz|safari|edge)-extension|^(about|data|blob|inline|eval)$/i.test(blocked)) {
      securityAlert(req, 'CSP violation reported by a browser', { directive, blocked, page: String(r['document-uri'] || r.documentURL || '').slice(0, 200) }, 'info', 60 * 60 * 1000);
    }
  } catch (_) {}
  res.status(204).end();
});
app.use(express.json({ limit: '200kb', verify: (req, res, buf) => { if (['/api/payments/razorpay/webhook'].includes(String(req.originalUrl || '').split('?')[0])) req.rawBody = Buffer.from(buf); } }));
app.use(express.urlencoded({ extended: true, limit: '2mb', parameterLimit: 1000 }));
app.use(securityGuard);
app.use('/api', require('./utils/siteControls').maintenanceGuard);

const denyHits = new Map();
app.use('/api', (req, res, next) => {
  res.on('finish', () => {
    if (![401, 403].includes(res.statusCode)) return;
    if (/^\/api\/auth\/(me|refresh-token)/.test(req.path)) return;
    const now = Date.now(), ip = req.ip || 'unknown';
    const h = (denyHits.get(ip) || []).filter(t => now - t < 5 * 60 * 1000); h.push(now); denyHits.set(ip, h);
    if (denyHits.size > 5000) denyHits.clear();
    if (h.length === 25) securityAlert(req, 'Many access-denied answers from one visitor (probing for other users\' data or admin URLs?)', { denied5min: h.length, path: String(req.originalUrl || '').slice(0, 120) }, 'warning', 30 * 60 * 1000);
  });
  next();
});

// ============ GRIDFS /media route (unchanged — see original) ============
app.get('/media/:id', require('./middleware/auth').optionalAuth, async (req, res, next) => {
  try {
    const mongoose = require('mongoose');
    const { Preset, Order } = require('./models');
    const { canDownloadPreset } = require('./utils/presetAccess');
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).end();
    const db = mongoose.connection.db;
    if (!db) return res.status(503).json({ error: 'Database unavailable' });
    const id = new mongoose.Types.ObjectId(req.params.id);
    const bucket = new mongoose.mongo.GridFSBucket(db, { bucketName: 'presethub_media' });
    const meta = await db.collection('presethub_media.files').findOne({ _id: id });
    if (!meta) {
      const telegramStorage = require('./config/telegramStorage');
      const telegramFile = await telegramStorage.openTelegramMedia(id.toString());
      if (!telegramFile) return res.status(404).end();
      const tm = telegramFile.mech (err) { console.warn(`⚠️ Cannot create ${file}:`, err.message); }
  }
}

try { ensureStructure(); } catch (err) { console.error('ensureStructure error:', err); }

// ============ APP CONFIG ============
app.disable('x-powered-by');
const SITE_HOST = (() => { try { return new URL(SITE_URL).host.toLowerCase(); } catch (_) { return 'presethub.site'; } })();
// Number of reverse proxies in front of the app (Render = 1; Cloudflare in front of Render = 2). Wrong value = wrong client IP for rate limits.
app.set('trust proxy', Number.isInteger(Number(process.env.TRUST_PROXY_HOPS)) && process.env.TRUST_PROXY_HOPS !== '' ? Number(process.env.TRUST_PROXY_HOPS) : 1);
// Force HTTPS in production (Render terminates TLS and sets x-forwarded-proto).
app.use((req, res, next) => {
  if (process.env.NODE_ENV === 'production' && req.headers['x-forwarded-proto'] === 'http') {
    // Only redirect to hosts we own: a forged Host header must never decide where the visitor lands.
    const reqHost = String(req.headers.host || '').toLowerCase();
    const okHosts = new Set([SITE_HOST, `www.${SITE_HOST}`, String(process.env.RENDER_EXTERNAL_HOSTNAME || '').toLowerCase()].filter(Boolean));
    return res.redirect(301, `https://${okHosts.has(reqHost) ? reqHost : SITE_HOST}${req.originalUrl}`);
  }
  next();
});
// One canonical host: www.presethub.site -> presethub.site (301). Only GET/HEAD are redirected, so webhooks and API writes are never affected.
app.use((req, res, next) => {
  const host = String(req.headers.host || '').toLowerCase();
  if (host === 'www.presethub.site' && (req.method === 'GET' || req.method === 'HEAD')) {
    return res.redirect(301, `https://presethub.site${req.originalUrl}`);
  }
  next();
});
app.get('/robots.txt', (req, res) => {
  res.type('text/plain; charset=utf-8')
    .set('Cache-Control', 'public, max-age=3600')
    .send(ROBOTS_TXT);
});

const allowedOrigins = new Set(
  [process.env.CLIENT_URL, SITE_URL, 'https://www.presethub.site']
    .filter(Boolean)
    .map(x => x.replace(/\/+$/, ''))
);

// Cloudflare Turnstile (CAPTCHA) hosts are allowed in the CSP only when the feature is configured.
const TURNSTILE_HOSTS = require('./utils/captcha').enabled() ? ['https://challenges.cloudflare.com'] : [];

// Blocked IPs (managed by the Super Admin) are refused before anything else runs.
app.use(require('./utils/siteControls').blockedIpGuard);

// ============ SECURITY (Helmet) ============
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: [
        "https://www.googletagmanager.com",
        "https://connect.facebook.net",
        "'self'",
        "https://pagead2.googlesyndication.com",
        "https://googleads.g.doubleclick.net",
        "https://checkout.razorpay.com", "https://api.razorpay.com",
        "https://cdn.ampproject.org",
        ...TURNSTILE_HOSTS
      ],
      // Explicit script-src-elem avoids browsers falling back ambiguously to script-src
      // for AdSense AMP runtime scripts. Keep the allowlist host-specific.
      scriptSrcElem: [
        "'self'",
        "https://www.googletagmanager.com",
        "https://connect.facebook.net",
        "https://pagead2.googlesyndication.com",
        "https://googleads.g.doubleclick.net",
        "https://checkout.razorpay.com", "https://api.razorpay.com",
        "https://cdn.ampproject.org",
        ...TURNSTILE_HOSTS
      ],
      styleSrc: [
        "'self'",
        "'unsafe-inline'"
      ],
      fontSrc: ["'self'", "data:"],
      imgSrc: ["'self'", "data:", "blob:", "https:"],
      connectSrc: [
        "https://www.google-analytics.com",
        "https://*.google-analytics.com",
        "https://analytics.google.com",
        "https://*.analytics.google.com",
        "https://www.googletagmanager.com",
        "https://www.facebook.com",
        "https://connect.facebook.net",
        "'self'",
        "https://pagead2.googlesyndication.com",
        "https://*.google.com",
        "https://*.googlesyndication.com",
        "https://*.doubleclick.net",
      ].filter(Boolean),
      frameSrc: [
        "'self'",
        "https://googleads.g.doubleclick.net",
        "https://*.google.com",
        ...TURNSTILE_HOSTS
      ],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'self'"],
      workerSrc: ["'self'", 'blob:'],
      reportUri: ['/api/csp-report'],
      upgradeInsecureRequests: process.env.NODE_ENV === 'production' ? [] : null
    }
  },
  crossOriginEmbedderPolicy: false,
  // HSTS is enabled only on the HTTPS production origin; preload is declared
  // after confirming the site and its subdomains are HTTPS-only.
  strictTransportSecurity: process.env.NODE_ENV === 'production'
    ? { maxAge: 31536000, includeSubDomains: process.env.HSTS_INCLUDE_SUBDOMAINS !== 'off', preload: process.env.HSTS_PRELOAD !== 'off' }
    : false,
  crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
  crossOriginResourcePolicy: { policy: 'cross-origin' }
}));

// ============ CORS ============
app.use(cors({
  origin(origin, cb) {
    if (!origin) return cb(null, true);
    if (process.env.NODE_ENV !== 'production' && process.env.ALLOW_DEV_CORS === 'true') return cb(null, true);
    cb(null, allowedOrigins.has(origin.replace(/\/+$/, '')));
  },
  credentials: false,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));

// ============ MIDDLEWARE ============
app.use((req, res, next) => {
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self), usb=(), serial=(), accelerometer=(), gyroscope=(), magnetometer=()');
  next();
});

app.use(cookieParser());
app.use(botGuard); // blocks scanners / exploit probes before any route or static file
app.use(status5xxWatcher);
// Sensitive responses must never be cached by browsers or proxies.
app.use(['/api/auth', '/api/payments', '/api/admin', '/api/users/me', '/api/creator'], (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  next();
});

// Double-submit CSRF protection for cookie-authenticated state changes.
// Bearer-token API clients remain supported for backwards compatibility.
function ensureCsrfCookie(req, res, next) {
  if (!req.path.startsWith('/api/')) return next();
  if (!req.cookies?.ph_csrf) {
    res.cookie('ph_csrf', crypto.randomBytes(24).toString('hex'), {
      httpOnly: false,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 30 * 24 * 60 * 60 * 1000,
      path: '/'
    });
  }
  if (req.path.startsWith('/api/') && req.path !== '/api/csp-report' && !['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.cookies?.ph_auth) {
    const supplied = String(req.get('X-CSRF-Token') || '');
    const expected = String(req.cookies.ph_csrf || '');
    if (!supplied || !expected || supplied !== expected) {
      securityAlert(req, 'CSRF validation failed on an authenticated request', { reason: supplied ? 'token mismatch' : 'token missing' }, 'warning', 15 * 60 * 1000);
      return res.status(403).json({ error: 'CSRF validation failed. Refresh the page and try again.', code: 'CSRF_FAILED' });
    }
  }
  next();
}
app.use(ensureCsrfCookie);
// Access log without query strings (tickets, tokens or emails in URLs are never written to logs).
morgan.token('path', req => String(req.originalUrl || '').split('?')[0]);
app.use(morgan(process.env.NODE_ENV === 'production' ? ':remote-addr :method :path :status :res[content-length] - :response-time ms' : 'dev'));

// ============ RATE LIMITING ============
const READ_METHODS = ['GET', 'HEAD', 'OPTIONS'];
// Shared and mobile IPs make many users look like one: keep the general limit generous (reads are cheap).
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.API_LIMIT_PER_15MIN || 1200),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please try again later.' },
  handler: (req, res, next, options) => { securityAlert(req, 'API rate limit exceeded (possible scraping / DoS)', { limit: options.max, window: '15 min' }, 'warning', 20 * 60 * 1000); res.status(429).json(options.message); }
});
// Login and signup attempts are limited on /api/auth writes (GET requests such as /me are not counted).
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  skip: (req) => READ_METHODS.includes(req.method),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Please try again later.' },
  handler: (req, res, next, options) => { securityAlert(req, 'Too many login/signup attempts blocked (possible brute force)', { limit: 30, window: '15 min', path: req.originalUrl.split('?')[0] }, 'critical', 20 * 60 * 1000); res.status(429).json(options.message); }
});
app.use('/api/', apiLimiter);
app.use('/api/auth', authLimiter);

// Only writes are limited; browsing (GET) must never be blocked.
const writeLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  skip: (req) => READ_METHODS.includes(req.method),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many write requests. Please slow down.' }
});
app.use('/api/presets', writeLimiter);
app.use('/api/texts', writeLimiter);
app.use('/api/comments', writeLimiter);
app.use('/api/reviews', writeLimiter);
app.use('/api/chat', writeLimiter);

// ============ BODY PARSERS ============
// Browsers POST Content-Security-Policy violations here (see the `reportUri` directive). Logged, throttled, never trusted.
app.post('/api/csp-report', express.json({ type: ['application/csp-report', 'application/reports+json', 'application/json'], limit: '10kb' }), (req, res) => {
  try {
    const r = (req.body && (req.body['csp-report'] || (Array.isArray(req.body) ? req.body[0]?.body : req.body))) || {};
    const blocked = String(r['blocked-uri'] || r.blockedURL || r.blockedUri || '').slice(0, 200);
    const directive = String(r['violated-directive'] || r.effectiveDirective || '').slice(0, 80);
    // Browser extensions and inline noise are not the site's problem.
    if (!/^(chrome|moz|safari|edge)-extension|^(about|data|blob|inline|eval)$/i.test(blocked)) {
      securityAlert(req, 'CSP violation reported by a browser', { directive, blocked, page: String(r['document-uri'] || r.documentURL || '').slice(0, 200) }, 'info', 60 * 60 * 1000);
    }
  } catch (_) {}
  res.status(204).end();
});
app.use(express.json({ limit: '200kb', verify: (req, res, buf) => { if (['/api/payments/razorpay/webhook'].includes(String(req.originalUrl || '').split('?')[0])) req.rawBody = Buffer.from(buf); } }));
app.use(express.urlencoded({ extended: true, limit: '2mb', parameterLimit: 1000 }));
app.use(securityGuard); // blocks NoSQL/prototype injection + probes and alerts the admin
app.use('/api', require('./utils/siteControls').maintenanceGuard);
// Access-denied bursts: many 401/403/404 answers to one IP in 5 minutes usually mean someone is probing IDs, tokens or admin URLs.
const denyHits = new Map();
app.use('/api', (req, res, next) => {
  res.on('finish', () => {
    if (![401, 403].includes(res.statusCode)) return;
    if (/^\/api\/auth\/(me|refresh-token)/.test(req.path)) return; // normal logged-out pings
    const now = Date.now(), ip = req.ip || 'unknown';
    const h = (denyHits.get(ip) || []).filter(t => now - t < 5 * 60 * 1000); h.push(now); denyHits.set(ip, h);
    if (denyHits.size > 5000) denyHits.clear();
    if (h.length === 25) securityAlert(req, 'Many access-denied answers from one visitor (probing for other users\' data or admin URLs?)', { denied5min: h.length, path: String(req.originalUrl || '').slice(0, 120) }, 'warning', 30 * 60 * 1000);
  });
  next();
});

// ============ MONGODB GRIDFS MEDIA ============
// ALL user-uploaded binary data is stored in MongoDB GridFS. There is no
// public filesystem upload directory.
app.get('/media/:id', require('./middleware/auth').optionalAuth, async (req, res, next) => {
  try {
    const mongoose = require('mongoose');
    const { Preset, Order } = require('./models');
    const { canDownloadPreset } = require('./utils/presetAccess');
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).end();
    const db = mongoose.connection.db;
    if (!db) return res.status(503).json({ error: 'Database unavailable' });
    const id = new mongoose.Types.ObjectId(req.params.id);
    const bucket = new mongoose.mongo.GridFSBucket(db, { bucketName: 'presethub_media' });
    const meta = await db.collection('presethub_media.files').findOne({ _id: id });
    if (!meta) {
      // Telegram-backed media: file bytes live in the private channel; MongoDB
      // keeps the mapping and authorization metadata. Legacy GridFS remains readable.
      const telegramStorage = require('./config/telegramStorage');
      const telegramFile = await telegramStorage.openTelegramMedia(id.toString());
      if (!telegramFile) return res.status(404).end();
      const tm = telegramFile.meta;
      const kind = String(tm.metadata?.kind || 'legacy');
      const contentType = String(tm.contentType || 'application/octet-stream').toLowerCase();
      if (kind === 'legacy' && !contentType.startsWith('image/')) return res.status(404).end();
      if (kind === 'preset') {
        const mediaUrl = `${SITE_URL}/media/${id.toString()}`;
        const preset = await Preset.findOne({ $or: [{ fileUrl: mediaUrl }, { fileUrl: { $regex: `${id.toString()}$` } }] })
          .select('_id authorId price status fileUrl originalName').lean();
        if (!preset || preset.status !== 'approved') return res.status(404).end();
        let hasPaidOrder = false;
        if (req.user && Number(preset.price || 0) > 0 &&
            String(preset.authorId) !== String(req.user.id) && req.user.role !== 'admin') {
          hasPaidOrder = Boolean(await Order.exists({ presetId: preset._id, userId: req.user.id, status: 'paid' }));
        }
        if (!canDownloadPreset({ preset, userId: req.user?.id, userRole: req.user?.role, hasPaidOrder })) {
          return req.user ? res.status(403).json({ error: 'Purchase required' }) : res.status(401).json({ error: 'Authentication required' });
        }
      }
      res.setHeader('Content-Type', kind === 'preset' ? 'application/octet-stream' : (contentType.startsWith('image/') ? contentType : 'application/octet-stream'));
      res.setHeader('Cache-Control', kind === 'preset' ? 'private, no-store' : 'public, max-age=31536000, immutable');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      if (kind !== 'preset') res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      if (tm.length) res.setHeader('Content-Length', String(tm.length));
      if (req.query.download === '1') {
        const filename = String(tm.fileName || 'download').replace(/[\\r\\n"\\\\]/g, '_');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      }
      telegramFile.stream.on('error', () => { if (!res.headersSent) res.status(404).end(); else res.destroy(); });
      res.on('close', () => { if (!res.writableEnded) telegramFile.stream.destroy(); });
      return telegramFile.stream.pipe(res);
    }

    const kind = String(meta.metadata?.kind || 'legacy');
    const contentType = String(meta.contentType || 'application/octet-stream').toLowerCase();
    if (kind === 'legacy' && !contentType.startsWith('image/')) return res.status(404).end();
    if (kind === 'preset') {
      // Preset binaries are never public. Access is checked against MongoDB.
      const mediaUrl = `${SITE_URL}/media/${id.toString()}`;
      const preset = await Preset.findOne({
        $or: [{ fileUrl: mediaUrl }, { fileUrl: { $regex: `${id.toString()}$` } }]
      }).select('_id authorId price status fileUrl originalName').lean();
      if (!preset || preset.status !== 'approved') return res.status(404).end();
      let hasPaidOrder = false;
      if (req.user && Number(preset.price || 0) > 0 &&
          String(preset.authorId) !== String(req.user.id) && req.user.role !== 'admin') {
        hasPaidOrder = Boolean(await Order.exists({ presetId: preset._id, userId: req.user.id, status: 'paid' }));
      }
      if (!canDownloadPreset({ preset, userId: req.user?.id, userRole: req.user?.role, hasPaidOrder })) {
        return req.user ? res.status(403).json({ error: 'Purchase required' }) : res.status(401).json({ error: 'Authentication required' });
      }
    }

    // Optional thumbnail (?w=320|480|640|800|1200) for public preview images; falls back to the original on any problem.
    const reqWidth = Number(req.query.w);
    if (kind !== 'preset' && reqWidth) {
      const { canResize, resizedWebp } = require('./utils/imageResize');
      if (canResize(reqWidth, contentType, meta.length)) {
        const etagW = `"${id.toString()}-w${reqWidth}-${Number(meta.length)}"`;
        if (req.headers['if-none-match'] === etagW) { res.setHeader('ETag', etagW); return res.status(304).end(); }
        try {
          const out = await resizedWebp(`${id}:${reqWidth}`, reqWidth, () => bucket.openDownloadStream(id));
          res.setHeader('Content-Type', 'image/webp');
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          res.setHeader('X-Content-Type-Options', 'nosniff');
          res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
          res.setHeader('ETag', etagW);
          res.setHeader('Content-Length', String(out.length));
          return res.end(out);
        } catch (e) { /* fall through to the original image */ }
      }
    }

    res.setHeader('Content-Type', kind === 'preset' ? 'application/octet-stream' : (contentType.startsWith('image/') ? contentType : 'application/octet-stream'));
    res.setHeader('Cache-Control', kind === 'preset' ? 'private, no-store' : 'public, max-age=31536000, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // Public previews never change for a given id: allow 304 revalidation and tell the browser the exact size,
    // so a dropped connection is detected as an incomplete download instead of a silent truncated image.
    if (kind !== 'preset') {
      const etag = `"${id.toString()}-${Number(meta.length || 0)}"`;
      res.setHeader('ETag', etag);
      if (req.headers['if-none-match'] === etag) return res.status(304).end();
    }
    if (Number.isFinite(Number(meta.length)) && Number(meta.length) > 0) res.setHeader('Content-Length', String(meta.length));
    // Preview images are public and embedded by search engines and other sites; binaries of presets stay same-origin.
    if (kind !== 'preset') res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    if (req.query.download === '1') {
      const filename = String(meta.filename || 'download').replace(/[\r\n"\\]/g, '_');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    }
    const stream = bucket.openDownloadStream(id);
    stream.on('error', () => {
      if (!res.headersSent) return res.status(404).end();
      res.destroy();
    });
    // Stop reading from MongoDB as soon as the visitor leaves/cancels (lazy images, fast scrolling, bots):
    // otherwise every aborted request keeps a GridFS cursor and a pool connection busy -> 503 / ERR_FAILED under load.
    res.on('close', () => { if (!res.writableEnded) { try { stream.destroy(); } catch (_) {} } });
    stream.pipe(res);
  } catch (err) { next(err); }
});

// Legacy filesystem uploads are intentionally not served. Existing old URLs
// must be migrated to GridFS instead of becoming an accidental public folder.
app.use('/uploads', (req, res) => res.status(404).end());

// Homepage: injects the Google Search Console verification meta tag from GSC_VERIFICATION_TOKEN (if set).
// Served before express.static so the placeholder is always replaced.
const GSC_TOKEN = String(process.env.GSC_VERIFICATION_TOKEN || '').trim().replace(/[^A-Za-z0-9_\-]/g, '');
// HTML pages: fills the Google Search Console tag (homepage) and the analytics loader (public pages).
// Analytics only loads after cookie consent (see frontend/tracking.js). IDs are validated before use.
const GA_ID = /^G-[A-Z0-9]{6,12}$/.test(String(process.env.GA_MEASUREMENT_ID || '').trim()) ? String(process.env.GA_MEASUREMENT_ID).trim() : '';
const PIXEL_ID = /^\d{8,20}$/.test(String(process.env.META_PIXEL_ID || '').trim()) ? String(process.env.META_PIXEL_ID).trim() : '';
const TRACKING_TAG = (GA_ID || PIXEL_ID) ? `<script src="/tracking.js" data-ga="${GA_ID}" data-pixel="${PIXEL_ID}" defer></script>` : '';
const ADSENSE_CONFIG = {
  client: /^ca-pub-\d{16}$/.test(String(process.env.ADSENSE_CLIENT || '').trim()) ? String(process.env.ADSENSE_CLIENT).trim() : '',
  homeSlot: /^\d{6,12}$/.test(String(process.env.ADSENSE_HOME_SLOT || '').trim()) ? String(process.env.ADSENSE_HOME_SLOT).trim() : '',
  presetDetailSlot: /^\d{6,12}$/.test(String(process.env.ADSENSE_PRESET_DETAIL_SLOT || '').trim()) ? String(process.env.ADSENSE_PRESET_DETAIL_SLOT).trim() : '',
};
SEO_TRACKING_TAG = TRACKING_TAG; // reused by commonSeoHead() for server-rendered pages (consent still decides what loads)
const PRIVATE_PAGES = new Set(['admin.html', 'creator.html']);
// Admin HTML is private too (not merely its API). A valid admin session cookie and
// an explicitly configured secret path are both required before the HTML is served.
const ADMIN_PATH = String(process.env.ADMIN_PATH || '').trim().replace(/[^A-Za-z0-9_-]/g, '').slice(0, 48);
async function requireAdminPage(req, res, next) {
  try {
    const token = String(req.cookies?.ph_auth || '');
    if (!token || !process.env.JWT_SECRET) return res.status(404).type('text/plain').send('Not found');
    const jwt = require('jsonwebtoken');
    const mongoose = require('mongoose');
    const decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    if (!mongoose.Types.ObjectId.isValid(decoded.id)) return res.status(404).type('text/plain').send('Not found');
    const { User } = require('./models');
    const user = await User.findById(decoded.id).select('role adminRole status sessionVersion mfaEnabled').lean();
    const { adminRoleFor } = require('./utils/permissions');
    if (!user || user.role !== 'admin' || user.status === 'blocked' || user.status === 'deactivated' ||
        Number(decoded.ver || 0) !== Number(user.sessionVersion || 0) || !adminRoleFor(user) ||
        (String(process.env.ADMIN_REQUIRE_2FA || '').toLowerCase() === 'on' && !user.mfaEnabled)) {
      return res.status(404).type('text/plain').send('Not found');
    }
    res.set({ 'Cache-Control': 'no-store, private', 'Pragma': 'no-cache', 'X-Robots-Tag': 'noindex, nofollow, noarchive' });
    next();
  } catch (_) { return res.status(404).type('text/plain').send('Not found'); }
}
// Never expose the admin HTML at predictable paths, even when ADMIN_PATH is missing.
app.use((req, res, next) => {
  if (['/admin', '/admin/', '/admin.html'].includes(String(req.path).toLowerCase())) {
    securityAlert(req, 'Attempt to access predictable admin URL', {}, 'info', 60 * 60 * 1000);
    return res.status(404).type('text/plain').send('Not found');
  }
  next();
});
if (ADMIN_PATH.length >= 20) {
  app.get('/' + ADMIN_PATH, requireAdminPage, (req, res) => res.sendFile(path.join(frontendRoot, 'admin.html')));
}
// /index.html is the same page as / : send one canonical address to search engines.
app.use((req, res, next) => {
  if ((req.method === 'GET' || req.method === 'HEAD') && req.path === '/index.html') return res.redirect(301, '/' + (req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : ''));
  next();
});
app.get('/ads.txt', (req, res, next) => {
  if (!ADSENSE_CONFIG.client) return next();
  res.type('text/plain; charset=utf-8')
    .set('Cache-Control', 'public, max-age=300')
    .send(`google.com, ${ADSENSE_CONFIG.client.slice(4)}, DIRECT, f08c47fec0942fa0\n`);
});
app.get('/ads-config.js', (req, res) => {
  res.type('application/javascript; charset=utf-8')
    .set('Cache-Control', 'public, max-age=300')
    .send(`window.PresetHubAdsConfig=${safeJson(ADSENSE_CONFIG)};`);
});
app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  let reqPath;
  try { reqPath = decodeURIComponent(req.path || '/'); } catch (_) { return next(); }
  if (!(reqPath === '/' || reqPath.endsWith('.html'))) return next();
  const rel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
  const file = path.normalize(path.join(frontendRoot, rel));
  if (!file.startsWith(frontendRoot + path.sep) || !fs.existsSync(file)) return next();
  try {
    const name = path.basename(file);
    let html = fs.readFileSync(file, 'utf8');
    html = html.replace('<!--GSC_VERIFY-->', name === 'index.html' && GSC_TOKEN ? `<meta name="google-site-verification" content="${GSC_TOKEN}">` : '');
    html = html.replace('<!--TRACKING-->', PRIVATE_PAGES.has(name) ? '' : TRACKING_TAG);
    const publicScripts = PRIVATE_PAGES.has(name) ? '' : '  <script src="/sw-register.js?v=3.26.9" defer></script>\n';
    html = html.replace('</head>', `${publicScripts}  <script src="/ads-config.js" defer></script>\n</head>`);
    if (PRIVATE_PAGES.has(name)) { res.set('X-Robots-Tag', 'noindex, nofollow, noarchive'); res.set('Cache-Control', 'no-store'); }
    else res.set('Cache-Control', 'public, max-age=300');
    res.type('html').send(html);
  } catch (e) { next(e); }
});

// RFC 9116 security contact (dotfile folders are denied by the static handler, so it is served explicitly).
app.get(['/.well-known/security.txt', '/security.txt'], (req, res) => {
  res.type('text/plain; charset=utf-8').set('Cache-Control', 'public, max-age=86400').sendFile(path.join(frontendRoot, 'security.txt'));
});

// llms.txt for AI agents: explicit route so it is fast, cacheable and always Markdown (PageSpeed "Agentic Browsing" audit).
app.get('/llms.txt', (req, res) => {
  res.type('text/markdown; charset=utf-8').set('Cache-Control', 'public, max-age=3600').sendFile(path.join(frontendRoot, 'llms.txt'));
});

// ARD well-known paths bypass static dotfile restrictions and remain available during database startup.
app.get(['/.well-known/ai-catalog.json', '/.well-known/ard.json'], (req, res) => {
  res.type('application/ai-catalog+json; charset=utf-8')
    .set('Cache-Control', 'public, max-age=3600')
    .sendFile(path.join(frontendRoot, 'ai-catalog.json'));
});

// Frontend JS/CSS: minified + gzip/brotli (in memory, sources untouched) with long cache for ?v= URLs.
app.use(require('./utils/assetMinify').assetMinify(frontendRoot));

// Frontend static files
app.use(express.static(frontendRoot, {
  index: 'index.html',
  dotfiles: 'deny',
  setHeaders(res, filePath) {
    // Images/fonts/icons rarely change: let browsers and CDNs keep them for a week.
    if (/\.(?:png|jpe?g|webp|gif|svg|ico|woff2?)$/i.test(filePath)) res.setHeader('Cache-Control', 'public, max-age=604800');
  }
}));

// ============ HEALTH CHECK ============
app.get('/health', (req, res) => res.status(200).json({ ok: true }));
app.get('/healthz', (req, res) => res.status(200).json({ ok: true, database: require('mongoose').connection.readyState === 1 ? 'up' : 'down' })); // minimal: no internal details on public endpoint
app.get('/api/bot/status', require('./middleware/auth').authenticate, require('./middleware/auth').isAdmin, (req, res) =>
  res.json({ ...getBotStatus(), time: new Date().toISOString() })
);

// ============ API ROUTES ============
app.use('/api/auth', authRoutes);
app.use('/api/legal', require('./routes/legal'));
app.use('/api/presets', presetRoutes);
app.use('/api/users', userRoutes);
app.use('/api/reviews', reviewRoutes);
app.use('/api/payments/razorpay', require('./routes/razorpay'));
app.use('/api/payments', paymentRoutes);
app.use('/api/admin', require('./middleware/adminIp'), adminRoutes);
app.use('/api/ads', adsRoutes);
app.use('/api/search', searchRoutes);
app.use('/api/share', shareRoutes);
app.use('/api/comments', commentRoutes);
app.use('/api/texts', textRoutes);
app.use('/api/features', featureRoutes);
app.use('/api/collections', writeLimiter, collectionRoutes);
app.use('/api/creator', creatorRoutes);
app.use('/api/chat', chatRoutes);

// ============ STATIC PAGES ============
const staticPages = [
  'terms.html', 'privacy.html', 'about.html', 'blog.html',
  'creator-program.html', 'faq.html', 'contact.html',
  'download-guide.html', 'lightroom-guide.html', 'download-app.html', 'cookies.html'
];
for (const page of staticPages) {
  const p = path.join(frontendRoot, page);
  app.get('/' + page, (req, res) =>
    fs.existsSync(p) ? res.sendFile(p) : res.status(404).send('Page not found')
  );
}

// Predictable /admin route is intentionally disabled; configure ADMIN_PATH (20+ chars).

// ============ HELPERS ============
function slugify(value) {
  return String(value || '')
    .toLowerCase().trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'preset';
}
function escHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}
function commonSeoHead({ title, description, canonical, image = `${SITE_URL}/assets/images/og-image.png`, type = 'website', keywords = '', tracking = true }) {
  const safeTitle = escHtml(title);
  const safeDescription = escHtml(String(description || '').slice(0, 160));
  const safeCanonical = escHtml(canonical);
  const safeImage = escHtml(image);
  const safeKeywords = escHtml(keywords);
  return '<script src="/ads-config.js" defer></script><script src="/sw-register.js?v=3.26.9" defer></script>' + `<meta name="description" content="${safeDescription}"><meta name="keywords" content="${safeKeywords}"><meta name="author" content="${SITE_CREATOR}"><meta name="creator" content="${SITE_CREATOR}"><meta name="publisher" content="PresetHub"><meta name="robots" content="index,follow,max-image-preview:large,max-snippet:-1,max-video-preview:-1"><meta name="referrer" content="strict-origin-when-cross-origin"><meta name="theme-color" content="#d4a373"><meta name="application-name" content="PresetHub"><meta property="og:site_name" content="PresetHub"><meta property="og:type" content="${escHtml(type)}"><meta property="og:locale" content="hi_IN"><meta property="og:locale:alternate" content="en_IN"><meta property="og:title" content="${safeTitle}"><meta property="og:description" content="${safeDescription}"><meta property="og:url" content="${safeCanonical}"><meta property="og:image" content="${safeImage}"><meta property="og:image:secure_url" content="${safeImage}"><meta property="og:image:type" content="image/png"><meta property="og:image:alt" content="PresetHub"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${safeTitle}"><meta name="twitter:description" content="${safeDescription}"><meta name="twitter:image" content="${safeImage}"><link rel="canonical" href="${safeCanonical}"><link rel="icon" href="/favicon.ico" sizes="48x48"><link rel="icon" type="image/png" sizes="48x48" href="/assets/icons/icon-48.png"><link rel="icon" type="image/png" sizes="96x96" href="/assets/icons/icon-96.png"><link rel="icon" type="image/png" sizes="192x192" href="/assets/icons/icon-192.png"><link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png"><link rel="manifest" href="/manifest.json"><link rel="alternate" hreflang="en-IN" href="${safeCanonical}"><link rel="alternate" hreflang="x-default" href="${safeCanonical}"><meta name="googlebot" content="index,follow,max-image-preview:large,max-snippet:-1"><meta name="color-scheme" content="light dark"><link rel="stylesheet" href="${ICONS_CSS}"><link rel="stylesheet" href="/style.css?v=3.26.6"><link rel="me" href="${SITE_SOCIAL}">${tracking ? SEO_TRACKING_TAG : ''}`;
}

function adsenseHead() {
  // Ads are consent-gated in the browser by /cookie-consent.js.
  return '';
}

function safeJson(obj) {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}
// status 404 for URLs that do not exist (the visitor still sees the site), so search engines drop them instead of indexing a "soft 404".
function indexFallback(res, status = 200) {
  const indexPath = path.join(frontendRoot, 'index.html');
  if (fs.existsSync(indexPath)) return res.status(status).sendFile(indexPath);
  return res.status(status === 200 ? 200 : status).type('html').send(
    '<!doctype html><html><body><h1>PresetHub</h1><p>API is running. Frontend not deployed.</p></body></html>'
  );
}

// ============ SHORT LINK REDIRECT ============
app.get('/s/:code', async (req, res, next) => {
  try {
    const { ShortLink, Preset, ShareClick } = require('./models');
    const link = await ShortLink.findOne({ code: String(req.params.code || '').slice(0, 40) });
    if (!link) return indexFallback(res, 404);
    await ShortLink.updateOne({ _id: link._id }, { $inc: { clicks: 1 }, $set: { lastClickAt: new Date() } });
    // No IP address is stored (data minimisation); rows expire automatically (see ShareClickSchema TTL).
    await ShareClick.create({ code: link.code, presetId: link.presetId, userId: link.userId, userAgent: (req.headers['user-agent'] || '').slice(0, 200), source: req.query.src === 'qr' ? 'qr' : '' });
    const preset = await Preset.findById(link.presetId).lean();
    if (!preset) return indexFallback(res, 404);
    const canonical = `${SITE_URL}/preset/${preset._id}/${slugify(preset.name)}/`;
    const preview = seoAssetUrl(preset.previewImage);
    const description = String(preset.description || `Download ${preset.name} Lightroom preset on PresetHub.`).slice(0,155);
    const title = `${preset.name} Lightroom Preset | PresetHub`;
    // People are sent to the full website with the preset open (download, like, save, comment, share); crawlers read the tags above.
    const openUrl = `${SITE_URL}/?preset=${preset._id}`;
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${adsenseHead()}${commonSeoHead({title,description,canonical,image:preview,type:'article',tracking:false,keywords:[preset.name,preset.category,...(preset.tags||[]),'Lightroom preset','PresetHub'].join(', ')})}<meta http-equiv="refresh" content="0;url=${escHtml(openUrl)}"></head><body><main class="seo-page"><div class="container seo-shell"><section class="seo-hero"><div class="seo-hero-image"><img src="${escHtml(preview)}" alt="${escHtml(preset.name)} preview"></div><div class="seo-copy"><span class="eyebrow">PRESETHUB</span><h1>${escHtml(preset.name)}</h1><p>${escHtml(description)}</p><a class="btn btn-primary" href="${escHtml(openUrl)}">Open preset</a></div></section></div></main></body></html>`;
    res.type('html').send(html);
  } catch (e) { next(e); }
});

function seoAssetUrl(value) {
  const v = String(value || '').trim();
  if (!v) return `${SITE_URL}/assets/images/og-image.png`;
  if (/^https?:\/\//i.test(v)) return v;
  if (v.startsWith('/')) return `${SITE_URL}${v}`;
  if (v.startsWith('uploads/')) return `${SITE_URL}/${v}`;
  if (v.startsWith('/media/')) return `${SITE_URL}${v}`;
  if (v.startsWith('media/')) return `${SITE_URL}/${v}`;
  if (/^(previews|presets|avatars)\//i.test(v)) return `${SITE_URL}/uploads/${v}`;
  return `${SITE_URL}/assets/images/og-image.png`;
}

// ============ SEO PRESET PAGE ============
app.get('/preset/:id/:slug?/', async (req, res, next) => {
  try {
    const { Preset, User, Comment } = require('./models');
    const mongoose = require('mongoose');
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return indexFallback(res, 404);
    const p = await Preset.findOne({ _id: req.params.id, status: 'approved' }).lean();
    if (!p) return indexFallback(res, 404);
    const canonicalPath = `/preset/${p._id}/${slugify(p.name)}/`;
    if (req.path !== canonicalPath) return res.redirect(301, canonicalPath);
    const author = await User.findById(p.authorId).select('username name avatar').lean();
    const canonical = `${SITE_URL}/preset/${p._id}/${slugify(p.name)}/`;
    // Search snippet: name, creator, price and format first, then the creator's own words (kept under 155 characters).
    const priceText = Number(p.price || 0) > 0 ? `₹${Number(p.price).toFixed(0)}` : 'Free';
    const snippetHead = `${p.name} Lightroom preset by ${p.author || 'PresetHub creator'} — ${priceText} · XMP & DNG.`;
    const description = [snippetHead, String(p.description || '').replace(/\s+/g, ' ').trim()].filter(Boolean).join(' ').slice(0, 155);
    const keywords = [...new Set([p.name, `${p.name} Lightroom preset`, 'Lightroom preset', 'free Lightroom preset', 'XMP preset', 'DNG preset', 'mobile Lightroom preset', p.category || 'photo preset', ...(p.tags || [])])].slice(0, 30).join(', ');
    const preview = seoAssetUrl(p.previewImage);
    const price = Number(p.price || 0);
    const formatText = String(p.originalName || '').split('.').pop()?.toUpperCase();
    const format = formatText && /^[A-Z0-9]{2,8}$/.test(formatText) ? formatText : 'Preset file (see filename)';
    const freePreset = price <= 0;
    const faq = [
      { question: `Is ${p.name} free to download?`, answer: freePreset ? 'Yes. This preset is free and can be downloaded without creating an account.' : `This preset costs ₹${price.toFixed(2)}. Sign in and complete checkout to download it.` },
      { question: 'Which Lightroom file format is included?', answer: `The available preset file is ${format}. Check your Lightroom version and device compatibility before installing.` },
      { question: 'How do I download this preset?', answer: freePreset ? 'Select Open & Download, then choose Download on the preset page. Free downloads do not require login or signup.' : 'Select Open & Download, sign in, and complete payment. The download becomes available after payment verification.' }
    ];
    const faqHtml = `<section class="seo-details" aria-labelledby="preset-faq"><h2 id="preset-faq">Preset download questions</h2>${faq.map(item => `<h3>${escHtml(item.question)}</h3><p>${escHtml(item.answer)}</p>`).join('')}</section>`;
    const related = await Preset.find({ status:'approved', category:p.category, _id:{ $ne:p._id } }).sort({ downloads:-1 }).limit(6).select('_id name previewImage category author price').lean();
    const commentsCount = await Comment.countDocuments({ presetId: p._id });
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
${adsenseHead()}<title>${escHtml(p.name)} Lightroom Preset — ${escHtml(p.category || 'Photo Preset')} | PresetHub</title>
${commonSeoHead({ title: `${p.name} Lightroom Preset | PresetHub`, description, canonical, image: preview, type: 'article', keywords })}
<script type="application/ld+json">${safeJson({"@context":"https://schema.org","@graph":[{"@type":"Product","@id":canonical+"#product","sku":String(p._id),"name":p.name,"description":description,"image":[preview],"url":canonical,"brand":{"@type":"Brand","name":"PresetHub"},"creator":{"@type":"Organization","name":"PresetHub","url":SITE_URL+"/","sameAs":[SITE_SOCIAL]},"category":p.category || 'Lightroom Preset',"additionalProperty":[{"@type":"PropertyValue","name":"File format","value":format},{"@type":"PropertyValue","name":"Preset category","value":p.category || 'Lightroom'}],"offers":{"@type":"Offer","priceCurrency":"INR","price":price.toFixed(2),"availability":"https://schema.org/InStock","url":canonical,"seller":{"@type":"Organization","name":"PresetHub"}},...(Number(p.avgRating||0)>0 && (p.reviews||[]).length>0?{"aggregateRating":{"@type":"AggregateRating","ratingValue":Number(p.avgRating).toFixed(1),"ratingCount":(p.reviews||[]).length}}:{})},{"@type":"FAQPage","mainEntity":faq.map(item=>({"@type":"Question","name":item.question,"acceptedAnswer":{"@type":"Answer","text":item.answer}}))}]})}</script>
</head><body><main class="seo-page"><div class="container seo-shell"><a class="logo" href="/"><img class="brand-logo" src="/assets/images/presethub-p-logo.jpg" alt="PresetHub logo">Preset<span>Hub</span></a><div class="seo-breadcrumbs"><a href="/">Home</a><span>/</span><a href="/?q=${encodeURIComponent(p.category || 'Lightroom preset')}">${escHtml(p.category || 'Presets')}</a><span>/</span><span>${escHtml(p.name)}</span></div>
<section class="seo-hero"><div class="seo-hero-image"><img src="${escHtml(preview)}" alt="${escHtml(p.name)} Lightroom preset preview" onerror="this.onerror=null;this.src='/assets/images/og-image.png'"></div><div class="seo-copy"><span class="eyebrow">${escHtml(p.category || 'LIGHTROOM PRESET')}</span><h1>${escHtml(p.name)}</h1><p class="author">By ${escHtml(p.author || 'Creator')}</p><p class="desc">${escHtml(description)}</p><div class="seo-price ${price===0?'free':''}">${price===0?'Free':`₹${price.toFixed(2)}`}</div><div class="seo-tags">${(p.tags||[]).slice(0,10).map(t=>`<span>${escHtml(t)}</span>`).join('')}</div><div class="seo-actions"><a class="btn btn-primary" href="/?preset=${p._id}"><i class="fas fa-download"></i> Open &amp; Download</a><a class="btn btn-outline" href="#details"><i class="fas fa-circle-info"></i> Show Details</a><a class="btn btn-outline" href="/profile/${p.authorId}/${slugify(author?.username || author?.name || p.author)}/"><i class="fas fa-user"></i> Creator</a></div></div></section>
<div class="seo-info-grid"><div class="seo-info-card"><b>${Number(p.downloads||0)}</b><span>Downloads</span></div><div class="seo-info-card"><b>${Number(p.views||0)}</b><span>Views</span></div><div class="seo-info-card"><b>${Number(p.avgRating||0).toFixed(1)}</b><span>Rating</span></div><div class="seo-info-card"><b>${Number((p.likes||[]).length)}</b><span>Likes</span></div><div class="seo-info-card"><b>${Number(commentsCount)}</b><span>Comments</span></div><div class="seo-info-card"><b>${Number(p.shares||0)}</b><span>Shares</span></div></div><section id="details" class="seo-details"><h2>Preset Details</h2><p>${escHtml(p.description || 'A Lightroom preset published on PresetHub.')}</p><p><b>Format:</b> ${escHtml(format)} · <b>Price:</b> ${freePreset ? 'Free' : `₹${price.toFixed(2)}`}</p><div class="seo-tags">${(p.tags||[]).slice(0,10).map(t=>`<span>#${escHtml(t)}</span>`).join('')}</div></section>${faqHtml}
<section class="seo-related"><div class="profile-section-head"><h2>More ${escHtml(p.category || 'Lightroom')} Presets</h2><a class="btn btn-outline btn-sm" href="/presets/category/${encodeURIComponent(p.category || '')}/">View all</a></div><div class="seo-related-grid">${related.map(r=>`<a class="seo-related-card" href="/preset/${r._id}/${slugify(r.name)}/"><img src="${escHtml(seoAssetUrl(r.previewImage))}" alt="${escHtml(r.name)} preview" onerror="this.onerror=null;this.src='/assets/images/og-image.png'"><div><h3>${escHtml(r.name)}</h3><p>${escHtml(r.author||'Creator')} · ${Number(r.price||0)===0?'Free':`₹${Number(r.price).toFixed(2)}`}</p></div></a>`).join('') || '<p>No related presets yet.</p>'}</div></section>
</div></main>${SITE_FOOTER}<script src="/cookie-consent.js?v=3.26.5" defer></script></body></html>`;
    res.type('html').send(html);
  } catch (e) { next(e); }
});

// ============ SEO PROFILE PAGE ============
app.get('/profile/:id/:slug?/', async (req, res, next) => {
  try {
    const { User, Preset } = require('./models'); const mongoose = require('mongoose');
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return indexFallback(res, 404);
    const u = await User.findOne({ _id: req.params.id, status: 'active' }).lean(); if (!u) return indexFallback(res, 404);
    const presets = await Preset.find({ authorId:u._id, status:'approved' }).sort({createdAt:-1}).lean();
    const canonical = `${SITE_URL}/profile/${u._id}/${slugify(u.username || u.name)}/`;
    const avatar = seoAssetUrl(u.avatar); const description=(u.bio || `Lightroom presets by ${u.name || u.username} on PresetHub.`).slice(0,155);
    const html=`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${adsenseHead()}<title>${escHtml(u.name||u.username)} Presets &amp; Lightroom Presets | PresetHub</title>${commonSeoHead({ title: `${u.name||u.username} Presets | PresetHub`, description, canonical, image: avatar, type: 'profile', keywords: `${u.name||u.username}, Lightroom presets, preset creator, ${SITE_CREATOR}, PresetHub` })}<script type="application/ld+json">${safeJson({"@context":"https://schema.org","@type":"ProfilePage","name":u.name||u.username,"url":canonical,"mainEntity":{"@type":"Person","name":u.name||u.username,"image":avatar,"sameAs":(u.socialLinks && Object.values(u.socialLinks).filter(Boolean).slice(0,4)) || []}})}</script></head><body><main class="seo-page"><div class="container seo-shell"><a class="logo" href="/"><img class="brand-logo" src="/assets/images/presethub-p-logo.jpg" alt="PresetHub logo">Preset<span>Hub</span></a><section class="seo-hero"><div class="seo-hero-image"><img src="${escHtml(avatar)}" alt="${escHtml(u.name||'Creator')} profile" onerror="this.onerror=null;this.src='/assets/images/og-image.png'"></div><div class="seo-copy"><span class="eyebrow">CREATOR PROFILE</span><h1>${escHtml(u.name||u.username)}</h1><p class="author">@${escHtml(u.username||'creator')}</p><p class="desc">${escHtml(description)}</p><div class="seo-info-grid" style="margin:12px 0"><div class="seo-info-card"><b>${presets.length}</b><span>Presets</span></div><div class="seo-info-card"><b>${presets.reduce((a,p)=>a+Number(p.downloads||0),0)}</b><span>Downloads</span></div></div><a class="btn btn-primary" href="/"><i class="fas fa-arrow-left"></i> Open PresetHub</a></div></section><section class="seo-related"><div class="profile-section-head"><h2>Published Presets</h2><span>${presets.length} presets</span></div><div class="seo-related-grid">${presets.map(p=>`<a class="seo-related-card" href="/preset/${p._id}/${slugify(p.name)}/"><img src="${escHtml(seoAssetUrl(p.previewImage))}" alt="${escHtml(p.name)} preview" onerror="this.onerror=null;this.src='/assets/images/og-image.png'"><div><h3>${escHtml(p.name)}</h3><p>${escHtml(p.category||'General')} · ${Number(p.price||0)===0?'Free':`₹${Number(p.price).toFixed(2)}`}</p></div></a>`).join('') || '<p>No published presets yet.</p>'}</div></section></div></main>${SITE_FOOTER}<script src="/cookie-consent.js?v=3.26.5" defer></script></body></html>`;
    res.type('html').send(html);
  } catch(e){ next(e); }
});

// ============ SITEMAP ============
let sitemapCache = { at: 0, xml: '' };
app.get('/sitemap.xml', async (req, res, next) => {
  try {
    if (sitemapCache.xml && Date.now() - sitemapCache.at < 60 * 60 * 1000) {
      res.set('Cache-Control', 'public, max-age=3600');
      return res.type('application/xml').send(sitemapCache.xml);
    }
    const { Preset, User } = require('./models');
    const urls = [
      '/', '/about.html', '/blog.html', '/contact.html', '/faq.html', '/tools.html', '/privacy.html', '/terms.html', '/refund-policy.html', '/copyright-policy.html', '/community-guidelines.html', '/cookies.html',
      '/creator-program.html', '/download-guide.html', '/lightroom-guide.html', '/download-app.html'
    ];

    // One entry per preset, with its preview image for Google Images.
    const presets = await Preset.find({ status: 'approved' }).sort({ createdAt: -1 }).limit(5000).select('_id name previewImage updatedAt').lean();
    for (const p of presets) {
      urls.push({ loc: `/preset/${p._id}/${slugify(p.name)}/`, lastmod: p.updatedAt, image: p.previewImage });
    }

    const { TextPost, TEXT_CATEGORIES } = require('./models');
    urls.push('/presets/', '/presets/featured/', '/presets/latest/', '/tags/');
    const cats = await Preset.distinct('category', { status: 'approved' });
    for (const c of cats.filter(Boolean)) urls.push({ loc: `/presets/category/${encodeURIComponent(c)}/` });
    const tagCounts = new Map();
    for (const row of await Preset.aggregate([{ $match: { status: 'approved' } }, { $unwind: '$tags' }, { $group: { _id: { $toLower: '$tags' }, n: { $sum: 1 } } }, { $match: { n: { $gte: 2 } } }, { $limit: 2000 }])) tagCounts.set(row._id, row.n);
    for (const t of tagCounts.keys()) if (/^[\p{L}\p{N}_-]{2,30}$/u.test(t)) urls.push({ loc: `/tags/${encodeURIComponent(t)}/` });
    urls.push('/shayari/');
    for (const c of TEXT_CATEGORIES) urls.push({ loc: `/shayari/category/${c}/` });
    const texts = await TextPost.find({ status: 'approved' }).sort({ createdAt: -1 }).limit(5000).select('_id title text category slug updatedAt').lean();
    for (const t of texts) urls.push({ loc: `/shayari/${t._id}/${t.slug || t.category + '-shayari'}/`, lastmod: t.updatedAt });

    // Only creators who have at least one published preset (empty profiles are thin pages and would be skipped by Google).
    const creatorIds = await Preset.distinct('authorId', { status: 'approved' });
    const creators = await User.find({ _id: { $in: creatorIds.slice(0, 5000) }, status: 'active' }).select('_id username name').lean();
    for (const u of creators) {
      urls.push({ loc: `/profile/${u._id}/${slugify(u.username || u.name)}/` });
    }

    const seenLoc = new Set();
    const body = urls.filter(u => { const loc = typeof u === 'string' ? u : u.loc; if (seenLoc.has(loc)) return false; seenLoc.add(loc); return true; }).map(u => {
      const item = typeof u === 'string' ? { loc: u } : u;
      const image = item.image ? seoAssetUrl(item.image) : null;
      return `<url><loc>${escHtml(SITE_URL + item.loc)}</loc>${item.lastmod ? `<lastmod>${new Date(item.lastmod).toISOString()}</lastmod>` : ''}${image ? `<image:image xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"><image:loc>${escHtml(image)}</image:loc></image:image>` : ''}</url>`;
    }).join('');

    const xml = `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${body}</urlset>`;
    sitemapCache = { at: Date.now(), xml };
    res.set('Cache-Control', 'public, max-age=3600');
    res.type('application/xml').send(xml);
  } catch (e) { next(e); }
});

const shayariSeo = { SITE_URL, SITE_CREATOR, SITE_SOCIAL, escHtml, safeJson, commonSeoHead };
registerShayariRoutes(app, shayariSeo);
registerListPages(app, { ...shayariSeo, seoAssetUrl });

// ============ 404 FALLBACK ============
app.get('*', (req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'API endpoint not found' });
  }
  // /uploads is intentionally disabled; user media lives in MongoDB GridFS.
  if (req.path.startsWith('/uploads/')) {
    return res.status(404).end();
  }
  if (req.accepts('html')) return indexFallback(res, 404);
  return res.status(404).json({ error: 'Not found' });
});

// ============ ERROR HANDLER ============
app.use(errorHandler);

// ============ STARTUP ============
httpServer = app.listen(PORT, '0.0.0.0', () => {
  // Serve static pages, health checks, and robots.txt without waiting for MongoDB.
  httpServer.keepAliveTimeout = 65 * 1000;
  httpServer.headersTimeout = 66 * 1000;
  httpServer.requestTimeout = 5 * 60 * 1000;
  console.log(`🚀 PresetHub listening on port ${PORT}; database initialization continues in the background.`);
});

async function initializeBackend() {
  try {
    await connectDB();
    await ensureAdminUser();
    await require('./utils/siteControls').refresh();
    setInterval(() => require('./utils/siteControls').refresh(), 30 * 1000).unref();
    await autoPublishPendingPresets();
    // Daily database backup (JSON per collection, last 7 kept). BACKUP_DAILY=off disables it.
// Note: backups are written to the server disk. Copy them off-site (e.g. Drive/S3) for real disaster recovery.
async function runDailyBackup() {
  if (String(process.env.BACKUP_DAILY || 'on').toLowerCase() === 'off') return;
  if (require('mongoose').connection.readyState !== 1) return;
  try {
    const { run } = require('./backup');
    const r = await run({ reuse: true });
    const { adminAlert } = require('./utils/alerts');
    adminAlert({ type: 'database', severity: 'info', title: 'Daily database backup completed', fingerprint: 'backup-ok', throttleMs: 20 * 60 * 60 * 1000, email: false, details: { folder: r.dir, documents: Object.values(r.summary).reduce((a, b) => a + b, 0), collections: Object.keys(r.summary).length } });
  } catch (e) {
    console.warn('Daily backup failed:', e.message);
    require('./utils/alerts').adminAlert({ type: 'database', severity: 'critical', title: 'Daily database backup FAILED', fingerprint: 'backup-fail', throttleMs: 6 * 60 * 60 * 1000, details: { error: e.message } });
  }
}
setTimeout(runDailyBackup, 5 * 60 * 1000).unref?.();
setInterval(runDailyBackup, 24 * 60 * 60 * 1000).unref?.();

// Once per India day, post the "Preset & Shayari of the day" to the Telegram channel.
let lastChannelDay = '';
async function postDailyToChannel() {
  try {
    if (!process.env.TELEGRAM_CHANNEL_ID || !process.env.BOT_TOKEN) return;
    const { dayKey } = require('./utils/features');
    const today = dayKey();
    if (lastChannelDay === today) return;
    const { getDailyPicks } = require('./routes/features');
    const d = await getDailyPicks();
    const base = (process.env.CLIENT_URL || SITE_URL).replace(/\/+$/, '');
    const lines = ['🌟 Today on PresetHub', ''];
    if (d.preset) lines.push(`🎨 Preset: ${d.preset.name} — by ${d.preset.author}`, `${base}/preset/${d.preset.id}/`, '');
    if (d.text) lines.push(`✍️ Shayari: ${(d.text.title ? d.text.title + '\n' : '') + d.text.text.slice(0, 250)}`, `${base}/shayari/${d.text.id}/`);
    if (lines.length > 2) { const { postToChannel } = require('./utils/alerts'); if (await postToChannel(lines.join('\n'))) lastChannelDay = today; }
  } catch (e) { console.warn('Daily channel post failed:', e.message); }
}
setInterval(postDailyToChannel, 60 * 60 * 1000).unref?.();

    console.log(`🌐 Site: ${SITE_URL}`);
    console.log('🗄️  Storage: MongoDB GridFS (presethub_media)');
    { const missing = require('./utils/legal').missingLegalFields(); if (missing.length) console.warn(`⚠️ Legal details missing (${missing.join(', ')}): the Privacy and Refund pages will show a generic contact instead of your business details.`); }
    console.log(`🤖 Telegram bot: ${process.env.BOT_TOKEN ? 'configured' : 'not configured'}`);
    if (process.env.BOT_TOKEN) {
      startBot().catch(err => console.error('Telegram bot startup failed:', err.message));
    }
    console.log('═══════════════════════════════════════');
    console.log(`🍃 Database: ${process.env.MONGODB_URI ? 'MongoDB' : 'not configured'}`);
  } catch (err) {
    console.error('❌ Backend initialization failed; retrying while the site remains available:', err);
    const retry = setTimeout(initializeBackend, 10000);
    retry.unref?.();
  }
}
initializeBackend();

// ============ GRACEFUL SHUTDOWN ============
// Stop taking new connections, let running requests finish (max 10 s), then close the bot and the database.
let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received, shutting down gracefully`);
  const force = setTimeout(() => process.exit(1), 10000);
  force.unref?.();
  try { await stopBot(signal); } catch (_) {}
  try { if (httpServer) await new Promise(resolve => httpServer.close(resolve)); } catch (_) {}
  try { await require('mongoose').connection.close(); } catch (_) {}
  process.exit(0);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
// A rejected promise nobody awaited must not take the whole site (payments, uploads) down: log it and alert the admin.
process.on('unhandledRejection', (reason) => {
  const err = reason instanceof Error ? reason : new Error(String(reason));
  console.error('❌ Unhandled promise rejection:', err.stack || err.message);
  try { require('./utils/alerts').adminAlert({ type: 'server', severity: 'warning', title: 'Unhandled promise rejection', fingerprint: 'unhandled-rejection', throttleMs: 15 * 60 * 1000, details: { error: err.message } }); } catch (_) {}
});
// After an uncaught exception the process state is unknown: alert, finish running requests, exit, and let Render restart us.
process.on('uncaughtException', (err) => {
  console.error('❌ Uncaught exception:', err && err.stack || err);
  try { require('./utils/alerts').adminAlert({ type: 'server', severity: 'critical', title: 'Uncaught exception — restarting', fingerprint: 'uncaught-exception', throttleMs: 5 * 60 * 1000, details: { error: String(err && err.message || err) } }); } catch (_) {}
  shutdown('uncaughtException');
});
process.on('SIGINT', () => shutdown('SIGINT'));

setInterval(() => { require('./routes/razorpay').sweepStaleOrders().catch(e => console.warn('Razorpay sweep failed:', e.message)); }, 15 * 60 * 1000).unref?.();

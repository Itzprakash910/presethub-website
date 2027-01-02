/* PresetHub Frontend — production client v3.2.0 */
(() => {
  'use strict';

  const API = `${location.origin}/api`;
  const state = {
    user: null,
    token: '',
    presets: [],
    categories: [],
    category: '',
    creators: [],
    page: 1,
    totalPages: 1,
    query: '',
    price: '',
    sort: 'top',
    searchTimer: null,
    installPrompt: null,
    currentPreset: null,
    selected: new Set(),
    featured: [],
    cacheTTL: 5 * 60 * 1000,
    pendingUploads: new Map(),
    online: navigator.onLine,
    syncTimer: null,
    messageTimer: null,
    notificationTimer: null,
    notificationIds: new Set(),
    creatorLocation: null,
  };

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (v = '') => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = v => Number(v || 0) <= 0 ? 'Free' : `₹${Number(v).toFixed(2)}`;
  const slug = s => String(s || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'preset';
  const presetUrl = p => `/preset/${encodeURIComponent(p.id)}/${slug(p.name)}/`;
  const profileUrl = u => `/profile/${encodeURIComponent(u.id)}/${slug(u.username || u.name)}/`;
  const safeExternal = v => /^(https?:\/\/|mailto:)/i.test(String(v || '')) ? String(v) : '#';
  const fallbackPreview = `${location.origin}/assets/images/og-image.png`;
  const fallbackLogo = `${location.origin}/assets/images/presethub-p-logo.jpg`;
  const getRequester = window.PresetHubRequestUtils?.requester;
  const assetUrl = v => {
    const x = String(v || '').trim();
    if (!x) return fallbackPreview;
    if (/^https?:\/\//i.test(x)) return x;
    if (x.startsWith('/')) return `${location.origin}${x}`;
    if (/^media\//i.test(x)) return `${location.origin}/${x}`;
    if (x.startsWith('uploads/') || /^(previews|presets|avatars)\//i.test(x)) return fallbackPreview;
    return fallbackPreview;
  };
  function csrfToken() {
    const match = document.cookie.match(/(?:^|; )ph_csrf=([^;]+)/);
    return match ? decodeURIComponent(match[1]) : '';
  }

  const tickBadge = t => t ? ` <span class="tick tick-${esc(t)}" title="${t === 'gold' ? 'Star creator' : t === 'blue' ? 'Verified creator' : 'Rising creator'}"><i class="fas fa-circle-check"></i></span>` : '';
  const proBadge = u => u ? ' <span class="pro-chip" title="PresetHub Pro"><i class="fas fa-crown"></i> PRO</span>' : '';
  const avatarTag = (src, name, cls='') => {
    const initial = esc(String(name || 'U').trim().charAt(0).toUpperCase() || 'U');
    if (!src) return `<span class="avatar-fallback ${cls}" aria-hidden="true">${initial}</span>`;
    return `<span class="avatar-shell ${cls}"><img src="${esc(thumbUrl(src, 320))}" alt="${esc(name || 'User')} profile photo" loading="lazy" decoding="async" data-ph-img="avatar"><span class="avatar-fallback" hidden aria-hidden="true">${initial}</span></span>`;
  };
  // Public GridFS previews can be requested as a smaller WebP (?w=); the server falls back to the original if it cannot resize.
  const thumbUrl = (v, w) => { const u = assetUrl(v); return w && /\/media\/[a-f0-9]{24}$/i.test(u) ? `${u}?w=${w}` : u; };
  const imgTag = (src, alt, cls='', w=0) => `<img class="${cls}" src="${esc(thumbUrl(src, w))}" alt="${esc(alt)}" loading="lazy" decoding="async" referrerpolicy="no-referrer-when-downgrade" data-ph-img="placeholder">`;

  // ============ PERSISTENT CLIENT QUEUE / CACHE ============
  const UPLOAD_DB = 'presethub-client-v2';
  const UPLOAD_STORE = 'queue';
  function openUploadDB() {
    return new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) return reject(new Error('IndexedDB unavailable'));
      const req = indexedDB.open(UPLOAD_DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(UPLOAD_STORE, { keyPath: 'id' });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('IndexedDB error'));
    });
  }
  async function queuePut(record) {
    const db = await openUploadDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(UPLOAD_STORE, 'readwrite');
      tx.objectStore(UPLOAD_STORE).put(record);
      tx.oncomplete = () => { db.close(); resolve(record); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    });
  }
  async function queueDelete(id) {
    try {
      const db = await openUploadDB();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(UPLOAD_STORE, 'readwrite');
        tx.objectStore(UPLOAD_STORE).delete(id);
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => { db.close(); reject(tx.error); };
      });
    } catch (_) {}
  }
  async function queueAll() {
    try {
      const db = await openUploadDB();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(UPLOAD_STORE, 'readonly');
        const req = tx.objectStore(UPLOAD_STORE).getAll();
        req.onsuccess = () => { db.close(); resolve(req.result || []); };
        req.onerror = () => { db.close(); reject(req.error); };
      });
    } catch (_) { return []; }
  }
  const CACHE_MAX_AGE = 7 * 24 * 60 * 60 * 1000;
  const cacheGet = key => {
    try {
      const x = JSON.parse(localStorage.getItem(`ph:${key}`) || 'null');
      return x && (Date.now() - x.t) < CACHE_MAX_AGE ? x.v : null;
    } catch (_) { return null; }
  };
  const cacheSet = (key, value) => {
    try {
      const raw = JSON.stringify({ t: Date.now(), v: value });
      if (raw.length > 900000) return;
      localStorage.setItem(`ph:${key}`, raw);
    } catch (_) {
      try { Object.keys(localStorage).filter(k => k.startsWith('ph:')).slice(0, 5).forEach(k => localStorage.removeItem(k)); } catch (_) {}
    }
  };
  function cacheableApi(path) {
    const p = String(path || '');
    return !p.startsWith('/auth/') && !p.startsWith('/admin/') && !p.startsWith('/payments/') && !p.startsWith('/users/me') && !p.startsWith('/chat/');
  }
  function setNetworkState(online, message) {
    state.online = !!online;
    let bar = $('#networkStatus');
    if (!bar) { bar = document.createElement('div'); bar.id = 'networkStatus'; bar.setAttribute('role','status'); bar.setAttribute('aria-live','polite'); document.body.appendChild(bar); }
    bar.className = online ? 'network-status online' : 'network-status offline';
    bar.innerHTML = `<i class="fas ${online ? 'fa-cloud-arrow-up' : 'fa-wifi'}"></i><span>${esc(message || (online ? 'Back online — syncing latest data…' : 'You are offline — showing saved PresetHub data'))}</span>`;
    bar.hidden = false;
    clearTimeout(setNetworkState.timer);
    if (online) setNetworkState.timer = setTimeout(() => { if (bar) bar.hidden = true; }, 2800);
  }
  function refreshPublicData() {
    if (!navigator.onLine) return;
    Promise.allSettled([loadPresets(true, true), loadFeatured(true), loadCategories(true), loadCreators(true)])
      .then(() => setNetworkState(true, 'Latest data synced'));
  }
  function uploadProgress(label, percent, icon='fa-cloud-arrow-up') {
    let host = $('#uploadProgress');
    if (!host) { host = document.createElement('div'); host.id = 'uploadProgress'; document.body.appendChild(host); }
    host.innerHTML = `<div class="upload-progress-card"><div class="upload-progress-icon"><i class="fas ${icon}"></i></div><div class="upload-progress-copy"><strong>${esc(label)}</strong><span>${Math.max(0, Math.min(100, Math.round(percent)))}%</span><div class="upload-progress-line"><i style="width:${Math.max(0, Math.min(100, percent))}%"></i></div></div></div>`;
    host.hidden = false;
    return host;
  }
  function hideUploadProgress(delay=0) { const h=$('#uploadProgress'); if (!h) return; setTimeout(()=>{ if (h) h.hidden=true; }, delay); }
  function makeId() { return (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`); }
  function fileFromEntry(entry) { return entry && entry.file instanceof File ? entry.file : null; }
  function buildFormData(record) {
    const fd = new FormData();
    (record.fields || []).forEach(x => fd.append(x.name, x.value));
    (record.files || []).forEach(x => { const f=fileFromEntry(x); if (f) fd.append(x.field, f, f.name); });
    return fd;
  }
  function xhrUpload(method, path, formData, token, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open(method, `${API}${path}`);
      xhr.withCredentials = true;
      const csrf = csrfToken();
      if (csrf) xhr.setRequestHeader('X-CSRF-Token', csrf);
      if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      xhr.upload.onprogress = e => { if (e.lengthComputable) onProgress((e.loaded / e.total) * 100); };
      xhr.onload = () => { let data={}; try{data=JSON.parse(xhr.responseText||'{}')}catch(_){}; if(xhr.status>=200&&xhr.status<300) resolve(data); else { const err=new Error(data.error||`Request failed (${xhr.status})`); err.status=xhr.status; reject(err); } };
      xhr.onerror = () => reject(new Error('Network error. Upload is saved and will resume when you return.'));
      xhr.onabort = () => reject(new Error('Upload interrupted. It will resume when you return.'));
      xhr.send(formData);
    });
  }
  async function processQueuedUpload(record, announce=true) {
    if (!state.user) return false;
    if (state.pendingUploads.has(record.id)) return false;
    state.pendingUploads.set(record.id, true);
    try {
      if (announce) uploadProgress(record.kind === 'preset' ? 'Uploading preset' : 'Uploading profile image', 1, record.kind === 'preset' ? 'fa-cloud-arrow-up' : 'fa-image');
      const r = await xhrUpload(record.method || (record.kind === 'avatar' ? 'PUT' : 'POST'), record.path, buildFormData(record), state.token, p => uploadProgress(record.kind === 'preset' ? `Uploading ${record.name || 'preset'}` : 'Uploading profile image', p, record.kind === 'preset' ? 'fa-cloud-arrow-up' : 'fa-image'));
      await queueDelete(record.id);
      state.pendingUploads.delete(record.id);
      hideUploadProgress(700);
      if (record.kind === 'preset') { toast('Preset is live now 🎉'); await loadPresets(true, true); await loadFeatured(true); refreshUnreadNotifications(); }
      else {
        state.user = { ...state.user, avatar: r.avatar };
        updateAuthUI();
        updateProfileAvatarPreview(r.avatar);
        toast('Profile image updated');
      }
      return true;
    } catch (e) {
      state.pendingUploads.delete(record.id);
      if (e.status && e.status >= 400 && e.status < 500 && e.status !== 429) await queueDelete(record.id);
      hideUploadProgress(1200);
      if (announce) toast(e.message, 'error');
      return false;
    }
  }
  async function resumeQueuedUploads() {
    if (!state.user) return;
    const rows = await queueAll();
    for (const row of rows) {
      if (!row?.files?.length) { await queueDelete(row.id); continue; }
      await processQueuedUpload({ ...row, token: state.token }, true);
    }
  }
  async function flushPendingProfile() {
    if (!state.user) return;
    try {
      const raw = localStorage.getItem('presethub_pending_profile');
      if (!raw) return;
      const saved = JSON.parse(raw);
      // Saved as { uid, payload, t }: only the account that wrote it may apply it (older entries without uid are discarded).
      if (!saved || !saved.uid || !saved.payload || Date.now() - Number(saved.t || 0) > 7 * 24 * 60 * 60 * 1000) { localStorage.removeItem('presethub_pending_profile'); return; }
      if (saved.uid !== state.user.id) return;
      const payload = saved.payload;
      await api('/auth/profile', { method: 'PUT', body: JSON.stringify(payload) });
      localStorage.removeItem('presethub_pending_profile');
      const r = await api('/auth/me').catch(() => ({ user: null }));
      state.user = r.user; updateAuthUI();
      toast('Pending profile update completed');
    } catch (_) {}
  }

  // ============ CROSS-TAB AUTH SYNC ============
  // Login / logout / account deletion in one tab is announced to the other tabs of the same browser, which then
  // re-read /auth/me. Without this a tab keeps showing the old user while the shared cookie already belongs to someone else.
  const authChannel = ('BroadcastChannel' in window) ? new BroadcastChannel('presethub-auth') : null;
  function announceAuthChange() { try { if (authChannel) authChannel.postMessage({ t: 'auth', at: Date.now() }); } catch (_) {} }
  let authSyncBusy = false;
  async function syncAuthFromOtherTab() {
    if (authSyncBusy) return;
    authSyncBusy = true;
    try {
      const before = state.user?.id || '';
      let r;
      try { r = await api('/auth/me'); } catch (_) { r = { user: null }; }
      const after = r.user?.id || '';
      if (before === after) return;
      state.token = ''; state.user = r.user || null;
      updateAuthUI(); closeModal();
      toast(after ? 'Account changed in another tab — refreshed.' : 'You were logged out in another tab.', 'info');
      try { await loadPresets(); } catch (_) {}
    } finally { authSyncBusy = false; }
  }
  if (authChannel) authChannel.onmessage = () => { syncAuthFromOtherTab(); };

  // ============ API HELPER ============
  async function api(path, options = {}) {
    const method = String(options.method || 'GET').toUpperCase();
    const headers = new Headers(options.headers || {});
    if (state.token) headers.set('Authorization', `Bearer ${state.token}`);
    if (!(options.body instanceof FormData) && options.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    const cacheKey = `api:${method}:${path}`;
    try {
      if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
        const csrf = csrfToken();
        if (csrf) headers.set('X-CSRF-Token', csrf);
      }
      const fetchRequest = () => fetch(`${API}${path}`, { ...options, headers, credentials: 'same-origin' });
      const requestKey = `${new URL(`${API}${path}`, location.href).href}\n${headers.get('Authorization') || ''}`;
      const res = method === 'GET' && getRequester
        ? await getRequester.request(method, requestKey, fetchRequest)
        : await fetchRequest();
      let data = {};
      try { data = await res.json(); } catch (_) {}
      if (res.status === 401) {
        state.user = null; state.token = '';
        localStorage.removeItem('presethub_token');
        updateAuthUI();
      }
      if (!res.ok) { const err = new Error(data.error || `Request failed (${res.status})`); err.status = res.status; err.code = data.code || ''; err.data = data; throw err; }
      if (method === 'GET' && cacheableApi(path)) cacheSet(cacheKey, data);
      return data;
    } catch (err) {
      if (method === 'GET' && cacheableApi(path)) {
        const cached = cacheGet(cacheKey);
        if (cached !== null) {
          setNetworkState(false, 'Network issue — showing saved data');
          return cached;
        }
      }
      if (!navigator.onLine) setNetworkState(false, 'Offline — saved data is available');
      throw err;
    }
  }

  // ============ TOAST ============
  function toast(message, type = 'success', duration = 4200) {
    const box = $('#toastBox') || (() => {
      const x = document.createElement('div'); x.id = 'toastBox'; document.body.appendChild(x); return x;
    })();
    const el = document.createElement('div');
    el.className = `toast toast-${esc(type)}`;
    el.setAttribute('role', type === 'error' ? 'alert' : 'status');
    const icons = { success:'fa-circle-check', error:'fa-circle-exclamation', info:'fa-circle-info', warning:'fa-triangle-exclamation' };
    el.innerHTML = `<i class="fas ${icons[type] || icons.info}"></i><span>${esc(message)}</span><button type="button" aria-label="Close">×</button>`;
    el.querySelector('button')?.addEventListener('click', () => el.remove());
    box.appendChild(el);
    setTimeout(() => el.remove(), duration);
  }

  // ============ MODAL ============
  function openModal(html) {
    const overlay = $('#overlay'), body = $('#modalBody');
    if (!overlay || !body) return;
    body.innerHTML = html;
    mountCaptcha(body);
    overlay.classList.add('active');
    document.body.style.overflow = 'hidden';
  }
  // ---- Optional Cloudflare Turnstile (only when the server has it configured: GET /auth/captcha-config) ----
  let captchaCfg = null, captchaScript = null;
  async function mountCaptcha(root) {
    const boxes = root.querySelectorAll('[data-captcha]');
    if (!boxes.length) return;
    try {
      if (!captchaCfg) captchaCfg = await fetch('/api/auth/captcha-config', { credentials: 'same-origin' }).then(r => r.json()).catch(() => ({ enabled: false }));
      if (!captchaCfg.enabled || !captchaCfg.siteKey) return;
      if (!captchaScript) captchaScript = new Promise((ok, fail) => { const s = document.createElement('script'); s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'; s.async = true; s.onload = ok; s.onerror = fail; document.head.appendChild(s); });
      await captchaScript;
      boxes.forEach(box => {
        if (box.dataset.ready) return; box.dataset.ready = '1';
        const input = box.closest('form')?.querySelector('input[name="captchaToken"]');
        window.turnstile.render(box, { sitekey: captchaCfg.siteKey, callback: t => { if (input) input.value = t; }, 'expired-callback': () => { if (input) input.value = ''; } });
      });
    } catch (_) { /* the server refuses the request itself if a token is required but missing */ }
  }
  function resetCaptcha(form) { try { if (window.turnstile && form.querySelector('[data-captcha]')) { window.turnstile.reset(); const i = form.querySelector('input[name="captchaToken"]'); if (i) i.value = ''; } } catch (_) {} }
  function closeModal() {
    if(chatTimer){clearInterval(chatTimer);chatTimer=null;}
    const overlay = $('#overlay');
    if (overlay) overlay.classList.remove('active');
    document.body.style.overflow = '';
  }

  function requireAuth() {
    if (!state.user) { openAuth('login'); return false; }
    return true;
  }

  // Pro members see no ads anywhere (the flag is also read by cookie-consent.js on every page).
  const PRO_THEME_COLORS = { gold: '#d4a373', rose: '#e88da0', ocean: '#4ca1af', emerald: '#2fa37a', classic: '#5b5b5b' };
  function applyProState(isPro, expiry) {
    document.body.classList.toggle('is-pro', !!isPro);
    // Pro members see their chosen accent colour; everyone else sees the default.
    const themeColor = isPro ? PRO_THEME_COLORS[state.user?.proTheme] : null;
    if (themeColor) { document.documentElement.style.setProperty('--accent', themeColor); document.documentElement.style.setProperty('--accent-text', themeColor); }
    else { document.documentElement.style.removeProperty('--accent'); document.documentElement.style.removeProperty('--accent-text'); }
    try {
      if (isPro && expiry) localStorage.setItem('ph_pro_until', String(new Date(expiry).getTime()));
      else localStorage.removeItem('ph_pro_until');
    } catch (_) {}
    window.dispatchEvent(new CustomEvent('presethub:user', { detail: state.user }));
  }
  function updateAuthUI() {
    document.body.classList.toggle('is-authed', Boolean(state.user));
    const auth = $('#authSection'), user = $('#userSection'), avatar = $('#avatar'), admin = $('#adminLink');
    if (state.user) {
      if (auth) auth.style.display = 'none';
      if (user) user.style.display = 'flex';
      if (avatar) {
        avatar.textContent = (state.user.name || state.user.username || 'U').trim().charAt(0).toUpperCase();
        if (state.user.avatar) {
          avatar.style.backgroundImage = `url("${assetUrl(state.user.avatar)}")`;
          avatar.style.backgroundSize = 'cover';
          avatar.textContent = '';
        }
      }
      if (admin) admin.classList.toggle('hidden', state.user.role !== 'admin');
      applyProState(Boolean(state.user.isPro), state.user.subscription?.expiry);
      const msg = $('#messageButton');
      if (msg) msg.hidden = false;
      refreshUnreadMessages();
    } else {
      applyProState(false);
      if (auth) auth.style.display = 'flex';
      if (user) user.style.display = 'none';
      const msg = $('#messageButton');
      if (msg) msg.hidden = true;
      const badge = $('#messageBadge');
      if (badge) badge.hidden = true;
      if (state.messageTimer) { clearInterval(state.messageTimer); state.messageTimer = null; }
      if (state.notificationTimer) { clearInterval(state.notificationTimer); state.notificationTimer = null; }
    }
  }

  // ============ PRESET CARD ============
  // Placeholder cards shown while presets load (same shape as the real card, so nothing jumps).
  function presetSkeletonHtml(n = 8) {
    const one = `<div class="preset-card compact skel-card" aria-hidden="true"><div class="skel-thumb skeleton"></div><div class="skel-body"><div class="skel-line w-70 skeleton"></div><div class="skel-line w-45 skeleton"></div><div class="skel-row"><span class="skel-pill skeleton"></span><span class="skel-pill skeleton"></span><span class="skel-pill skeleton"></span></div></div></div>`;
    return `<div class="sr-only" role="status">Loading presets…</div>` + one.repeat(n);
  }
  function presetCard(p) {
    const image = imgTag(p.previewImage, `${p.name} preset preview`, 'preset-preview-img', 480);
    const likes = Number(p.likesCount || (p.likes || []).length);
    const rating = Number(p.avgRating || 0).toFixed(1);
    const downloads = Number(p.downloads || 0);
    const views = Number(p.views || 0);
    const shares = Number(p.shares || 0);
    return `
      <article class="preset-card compact" data-preset-card="${esc(p.id)}">
        <label class="select-preset" title="Select preset">
          <input type="checkbox" data-action="select-preset" data-id="${esc(p.id)}" ${state.selected.has(String(p.id)) ? 'checked' : ''} aria-label="Select ${esc(p.name)}">
          <span></span>
        </label>
        <div class="thumb" data-action="view-preset" data-id="${esc(p.id)}" role="button" tabindex="0" aria-label="Preview ${esc(p.name)}">
          ${image}
          <span class="thumb-price ${Number(p.price || 0) === 0 ? 'free' : ''}">${money(p.price)}</span>
        </div>
        <div class="info">
          <h3>${esc(p.name)}${p.boosted ? ' <span class="boost-chip" title="Boosted">⚡</span>' : ''}</h3>
          <button class="author-link" data-action="profile" data-id="${esc(p.authorId || '')}">${esc(p.author || 'Creator')}</button>
          <div class="preset-stats" aria-label="Preset statistics"><span title="Rating">⭐ ${rating}</span><span title="Downloads">↓ ${downloads}</span><span title="Views">👁 ${views}</span></div>
          <div class="card-actions">
            <button class="icon-action" data-action="like" data-id="${esc(p.id)}" title="Like" aria-label="Like">♥ ${likes}</button>
            <button class="icon-action" data-action="share" data-id="${esc(p.id)}" title="Share" aria-label="Share"><i class="fas fa-share-nodes"></i></button>
            <button class="icon-action" data-save-preset="${esc(p.id)}" title="Save to collection" aria-label="Save to collection"><i class="far fa-bookmark"></i></button>
            <button class="btn btn-primary btn-sm" data-action="view-preset" data-id="${esc(p.id)}">Open</button>
          </div>
        </div>
      </article>`;
  }

  function renderPresetGrid(data) {
    const grid = $('#presetGrid');
    const ads = adsFor('presets');
    const cards = [];
    state.presets.forEach((p, i) => {
      cards.push(presetCard(p));
      if (ads.length && (i + 1) % 6 === 0) cards.push(adCardHtml(ads[((i + 1) / 6 - 1) % ads.length]));
    });
    if (grid) grid.innerHTML = state.presets.length
      ? cards.join('')
      : `<div class="empty-state"><i class="fas fa-box-open"></i><h3>No presets found</h3><p>Try another search or upload the first preset.</p></div>`;
    const title = $('#listTitle');
    if (title) title.textContent = state.query ? `Search: ${state.query}` : 'सभी Presets';
    if ($('#statPresets')) $('#statPresets').textContent = data.total || 0;
    if ($('#statFree')) $('#statFree').textContent = state.presets.filter(p => Number(p.price || 0) === 0).length;
  }

  function featuredCard(p) {
    return `<article class="featured-card"><a class="featured-image" href="${presetUrl(p)}"><img src="${esc(thumbUrl(p.previewImage, 480))}" alt="${esc(p.name)} preview" loading="lazy" decoding="async" data-ph-img="fallback" data-fallback="${fallbackPreview}"></a><div class="featured-body"><div class="featured-top"><span class="tag">${esc(p.category || 'General')}</span><span class="price ${Number(p.price||0)===0?'free':''}">${money(p.price)}</span></div><h3>${esc(p.name)}</h3><button class="author-link" data-action="profile" data-id="${esc(p.authorId||'')}">By ${esc(p.author||'Creator')}</button><p>${esc(p.description || 'Lightroom preset')}</p><div class="featured-stats"><span>★ ${Number(p.avgRating||0).toFixed(1)}</span><span>👁 ${p.views||0}</span><span>♥ ${p.likesCount||0}</span><span>💬 ${p.commentsCount||0}</span><span>↗ ${p.shares||0}</span><span>↓ ${p.downloads||0}</span></div><div class="card-actions"><button class="btn btn-primary btn-sm" data-action="view-preset" data-id="${esc(p.id)}">View details</button><button class="icon-action" data-action="share" data-id="${esc(p.id)}" title="Share"><i class="fas fa-share-nodes"></i></button></div></div></article>`;
  }
  function updateHeroFeatured(p) {
    const img=$('#heroFeaturedImage'), link=$('#heroFeaturedLink'), badge=$('#heroFeaturedBadge');
    if(!img || !p) return;
    img.loading='eager';
    img.fetchPriority='high';
    img.decoding='async';
    img.removeAttribute('srcset'); img.removeAttribute('sizes');
    img.src=thumbUrl(p.previewImage, 800);
    img.alt=`${p.name || 'Featured'} Lightroom preset preview`;
    img.onerror=()=>{ img.onerror=null; img.src=fallbackPreview; };
    if(link) link.href=presetUrl(p);
    if(badge) badge.innerHTML=`<i class="fas fa-star" aria-hidden="true"></i> ${esc(p.name || 'Top featured preset')}`;
  }

  async function loadFeatured(force=false) {
    const box=$('#featuredGrid'); if(!box) return;
    const cached=!force ? cacheGet('featured') : null;
    if(cached){ state.featured=cached; box.innerHTML=featuredWithAds(cached); updateHeroFeatured(cached[0]); }
    try {
      const data=await api('/presets/featured?limit=8');
      state.featured=data||[]; cacheSet('featured',state.featured);
      box.innerHTML=featuredWithAds(state.featured) || '<div class="empty-state">No featured presets yet.</div>';
      updateHeroFeatured(state.featured[0]);
    } catch(_){
      if(!cached) box.innerHTML='<div class="empty-state">Featured presets will appear here.</div>';
      if(cached?.[0]) updateHeroFeatured(cached[0]);
    }
  }

  // Ads carry a placement (all, featured, presets or text). Older ads have none and show everywhere, as before.
  function adsFor(section) {
    return (state.ads || []).filter(a => !a.placement || a.placement === 'all' || a.placement === section);
  }

  // Featured ad card: built from the same classes as featuredCard, so it gets the same width, height, radius, margin and padding.
  function adFeaturedCardHtml(a) {
    const link = /^https?:\/\//i.test(a.linkUrl || '') ? a.linkUrl : '';
    const title = a.title || a.productName || 'Sponsored';
    const id = esc(a.id || '');
    const price = Number(a.salePrice || 0);
    const discount = Number(a.discountPercent || 0);
    const offer = discount > 0 ? `${discount}% OFF` : (price > 0 ? money(price) : 'Featured');
    return `<article class="featured-card ad-card" aria-label="Sponsored: ${esc(title)}"><div class="featured-image" data-ad-open="${esc(link)}" data-ad-id="${id}" role="button" tabindex="0" aria-label="Open ${esc(title)}">${a.imageUrl ? imgTag(a.imageUrl, title, '', 480) : ''}</div><div class="featured-body"><div class="featured-top"><span class="tag ad-tag">Sponsored</span></div><h3>${esc(title)}</h3><p>${esc(a.description || '')}</p><div class="featured-stats"><span>${offer}</span></div><div class="card-actions"><button class="btn btn-primary btn-sm" data-ad-open="${esc(link)}" data-ad-id="${id}">${esc(a.ctaText || 'Open')}</button></div></div></article>`;
  }

  // Shayari ad card: text only, built from the same classes as a shayari card (text-card).
  function adTextCardHtml(a) {
    const link = /^https?:\/\//i.test(a.linkUrl || '') ? a.linkUrl : '';
    const title = a.title || a.productName || 'Sponsored';
    const id = esc(a.id || '');
    return `<article class="text-card ad-card" aria-label="Sponsored: ${esc(title)}"><div class="text-card-top"><span class="text-cat ad-tag">Sponsored</span></div><h3 class="text-title">${esc(title)}</h3><p class="text-body">${esc(a.description || '')}</p><div class="text-actions"><button class="tx-btn" data-ad-open="${esc(link)}" data-ad-id="${id}"><span>${esc(a.ctaText || 'Open')}</span></button></div></article>`;
  }

  // Featured grid: the sponsored card sits after the 4th preset (or at the end when there are fewer than 4).
  function featuredWithAds(list) {
    if (!list || !list.length) return '';
    const out = list.map(featuredCard);
    const ads = adsFor('featured');
    if (ads.length) out.splice(Math.min(3, out.length), 0, adFeaturedCardHtml(ads[0]));
    return out.join('');
  }

  function adCardHtml(a) {
    const price = Number(a.salePrice || 0);
    const original = Number(a.originalPrice || 0);
    const discount = Number(a.discountPercent || 0);
    const link = /^https?:\/\//i.test(a.linkUrl || '') ? a.linkUrl : '';
    const title = a.title || a.productName || 'Sponsored';
    return `
      <article class="preset-card compact ad-card" aria-label="Sponsored: ${esc(title)}">
        <div class="thumb" data-ad-open="${esc(link)}" data-ad-id="${esc(a.id || '')}" role="button" tabindex="0" aria-label="Open ${esc(title)}">
          ${imgTag(a.imageUrl, title, 'preset-preview-img')}
          <span class="thumb-price ad-tag">Sponsored</span>
        </div>
        <div class="info">
          <h3>${esc(title)}</h3>
          <button class="author-link" data-ad-open="${esc(link)}" data-ad-id="${esc(a.id || '')}">${esc(a.badge || 'Sponsored')}</button>
          <div class="preset-stats" aria-label="Offer">
            <span>${discount > 0 ? `${discount}% OFF` : (price > 0 ? money(price) : 'Featured')}</span>
            ${original > price && original > 0 ? `<span>was ${money(original)}</span>` : ''}
          </div>
          <div class="card-actions">
            <button class="btn btn-primary btn-sm" data-ad-open="${esc(link)}" data-ad-id="${esc(a.id || '')}">${esc(a.ctaText || 'Open')}</button>
          </div>
        </div>
      </article>`;
  }

  // Ads come from /api/ads/feed and are placed between presets (after every 6th preset).
  async function loadAdFeed() {
    try { const r = await api('/ads/feed'); state.ads = r.ads || []; }
    catch (_) { state.ads = []; }
    if (state.presets && state.presets.length) renderPresetGrid();
    // Redraw the featured grid so its sponsored card appears, and let the shayari section know ads are ready.
    const fbox = $('#featuredGrid');
    if (fbox && state.featured && state.featured.length) fbox.innerHTML = featuredWithAds(state.featured);
    document.dispatchEvent(new CustomEvent('ph:ads-ready'));
  }

  // ============ LOAD PRESETS ============
  async function loadPresets(reset = true, force = false) {
    if (reset) state.page = 1;
    const cacheKey = `presets:${state.page}:${state.sort}:${state.price}:${state.category}:${state.query}`;
    const cached = !force && reset ? cacheGet(cacheKey) : null;
    if (cached) {
      state.presets = cached.presets || [];
      state.totalPages = cached.totalPages || 1;
      renderPresetGrid(cached);
    }
    const params = new URLSearchParams({ page: state.page, limit: 24, sort: state.sort });
    if (state.query) params.set('q', state.query);
    if (state.price) params.set('price', state.price);
    if (state.category) params.set('category', state.category);
    const grid = $('#presetGrid');
    if (grid && reset && !cached) { grid.setAttribute('aria-busy','true'); grid.innerHTML = presetSkeletonHtml(8); }
    try {
      const data = await api(`/presets?${params.toString()}`);
      state.presets = reset ? data.presets : [...state.presets, ...data.presets];
      grid?.removeAttribute('aria-busy');
      state.totalPages = data.totalPages || 1;
      cacheSet(cacheKey, { ...data, presets: state.presets });
      renderPresetGrid(data);
    } catch (e) {
      const catalog = cacheGet('offline-catalog');
      if (catalog?.presets?.length && !state.query && !state.category && ['top', 'newest'].includes(state.sort)) {
        const start = (state.page - 1) * 24;
        const slice = catalog.presets.slice(start, start + 24);
        const offlineData = { presets: slice, total: catalog.total, page: state.page, totalPages: Math.ceil(catalog.total / 24), limit: 24 };
        state.presets = state.page === 1 ? slice : [...state.presets, ...slice];
        state.totalPages = offlineData.totalPages;
        renderPresetGrid(offlineData);
        setNetworkState(false, 'Offline — showing saved preset catalog');
        return;
      }
      if (grid) grid.innerHTML = `<div class="empty-state"><h3>Could not load presets</h3><p>${esc(e.message)}</p><button class="btn btn-primary" data-action="retry">Retry</button></div>`;
    }
  }

  async function loadCategories(force = false) {
    const cached = !force ? cacheGet('categories') : null;
    if (cached) { state.categories=cached; const el=$('#categories'); if(el) el.innerHTML=cached.length ? cached.map(([name,count])=>`<button class="category-card" data-action="category" data-category="${esc(name)}"><div class="icon">✦</div><div class="name">${esc(name)}</div><div class="count">${count} presets</div></button>`).join('') : '<p>No categories yet.</p>'; }
    try {
      const cats = await api('/presets/categories');
      state.categories = cats;
      cacheSet('categories', cats);
      const el = $('#categories');
      if (el) el.innerHTML = cats.length
        ? cats.map(([name, count]) => `
            <button class="category-card" data-action="category" data-category="${esc(name)}">
              <div class="icon">✦</div><div class="name">${esc(name)}</div><div class="count">${count} presets</div>
            </button>`).join('')
        : '<p>No categories yet.</p>';
    } catch (_) {}
  }

  async function prefetchOfflineCatalog() {
    if (!navigator.onLine) return;
    try {
      const first = await fetch(`${API}/presets?page=1&limit=24&sort=newest`).then(r => { if (!r.ok) throw new Error('catalog'); return r.json(); });
      cacheSet('api:GET:/presets?page=1&limit=24&sort=newest', first);
      const totalPages = Math.min(Number(first.totalPages || 1), 10);
      const all = [...(first.presets || [])];
      for (let page = 2; page <= totalPages; page++) {
        const data = await fetch(`${API}/presets?page=${page}&limit=24&sort=newest`).then(r => r.ok ? r.json() : null).catch(() => null);
        if (!data) break;
        cacheSet(`api:GET:/presets?page=${page}&limit=24&sort=newest`, data);
        cacheSet(`presets:${page}:newest:::`, data);
        all.push(...(data.presets || []));
      }
      cacheSet('offline-catalog', { updatedAt: Date.now(), total: all.length, presets: all });
      if (navigator.serviceWorker?.controller) navigator.serviceWorker.controller.postMessage({ type: 'CACHE_IMAGES', urls: all.slice(0, 300).map(x => x.previewImage).filter(Boolean) });
    } catch (_) {}
  }

  function creatorCard(u) {
    const name = u.name || u.username || 'Creator';
    const avatar = u.avatar ? imgTag(u.avatar, `${name} profile photo`, 'creator-avatar-img', 320) : `<span class="creator-avatar-fallback">${esc(name.charAt(0).toUpperCase())}</span>`;
    const own = state.user && String(state.user.id) === String(u.id);
    return `<article class="creator-card" data-creator-id="${esc(u.id)}">
      <button class="creator-main" data-action="profile" data-id="${esc(u.id)}" aria-label="Open ${esc(name)} profile">
        <span class="creator-avatar">${avatar}</span>
        <span class="creator-identity"><b>${esc(name)}</b><small>@${esc(u.username || 'creator')}</small></span>
        <span class="creator-badge"><i class="fas fa-check"></i> Creator</span>${u.distanceKm != null ? `<span class="creator-distance"><i class="fas fa-location-dot"></i> ${Number(u.distanceKm).toFixed(1)} km away</span>` : ''}
        <span class="creator-stats"><span>${Number(u.presetCount||0)} presets</span><span>${Number(u.totalDownloads||0)} downloads</span><span>${Number(u.followers||0)} followers</span></span>
      </button>
      <button class="creator-menu-btn" data-action="creator-menu" data-id="${esc(u.id)}" aria-label="More options for ${esc(name)}" title="More options"><i class="fas fa-ellipsis"></i></button>
    </article>`;
  }

  function savedCreatorLocation() {
    try { const x = JSON.parse(localStorage.getItem('ph:creator-location') || 'null'); if (x && Number.isFinite(x.lat) && Number.isFinite(x.lng) && Date.now() - Number(x.t || 0) < 30*24*60*60*1000) return x; } catch (_) {}
    return null;
  }
  async function loadCreators(force = false) {
    const cached = !force ? cacheGet('creators') : null;
    if (cached) { state.creators = cached; const el = $('#creators'); if (el) el.innerHTML = (cached || []).map(creatorCard).join(''); }
    try {
      const loc = state.creatorLocation || savedCreatorLocation();
      const qs = loc ? `?lat=${encodeURIComponent(loc.lat)}&lng=${encodeURIComponent(loc.lng)}` : '';
      const creators = await api(`/users/top${qs}`);
      state.creators = creators; cacheSet('creators', creators);
      const el = $('#creators'); if (el) el.innerHTML = (creators || []).map(creatorCard).join('');
      const hint = $('#creatorLocationHint'); if (hint) hint.textContent = loc ? 'Nearest profiles first · then highest reach' : 'Highest reach first · tap the location button for nearby profiles';
    } catch (_) {}
  }
  function enableNearbyCreators() {
    if (!navigator.geolocation) return toast('Location is not supported by this browser.', 'info');
    const hint = $('#creatorLocationHint'); if (hint) hint.textContent = 'Finding creators near you…';
    navigator.geolocation.getCurrentPosition(async pos => {
      const loc = { lat:Number(pos.coords.latitude), lng:Number(pos.coords.longitude), t:Date.now() }; state.creatorLocation = loc;
      try { localStorage.setItem('ph:creator-location', JSON.stringify(loc)); } catch (_) {}
      if (state.user) api('/users/me/location',{method:'POST',body:JSON.stringify({lat:loc.lat,lng:loc.lng})}).catch(()=>{});
      await loadCreators(true); toast('Nearby creator suggestions updated');
    }, err => { if (hint) hint.textContent='Highest reach first · location access was not granted'; toast(err.code===1?'Location permission was denied.':'Could not get your location.','info'); }, {enableHighAccuracy:false,timeout:8000,maximumAge:10*60*1000});
  }
  function scrollCreators(direction) { const el=$('#creators'); if(el) el.scrollBy({left:direction*Math.max(240,el.clientWidth*.78),behavior:'smooth'}); }

  // ============ SHOW PRESET MODAL ============
  async function showPreset(id, routeRequest = null) {
    try {
      const p = await api(`/presets/${encodeURIComponent(id)}`);
      state.currentPreset = p;
      const [reviewsResult, commentsResult] = await Promise.allSettled([
        api(`/reviews/${encodeURIComponent(id)}`),
        api(`/comments/${encodeURIComponent(id)}`)
      ]);
      const reviews = reviewsResult.status === 'fulfilled' ? reviewsResult.value : [];
      const comments = commentsResult.status === 'fulfilled' ? commentsResult.value : [];
      if (routeRequest !== null && routeRequest !== state.routeRequestId) return;
      if (routeDetails()?.type === 'preset' && routeDetails()?.id === String(p.id)) {
        history.replaceState(history.state, '', `${presetUrl(p)}${location.search}${location.hash}`);
      }
      
      const image = p.beforeImage && p.previewImage
        ? `<div class="ba"><img src="${esc(p.previewImage)}" alt="${esc(p.name)} after preset"><img class="ba-before" src="${esc(p.beforeImage)}" alt="${esc(p.name)} before preset"><span class="ba-tag ba-left">Before</span><span class="ba-tag ba-right">After</span><span class="ba-line"></span><input class="ba-range" type="range" min="0" max="100" value="50" aria-label="Compare before and after"></div>`
        : `<div class="preview-frame">${imgTag(p.previewImage, `${p.name} preset preview`, 'preset-detail-image')}<div class="preview-badge"><i class="fas fa-image"></i> Preview</div></div>`;
      
      // नया AdSense कोड मोडल के अंदर (डाउनलोड बटन के नीचे)
      const adsense = window.PresetHubAdsConfig || {};
      const adCode = adsense.client && adsense.presetDetailSlot ? `
        <div class="modal-ad-container" style="margin: 15px 0; text-align: center; min-height: 100px;">
          <ins class="adsbygoogle"
               style="display:block"
               data-ad-format="fluid"
               data-ad-layout-key="-gw-3+1f-3d+2z"
               data-ad-client="${esc(adsense.client)}"
               data-ad-slot="${esc(adsense.presetDetailSlot)}"></ins>
        </div>
      ` : '';

      openModal(`
        <div class="modal-grid">
          <div class="modal-preview">${image}</div>
          <div class="modal-details">
            <span class="tag">${esc(p.category || 'General')}</span>
            <h2>${esc(p.name)}</h2>
            <button class="author-link" data-action="profile" data-id="${esc(p.authorId || '')}">by ${esc(p.author || 'Creator')}</button>
            <p class="desc">${esc(p.description || 'No description yet.')}</p>
            <div class="price-lg ${Number(p.price || 0) === 0 ? 'free' : ''}">${money(p.price)}</div>
            <div class="meta-list">
              <span><i class="fas fa-star"></i>${Number(p.avgRating || 0).toFixed(1)}</span>
              <span><i class="fas fa-download"></i>${p.downloads || 0}</span>
              <span><i class="fas fa-eye"></i>${p.views || 0}</span>
              <span><i class="fas fa-heart"></i>${Number(p.likesCount || 0)}</span>
              <span><i class="fas fa-share-nodes"></i>${p.shares || 0}</span>
            </div>
            <div class="actions">
              <button class="btn btn-primary" data-action="download" data-id="${esc(p.id)}"><i class="fas fa-download"></i> ${Number(p.price || 0) > 0 ? 'Purchase / Download' : 'Free Download'}</button>
              <button class="btn btn-outline" data-action="wishlist" data-id="${esc(p.id)}"><i class="far fa-heart"></i> Wishlist</button>
              <button class="btn btn-outline" data-action="share" data-id="${esc(p.id)}"><i class="fas fa-share-nodes"></i> Share</button>
              <a class="btn btn-outline" href="${presetUrl(p)}">SEO Page</a>
            </div>
            
            <!-- यहाँ विज्ञापन जोड़ा गया है -->
            ${adCode}
            
            <div class="review-box">
              <h3>Reviews</h3>
              ${(reviews || []).slice(-5).reverse().map(r => `<div class="review"><b>${esc(r.userName)}</b> · ${'★'.repeat(Number(r.rating) || 0)}<p>${esc(r.comment)}</p></div>`).join('') || '<p>No reviews yet.</p>'}
              ${state.user ? `<form id="reviewForm" data-preset="${esc(p.id)}"><select name="rating" required><option value="">Rating</option>${[1, 2, 3, 4, 5].map(n => `<option>${n}</option>`).join('')}</select><input name="comment" maxlength="500" placeholder="Write a review…" required><button class="btn btn-primary btn-sm">Post review</button></form>` : ''}
            </div>
            <div class="comment-box">
              <h3>Comments</h3>
              ${comments.length ? comments.map(c => `<div class="comment"><button class="comment-user" data-action="profile" data-id="${esc(c.userId)}"><b>${esc(c.userName)}</b></button><small>${new Date(c.createdAt).toLocaleString()}</small><p>${esc(c.text)}</p><button class="text-button" data-action="comment-like" data-preset="${esc(p.id)}" data-comment="${esc(c.id)}">♥ ${c.likes || 0}</button> <button class="text-button" data-action="reply-comment" data-comment="${esc(c.id)}">Reply</button></div>`).join('') : '<p>No comments yet.</p>'}
              ${state.user ? `<form id="commentForm" data-preset="${esc(p.id)}"><input type="hidden" name="parentId" value=""><textarea name="text" maxlength="500" placeholder="Write a comment…" required></textarea><small id="replyingTo" class="muted"></small><button class="btn btn-primary btn-sm">Comment</button></form>` : ''}
            </div>
          </div>
        </div>`);
        
      // मोडल खुलने के बाद विज्ञापन को रीफ्रेश/लोड करें
      setTimeout(() => {
        if (document.querySelector('.modal-ad-container ins.adsbygoogle:not([data-adsbygoogle-status])')) {
          try { (adsbygoogle = window.adsbygoogle || []).push({}); } catch(e) {}
        }
      }, 500);

      try { await api(`/presets/${encodeURIComponent(id)}/view`, { method: 'POST' }); } catch (_) {}
    } catch (e) { toast(e.message, 'error'); }
  }

  function routeDetails() {
    const preset = location.pathname.match(/^\/preset\/([a-f0-9]{24})(?:\/[^/]*)?\/?$/i);
    if (preset) return { type: 'preset', id: preset[1] };
    const profile = location.pathname.match(/^\/profile\/([a-f0-9]{24})(?:\/[^/]*)?\/?$/i);
    return profile ? { type: 'profile', id: profile[1] } : null;
  }

  function renderRoute(route) {
    const requestId = state.routeRequestId = (state.routeRequestId || 0) + 1;
    if (route.type === 'preset') showPreset(route.id, requestId);
    else if (route.type === 'profile') showProfile(route.id, requestId);
  }

  function openRoute(route, { push = true, scroll = true } = {}) {
    if (push) {
      history.replaceState({ ...(history.state || {}), phApp: true, scrollY: window.scrollY }, '', location.href);
      const path = route.type === 'preset'
        ? `/preset/${encodeURIComponent(route.id)}/${slug(route.slug || 'preset')}/`
        : `/profile/${encodeURIComponent(route.id)}/${slug(route.slug || 'creator')}/`;
      history.pushState({ phApp: true, phAppRoute: true, scrollY: 0 }, '', `${path}${route.search || ''}${route.hash || ''}`);
    }
    if (scroll) window.scrollTo(0, 0);
    renderRoute(route);
  }

  function syncRouteFromLocation() {
    const route = routeDetails();
    if (route) renderRoute(route);
    else if (history.state?.phApp) {
      state.routeRequestId = (state.routeRequestId || 0) + 1;
      closeModal();
      state.currentPreset = null;
    } else {
      return;
    }
    const y = Number(history.state?.scrollY || 0);
    requestAnimationFrame(() => window.scrollTo(0, y));
  }

  window.addEventListener('popstate', syncRouteFromLocation);

  // ============ DOWNLOAD (SECURE MONGODB STORAGE) ============
  function downloadOverlay(name='Preset') {
    const old = document.getElementById('downloadProgress'); if (old) old.remove();
    const el = document.createElement('div'); el.id='downloadProgress'; el.innerHTML=`<div class="download-progress-card"><div class="download-spinner"><i class="fas fa-download"></i></div><div><strong>Preparing download</strong><span>${esc(name)}</span><div class="progress-line"><i></i></div></div></div>`; document.body.appendChild(el);
    return el;
  }
  async function notifyDownload(name, url) {
    toast(`Download ready: ${name}`);
    if ('Notification' in window) {
      try { if (Notification.permission === 'default') await Notification.requestPermission(); if (Notification.permission === 'granted') new Notification('PresetHub download complete', { body: name, icon:'/assets/icons/icon-192.png', data:url }); } catch (_) {}
    }
  }
  async function downloadPreset(id, options = {}) {
    const skipPayment = Boolean(options.skipPayment);
    let progress;
    try {
      const p = state.currentPreset?.id === id ? state.currentPreset : await api(`/presets/${id}`);
      progress = downloadOverlay(p.name);
      if (Number(p.price || 0) > 0 && !skipPayment) {
        if (!requireAuth()) return;
        if (p.authorId !== state.user.id) return startPayment(p);
      }
      const r = await api(`/presets/${encodeURIComponent(id)}/download`, { method: 'POST' });
      if (!r.downloadUrl) throw new Error('Download file unavailable');
      const a = document.createElement('a'); a.href = r.downloadUrl; a.download = r.originalName || `${slug(p.name)}.xmp`; a.target='_blank'; a.rel='noopener'; document.body.appendChild(a); a.click(); a.remove();
      await notifyDownload(p.name, r.downloadUrl);
    } catch (e) { toast(e.message, 'error'); }
    finally { setTimeout(()=>progress?.remove(), 650); }
  }

  // ============ PAYMENT (gateway chosen by the server) ============
  let paymentStartInFlight = false;
  // Checkout details step: mobile number (if the server does not have one yet) and an optional coupon.
  // Resolves to { phone, couponCode } or null if the user closes the dialog.
  function askCheckoutDetails({ needPhone, couponKind, presetId, plan }) {
    return new Promise(resolve => {
      openModal(`<div class="pro-modal">
        <div class="pro-hero"><span class="pro-crown"><i class="fas fa-lock"></i></span><h2>Secure checkout</h2><p>${needPhone ? 'Payment ke liye 10-digit mobile number chahiye (profile mein save hoga).' : 'Coupon hai to yahan daalein.'}</p></div>
        ${needPhone ? '<input id="cfPhone" class="feat-input" inputmode="numeric" maxlength="12" autocomplete="tel" placeholder="Mobile number" aria-label="Mobile number" style="width:100%;margin:8px 0">' : ''}
        ${couponKind ? `<div class="feat-row" style="margin:8px 0"><input id="cfCoupon" class="feat-input" maxlength="32" placeholder="Coupon code (optional)" aria-label="Coupon code" autocapitalize="characters" style="flex:1"><button class="btn btn-outline btn-sm" id="cfCouponApply" type="button">Apply</button></div><p id="cfCouponMsg" class="pro-note" role="status"></p>` : ''}
        <p class="pay-terms" style="font-size:.78rem;opacity:.8;margin:10px 0 6px">One-time payment in INR (taxes included). Nothing renews automatically, so there is nothing to cancel. See our <a href="/refund-policy.html">Refund &amp; Cancellation Policy</a>.</p>
        <button class="btn btn-primary pro-buy" id="cfGo" type="button">Continue to payment</button></div>`);
      let applied = '';
      const watch = setInterval(() => { if (!$('#cfGo')) { clearInterval(watch); resolve(null); } }, 400);
      const msg = (text, ok) => { const el = $('#cfCouponMsg'); if (el) { el.textContent = text; el.style.color = ok ? 'var(--tick-green)' : '#b3261e'; } };
      $('#cfCouponApply')?.addEventListener('click', async () => {
        const code = String($('#cfCoupon').value || '').trim().toUpperCase();
        if (!code) { applied = ''; msg('', true); return; }
        try {
          const r = await api('/payments/razorpay/coupon/check', { method: 'POST', body: JSON.stringify({ couponCode: code, kind: couponKind, presetId, plan }) });
          applied = code;
          msg(`✓ ${code} applied: ₹${r.listRupees} → ₹${r.finalRupees} (you save ₹${r.discountRupees})`, true);
        } catch (e) { applied = ''; msg(e.message || 'Invalid coupon', false); }
      });
      $('#cfGo').addEventListener('click', async () => {
        const code = couponKind ? String($('#cfCoupon')?.value || '').trim().toUpperCase() : '';
        if (code && code !== applied) {
          try {
            await api('/payments/razorpay/coupon/check', { method: 'POST', body: JSON.stringify({ couponCode: code, kind: couponKind, presetId, plan }) });
            applied = code;
          } catch (e) { msg(e.message || 'Invalid coupon', false); return; }
        }
        let phone = '';
        if (needPhone) {
          phone = String($('#cfPhone')?.value || '').replace(/\D/g, '').slice(-10);
          if (!/^[6-9]\d{9}$/.test(phone)) { toast('Enter a valid 10-digit Indian mobile number', 'error'); return; }
        }
        clearInterval(watch); closeModal(); resolve({ phone, couponCode: applied });
      });
      $('#cfPhone')?.focus();
    });
  }

  // One checkout entry point for presets, Pro plans and tips. Provider comes from the server.
  // Shows a spinner in the modal while the payment order is created and the checkout opens.
  function showCheckoutBusy(title) {
    openModal(`<div class="pro-modal cf-busy" role="status" aria-live="polite">
      <span class="cf-spin" aria-hidden="true"></span>
      <h2>${esc(title)}</h2>
      <p class="pro-note">Kripya intezaar karein. Page band na karein.</p></div>`);
  }
  async function openRazorpayCheckout(endpoint, body) {
    const path = endpoint;
    const couponKind = endpoint.includes('create-order') ? 'preset' : (endpoint.includes('subscribe') && body?.plan !== 'trial' ? 'subscription' : '');
    const needPhone = body?.plan === 'trial' && !state.user?.phone;
    const payload = { ...(body || {}) };
    if (couponKind || needPhone) {
      const details = await askCheckoutDetails({ needPhone, couponKind, presetId: body?.presetId, plan: body?.plan });
      if (!details) throw new Error('Payment cancelled.');
      if (details.couponCode) payload.couponCode = details.couponCode;
      if (details.phone) payload.customerPhone = details.phone;
    }
    const order = await api(path, { method: 'POST', body: JSON.stringify(payload) });
    await loadRazorpaySdk();
    return new Promise((resolve, reject) => {
      const rzp = new window.Razorpay({
        key: order.keyId, amount: order.amountPaise, currency: order.currency || 'INR', order_id: order.razorpayOrderId,
        name: order.name || 'PresetHub', description: order.description || '', prefill: order.prefill || {}, theme: { color: '#7c5cff' },
        handler: async (resp) => {
          try {
            const r = await api('/payments/razorpay/verify', { method: 'POST', body: JSON.stringify(resp) });
            toast(r.status === 'paid' ? 'Payment successful!' : 'Payment received. Updating your account…', r.status === 'paid' ? 'success' : 'info');
            resolve(r);
            if (r.status === 'paid' && r.kind === 'preset' && r.presetId) setTimeout(() => downloadPreset(r.presetId, { skipPayment: true }), 600);
            else setTimeout(() => window.location.reload(), 1200);
          } catch (e) { toast(e.message || 'Payment verification failed.', 'error'); reject(e); }
        },
        modal: { ondismiss: () => reject(new Error('Payment cancelled.')) }
      });
      rzp.on('payment.failed', resp => toast(resp?.error?.description || 'Payment failed. Please try again.', 'error'));
      rzp.open();
    });
  }
  function loadRazorpaySdk() {
    if (window.Razorpay) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://checkout.razorpay.com/v1/checkout.js'; s.async = true;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error('Secure checkout did not load. Please try again.'));
      document.head.appendChild(s);
    });
  }
  let checkoutBusy = false;
  async function openCheckout(endpoint, body) {
    if (checkoutBusy) throw new Error('A payment is already open.');
    checkoutBusy = true;
    try { return await openRazorpayCheckout(endpoint, body); }
    finally { checkoutBusy = false; }
  }
  async function startPayment(p) {
    if (!requireAuth()) return;
    return openCheckout('/payments/razorpay/create-order', { presetId: p.id });
  }

  // ============ PRO SUBSCRIPTION ============
  async function showProModal() {
    if (!requireAuth()) return;
    try {
      const [cfg, sub] = await Promise.all([api('/payments/plans'), api('/payments/subscription').catch(() => ({}))]);
      const plans = cfg.plans || [];
      const active = sub.isPro ? `<div class="pro-active"><i class="fas fa-crown"></i> Pro active until <b>${new Date(sub.expiry).toLocaleDateString()}</b>. Buying again extends your time.</div>` : '';
      openModal(`<div class="pro-modal">
        <div class="pro-hero"><span class="pro-crown"><i class="fas fa-crown"></i></span><span class="eyebrow">PRESETHUB PRO</span><h2>Go Pro — no ads, more power</h2><p>Support creators and enjoy PresetHub without interruptions.</p></div>
        ${active}
        <ul class="pro-features">${(cfg.features || []).map(f => `<li><i class="fas fa-check"></i> ${esc(f)}</li>`).join('')}</ul>
        <div class="pro-plans" role="radiogroup" aria-label="Choose a plan">${plans.map((pl, i) => `<label class="pro-plan ${pl.id === 'yearly' ? 'selected' : ''}"><input type="radio" name="proPlan" value="${esc(pl.id)}" ${pl.id === 'yearly' ? 'checked' : ''}><span class="pro-plan-name">${esc(pl.label)}</span><span class="pro-plan-price">₹${Number(pl.price).toFixed(0)}</span><small>${pl.days} days${pl.badge ? ` · <b>${esc(pl.badge)}</b>` : ''}</small></label>`).join('')}</div>
        <button class="btn btn-primary pro-buy" data-action="buy-pro" ${cfg.enabled ? '' : 'disabled'}><i class="fas fa-lock"></i> ${cfg.enabled ? 'Continue to secure payment' : 'Payments unavailable right now'}</button>
        <p class="pro-note">Secure checkout · UPI supported · Pro activates automatically after payment is verified.</p>
      </div>`);
      $$('input[name="proPlan"]').forEach(r => r.addEventListener('change', () => $$('.pro-plan').forEach(l => l.classList.toggle('selected', l.querySelector('input').checked))));
    } catch (e) { toast(e.message || 'Could not load Pro plans.', 'error'); }
  }
  function buyPro() {
    const plan = $('input[name="proPlan"]:checked')?.value;
    if (!plan) { toast('Choose a plan first.', 'error'); return; }
    return openCheckout('/payments/razorpay/subscribe', { plan });
  }


  // ============ WISHLIST / LIKE ============
  async function toggleWishlist(id) {
    if (!requireAuth()) return;
    try {
      const d = await api(`/users/me/wishlist/${id}`, { method: 'POST' });
      toast((d.wishlist || []).includes(id) ? 'Added to wishlist' : 'Removed from wishlist');
    } catch (e) { toast(e.message, 'error'); }
  }

  async function likePreset(id) {
    if (!requireAuth()) return;
    try {
      const d = await api(`/presets/${id}/like`, { method: 'POST' });
      toast(d.liked ? 'Liked' : 'Like removed');
      loadPresets(false);
    } catch (e) { toast(e.message, 'error'); }
  }

  // ============ SHARE (RICH MODAL) ============
  async function sharePreset(id) {
    try {
      const p = state.currentPreset?.id === id ? state.currentPreset : await api(`/presets/${id}`);
      const baseUrl = location.origin;
      const shareUrl = `${baseUrl}/preset/${encodeURIComponent(p.id)}/${slug(p.name)}/`;
      const shortUrl = await getOrCreateShortLink(p.id);
      const finalUrl = shortUrl || shareUrl;
      const shareText = `Check out "${p.name}" by ${p.author} on PresetHub!`;
      const encodedUrl = encodeURIComponent(finalUrl);
      const encodedText = encodeURIComponent(shareText);
      const encodedTitle = encodeURIComponent(`${p.name} — PresetHub`);
      const previewImg = assetUrl(p.previewImage);
      openModal(`
        <div class="share-panel">
          <div class="share-title"><div><span class="eyebrow">PresetHub</span><h2><i class="fas fa-share-nodes"></i> Share Preset</h2></div><button class="share-close" data-action="close" aria-label="Close"><i class="fas fa-xmark"></i></button></div>
          <div class="share-preview">${imgTag(p.previewImage, `${p.name} preview`, 'share-preview-image')}<div><h3>${esc(p.name)}</h3><p>by ${esc(p.author)} · ${money(p.price)}</p><small>${esc((p.description||'').slice(0,120))}</small></div></div>
          <div class="share-grid">
            <button class="share-btn whatsapp" data-share-platform="whatsapp" data-url="${encodedUrl}" data-text="${encodedText}"><i class="fab fa-whatsapp"></i><span>WhatsApp</span></button>
            <button class="share-btn telegram" data-share-platform="telegram" data-url="${encodedUrl}" data-text="${encodedText}"><i class="fab fa-telegram"></i><span>Telegram</span></button>
            <button class="share-btn facebook" data-share-platform="facebook" data-url="${encodedUrl}"><i class="fab fa-facebook"></i><span>Facebook</span></button>
            <button class="share-btn twitter" data-share-platform="twitter" data-url="${encodedUrl}" data-text="${encodedText}"><i class="fab fa-x-twitter"></i><span>X</span></button>
            <button class="share-btn linkedin" data-share-platform="linkedin" data-url="${encodedUrl}" data-title="${encodedTitle}"><i class="fab fa-linkedin"></i><span>LinkedIn</span></button>
            <button class="share-btn native" data-share-platform="native" data-url="${encodedUrl}" data-text="${encodedText}" data-title="${encodedTitle}"><i class="fas fa-share"></i><span>More</span></button>
          </div>
          <div class="share-link-box"><label>Short Link</label><div class="share-link-input"><input readonly value="${esc(finalUrl)}" aria-label="Preset share link"><button class="btn btn-primary btn-sm" data-share-copy="${esc(finalUrl)}">Copy</button></div></div>
          <div class="share-footer">
            <button class="btn btn-primary btn-sm" data-share-card="download" disabled><i class="fas fa-download"></i> Download QR Card</button>
            <button class="btn btn-outline btn-sm" data-share-card="qr" disabled><i class="fas fa-qrcode"></i> QR only</button>
            <button class="btn btn-outline btn-sm" data-share-card="share" hidden><i class="fas fa-share-from-square"></i> Share image</button>
            <button class="btn btn-outline btn-sm" data-share-copy="${esc(finalUrl)}"><i class="fas fa-link"></i> Copy Short Link</button>
          </div>
          <div class="share-qr share-card-box" id="shareCardBox"><div class="share-card-loading"><span class="spinner"></span><p>Preparing your QR card…</p></div></div>
        </div>`);
      renderShareCard(p, finalUrl);
      trackShare(p.id, 'open_menu');
    } catch (e) { toast(e.message, 'error'); }
  }

  async function getOrCreateShortLink(presetId) {
    try { const r = await api('/share/create', { method: 'POST', body: JSON.stringify({ presetId, platform: 'menu' }) }); return r.shortUrl; }
    catch (_) { return null; }
  }

  function trackShare(presetId, platform) {
    api(`/presets/${encodeURIComponent(presetId)}/share`, { method: 'POST', body: JSON.stringify({ platform }) }).catch(() => {});
  }

  function openSharePlatform(platform, url, text, title) {
    let link='';
    switch(platform){
      case 'whatsapp': link=`https://wa.me/?text=${text}%20${url}`; break;
      case 'telegram': link=`https://t.me/share/url?url=${url}&text=${text}`; break;
      case 'facebook': link=`https://www.facebook.com/sharer/sharer.php?u=${url}`; break;
      case 'twitter': link=`https://twitter.com/intent/tweet?text=${text}&url=${url}`; break;
      case 'linkedin': link=`https://www.linkedin.com/sharing/share-offsite/?url=${url}`; break;
      case 'native': if(navigator.share){navigator.share({title:decodeURIComponent(title||''),text:decodeURIComponent(text||''),url:decodeURIComponent(url||'')}).catch(()=>{});return true;} return false;
      default:return false;
    }
    if(link) window.open(link,'_blank','noopener,width=600,height=600');
    return true;
  }

  // ---- QR card: creator, followers, reviews, likes, views and a QR that opens the preset ----
  async function renderShareCard(p, finalUrl) {
    const box = $('#shareCardBox');
    if (!box) return;
    const qrUrl = finalUrl + (finalUrl.includes('?') ? '&' : '?') + 'src=qr'; // lets us count scans separately
    state.shareCard = { card: null, qr: null, name: p.name, url: finalUrl };
    try {
      if (!window.PresetHubShareCard || !window.PresetHubQR) throw new Error('QR tools are not loaded');
      let creator = { name: p.author, followers: 0, avatar: '' };
      try { if (p.authorId) { const u = await api(`/users/${encodeURIComponent(p.authorId)}`); creator = { name: u.name || u.username || p.author, followers: u.followers || 0, avatar: u.avatar || '' }; } } catch (_) {}
      const built = await window.PresetHubShareCard.build({ preset: p, creator, url: finalUrl, qrUrl, previewUrl: assetUrl(p.previewImage), avatarUrl: creator.avatar ? assetUrl(creator.avatar) : '' });
      if (!$('#shareCardBox')) return; // modal was closed while the card was drawing
      built.canvas.className = 'share-card-canvas';
      built.canvas.setAttribute('aria-label', `Share card with QR code for ${p.name}`);
      box.replaceChildren(built.canvas);
      const hint = document.createElement('p'); hint.className = 'share-card-hint'; hint.textContent = 'Scan the QR code to open this preset on PresetHub';
      box.appendChild(hint);
      state.shareCard.card = built;
      document.querySelectorAll('[data-share-card]').forEach(b => { b.disabled = false; });
      if (navigator.canShare && navigator.canShare({ files: [new File([''], 'x.png', { type: 'image/png' })] })) { const sb = document.querySelector('[data-share-card="share"]'); if (sb) sb.hidden = false; }
    } catch (e) {
      // Always give the visitor a working QR, even if the card could not be drawn.
      try {
        const qr = window.PresetHubQR.create(qrUrl, { ecc: 'Q' });
        const c = document.createElement('canvas'); c.width = c.height = 440; c.className = 'share-card-canvas small';
        window.PresetHubQR.drawToCanvas(c.getContext('2d'), qr, 0, 0, 440, { border: 2 });
        box.replaceChildren(c);
        const hint = document.createElement('p'); hint.className = 'share-card-hint'; hint.textContent = 'Scan the QR code to open this preset on PresetHub';
        box.appendChild(hint);
        state.shareCard.card = { canvas: c, toBlob: () => new Promise(r => c.toBlob(r, 'image/png')), filename: `presethub-${slug(p.name)}-qr.png` };
        document.querySelectorAll('[data-share-card="download"]').forEach(b => { b.disabled = false; });
      } catch (_) { box.innerHTML = '<p class="muted">The QR code could not be created. Please copy the short link instead.</p>'; }
    }
  }
  async function shareCardAction(kind) {
    const sc = state.shareCard;
    if (!sc || !sc.card) return toast('Please wait, the card is still loading', 'info');
    try {
      if (kind === 'download') { window.PresetHubShareCard.saveBlob(await sc.card.toBlob(), sc.card.filename); toast('QR card downloaded'); }
      else if (kind === 'qr') {
        const q = await window.PresetHubShareCard.buildQrOnly({ qrUrl: sc.url + (sc.url.includes('?') ? '&' : '?') + 'src=qr', label: sc.name });
        window.PresetHubShareCard.saveBlob(await q.toBlob(), q.filename); toast('QR code downloaded');
      } else if (kind === 'share') {
        const blob = await sc.card.toBlob();
        const file = new File([blob], sc.card.filename, { type: 'image/png' });
        if (navigator.canShare && navigator.canShare({ files: [file] })) await navigator.share({ files: [file], title: sc.name, text: `${sc.name} on PresetHub`, url: sc.url });
        else window.PresetHubShareCard.saveBlob(blob, sc.card.filename);
      }
    } catch (e) { if (e && e.name !== 'AbortError') toast('Could not create the image', 'error'); }
  }
  // ============ MY SHARE LINKS ============
  async function showMyShares() {
    if (!requireAuth()) return;
    try {
      const links = await api('/share/me/list');
      openModal(`
        <h2><i class="fas fa-link"></i> My Share Links</h2>
        ${links.length === 0
          ? '<p>You have not created any share links yet. Open a preset and click Share to create one.</p>'
          : `<div class="share-links-list">
              ${links.map(l => `
                <div class="share-link-item">
                  <div>
                    <a href="${esc(l.shortUrl)}" target="_blank" rel="noopener">${esc(l.shortUrl)}</a>
                    <small>${esc(l.platform)} · ${new Date(l.createdAt).toLocaleDateString()}</small>
                  </div>
                  <div class="share-link-stats">
                    <b>${l.clicks}</b><span>clicks</span>
                  </div>
                </div>
              `).join('')}
            </div>`}
      `);
    } catch (e) { toast(e.message, 'error'); }
  }

  // ============ SHARE STATS (For Creator) ============
  async function showShareStats(presetId) {
    if (!requireAuth()) return;
    try {
      const stats = await api(`/presets/${presetId}/share-stats`);
      const platforms = stats.platforms || {};
      openModal(`
        <h2><i class="fas fa-chart-pie"></i> Share Analytics</h2>
        <div class="stats-grid" style="display:grid;grid-template-columns:repeat(2,1fr);gap:12px;margin:16px 0">
          <div class="stat-item" style="background:var(--input-bg);padding:14px;border-radius:12px;text-align:center">
            <div style="font-size:2rem;font-weight:700">${stats.totalShares || 0}</div>
            <div style="font-size:0.8rem;color:var(--muted)">Total Shares</div>
          </div>
          <div class="stat-item" style="background:var(--input-bg);padding:14px;border-radius:12px;text-align:center">
            <div style="font-size:2rem;font-weight:700">${stats.uniqueSharers || 0}</div>
            <div style="font-size:0.8rem;color:var(--muted)">Unique Sharers</div>
          </div>
        </div>
        <h3 style="margin-top:20px">By Platform</h3>
        ${Object.keys(platforms).length === 0
          ? '<p>No shares yet.</p>'
          : `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:10px">
              ${Object.entries(platforms).map(([p, c]) => `
                <div style="background:var(--input-bg);padding:10px;border-radius:10px;text-align:center">
                  <div style="font-size:1.3rem;font-weight:700">${c}</div>
                  <div style="font-size:0.75rem;color:var(--muted);text-transform:capitalize">${esc(p)}</div>
                </div>
              `).join('')}
            </div>`}
        <h3 style="margin-top:20px">Recent Shares</h3>
        ${(stats.recent || []).length === 0
          ? '<p>No recent shares.</p>'
          : `<div>${stats.recent.map(s => `<div style="padding:8px 0;border-bottom:1px solid var(--border)"><b>${esc(s.userName)}</b> on ${esc(s.platform)}<small style="display:block;color:var(--muted);font-size:0.75rem">${new Date(s.sharedAt).toLocaleString()}</small></div>`).join('')}</div>`}
      `);
    } catch (e) { toast(e.message, 'error'); }
  }

  // ============ PROFILE ============
  const handleUrl = u => /^[a-z0-9_.]{3,30}$/.test(u?.username || '') ? `/@${u.username}` : profileUrl(u);

  async function openCreatorMenu(id) {
    try {
      const u = await api(`/users/${encodeURIComponent(id)}`);
      const profileLink = handleUrl(u);
      openModal(`<div class="creator-action-menu">
        <div class="creator-menu-head">
          <div class="profile-avatar mini">${u.avatar ? imgTag(u.avatar, `${esc(u.name || 'Creator')} avatar`, '', 320) : esc((u.name || 'U').charAt(0).toUpperCase())}</div>
          <div><span class="eyebrow">CREATOR</span><h2>${esc(u.name || u.username || 'Creator')}</h2><small>@${esc(u.username || 'creator')}</small></div>
        </div>
        <div class="creator-menu-grid">
          <button class="menu-action" data-action="share-profile" data-id="${esc(u.id)}"><i class="fas fa-share-nodes"></i><span>Share Profile Link</span></button>
          <button class="menu-action" data-action="copy-link" data-link="${esc(profileLink)}"><i class="fas fa-link"></i><span>Copy Profile Link</span></button>
        </div>
      </div>`);
    } catch (e) { toast(e.message, 'error'); }
  }

  async function shareProfile(id) {
    try {
      const u = await api(`/users/${encodeURIComponent(id)}`);
      const url = `${location.origin}${handleUrl(u)}`;
      if (navigator.share) await navigator.share({ title: `${u.name || u.username || 'Creator'} on PresetHub`, text: `Check out ${u.name || u.username || 'this creator'} on PresetHub.`, url });
      else { await navigator.clipboard.writeText(url); toast('Profile link copied'); }
    } catch (e) { if (e?.name !== 'AbortError') toast(e.message || 'Unable to share profile', 'error'); }
  }

  async function showProfile(id, routeRequest = null) {
    try {
      const u = await api(`/users/${encodeURIComponent(id)}`);
      // Before showing owner buttons, confirm the login is still valid (the session may have expired in an open tab).
      if (state.user && state.user.id === u.id) {
        const me = await api('/auth/me').catch(() => null);
        if (me && !me.user) { state.user = null; updateAuthUI(); }
      }
      const presets = await api(`/users/${encodeURIComponent(id)}/presets`);
      let following = false, followsViewer = false;
      if (state.user && state.user.id !== u.id) {
        try {
          const status = await api(`/users/${encodeURIComponent(id)}/follow-status`);
          following = status.following;
          followsViewer = status.followsViewer;
        } catch (_) {}
      }
      if (routeRequest !== null && routeRequest !== state.routeRequestId) return;
      if (routeDetails()?.type === 'profile' && routeDetails()?.id === String(u.id)) {
        history.replaceState(history.state, '', `${profileUrl(u)}${location.search}${location.hash}`);
      }
      const socialMap = { instagram:'fa-instagram', youtube:'fa-youtube', twitter:'fa-x-twitter', website:'fa-globe' };
      openModal(`
        <div class="profile-view professional-profile">
          <div class="profile-cover"></div>
          <div class="profile-head profile-head-pro">
            <div class="profile-avatar">${u.avatar ? imgTag(u.avatar, `${u.name || 'Creator'} avatar`, '', 320) : esc((u.name || 'U').charAt(0).toUpperCase())}</div>
            <div class="profile-main"><span class="eyebrow">CREATOR PROFILE</span><h2>${esc(u.name || u.username || 'Creator')}</h2><p class="profile-handle">@${esc(u.username || 'creator')}</p><p class="profile-bio">${esc(u.bio || 'Preset creator on PresetHub.')}</p></div>
            <div class="profile-actions">${state.user ? state.user.id !== u.id ? `<button class="btn btn-primary" data-action="follow" data-id="${esc(u.id)}"><i class="fas fa-user-plus"></i> ${following ? 'Following' : followsViewer ? 'Follow back' : 'Follow'}</button>${following ? `<button class="btn btn-message profile-message-btn" data-action="chat" data-id="${esc(u.id)}"><i class="fas fa-message" aria-hidden="true"></i><span>Message</span></button>` : ''}` : `<button class="btn btn-outline" data-action="edit-profile"><i class="fas fa-pen"></i> Edit profile</button>` : `<button class="btn btn-outline" data-action="login"><i class="fas fa-right-to-bracket"></i> Log in to follow</button>`}</div>
          </div>
          <div class="profile-stats"><b>${u.totalPresets || 0}<span>Presets</span></b><b>${u.totalDownloads || 0}<span>Downloads</span></b><b>${u.followers || 0}<span>Followers</span></b><b>${u.following || 0}<span>Following</span></b></div>
          <div class="achievement-row">${(u.achievements || []).map(a => `<span class="achievement-badge" title="${esc(a.label || 'Achievement')}"><i class="fas ${esc(a.icon || 'fa-check')}"></i><b>${esc(a.label || 'Achievement')}</b><small>Verified achievement</small></span>`).join('') || '<span class="muted">Achievements unlock as your community and preset engagement grows.</span>'}</div>
          <div class="social-row">${Object.entries(u.socialLinks || {}).filter(([,v]) => safeExternal(v) !== '#').map(([k,v]) => `<a class="social-icon" href="${esc(safeExternal(v))}" target="_blank" rel="noopener noreferrer" aria-label="${esc(k)}"><i class="fab ${socialMap[k] || 'fa-link'}"></i><span>${esc(k)}</span></a>`).join('') || '<span class="muted">No social links added yet.</span>'}</div>
          <div class="profile-section-head"><h3>Presets by ${esc(u.name || u.username || 'Creator')}</h3><span>${presets.length} published</span></div>
          <div class="mini-preset-grid">${(presets || []).map(presetCard).join('') || '<div class="empty-state"><i class="fas fa-images"></i><p>No presets yet.</p></div>'}</div>
        </div>`);
    } catch (e) { toast(e.message, 'error'); }
  }

  function updateProfileAvatarPreview(url) {
    const preview = $('.profile-avatar-preview');
    if (preview) {
      if (preview.dataset.previewUrl) URL.revokeObjectURL(preview.dataset.previewUrl);
      delete preview.dataset.previewUrl;
      preview.innerHTML = url ? imgTag(url, 'Current profile image', '', 320) : '<i class="fas fa-user"></i>';
    }
    const status = $('#profileAvatarStatus');
    if (status) status.textContent = 'Profile photo saved.';
  }
  async function editProfileModal() {
    if (!requireAuth()) return;
    const u = state.user;
    openModal(`<div class="profile-edit-panel"><span class="eyebrow">ACCOUNT SETTINGS</span><h2>Edit profile</h2><form id="profileForm">
      <div class="form-grid"><div class="form-group"><label>Name</label><input name="name" value="${esc(u.name || '')}" maxlength="50"></div><div class="form-group"><label>Username</label><input name="username" value="${esc(u.username || '')}" minlength="3" maxlength="30" pattern="[A-Za-z0-9_]+"></div></div>
      <div class="profile-avatar-upload"><div class="profile-avatar-preview">${u.avatar ? imgTag(u.avatar, 'Current profile image', '', 320) : '<i class="fas fa-user"></i>'}</div><div class="form-group"><label for="profileAvatarFile">Profile image</label><input name="avatarFile" id="profileAvatarFile" type="file" accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"><small id="profileAvatarStatus" aria-live="polite">JPG, PNG or WEBP · max 5MB.</small></div></div>
      <div class="form-group"><label>Bio</label><textarea name="bio" maxlength="500">${esc(u.bio || '')}</textarea></div>
      <div class="form-grid"><div class="form-group"><label><i class="fab fa-instagram"></i> Instagram</label><input name="instagram" value="${esc(u.socialLinks?.instagram || '')}" placeholder="https://instagram.com/username"></div><div class="form-group"><label><i class="fab fa-youtube"></i> YouTube</label><input name="youtube" value="${esc(u.socialLinks?.youtube || '')}" placeholder="https://youtube.com/@username"></div><div class="form-group"><label><i class="fab fa-x-twitter"></i> X / Twitter</label><input name="twitter" value="${esc(u.socialLinks?.twitter || '')}" placeholder="https://x.com/username"></div><div class="form-group"><label><i class="fas fa-globe"></i> Website</label><input name="website" value="${esc(u.socialLinks?.website || '')}" placeholder="https://example.com"></div></div>
      <button class="btn btn-primary" type="submit"><i class="fas fa-check"></i> Save profile</button></form></div>`);
  }

  // ============ AUTH ============
  function passwordField(name, label, autocomplete, extra='') {
    return `<div class="form-group password-field"><label>${label}</label><div class="password-input-wrap"><input type="password" name="${name}" ${extra} autocomplete="${autocomplete}"><button type="button" class="password-toggle" data-action="toggle-password" aria-label="Show password" title="Show password"><i class="fas fa-eye"></i></button></div></div>`;
  }
  function togglePassword(button) { const input=button.closest('.password-input-wrap')?.querySelector('input'); if(!input)return; const show=input.type==='password'; input.type=show?'text':'password'; button.setAttribute('aria-label',show?'Hide password':'Show password'); button.title=show?'Hide password':'Show password'; const icon=button.querySelector('i'); if(icon) icon.className=`fas ${show?'fa-eye-slash':'fa-eye'}`; }
  function openAuth(mode = 'login', after = null) {
    openModal(`
      <div class="auth-box">
        <h2>${mode === 'login' ? 'Welcome back' : 'Create your PresetHub account'}</h2>
        <form id="authForm" data-mode="${mode}">
          ${mode === 'signup' ? '<div class="form-group"><label>Name</label><input name="name" maxlength="50" required></div><div class="form-group"><label>Username</label><input name="username" minlength="3" maxlength="30" pattern="[A-Za-z0-9_]+" required></div>' : ''}
          <div class="form-group"><label>Email</label><input type="email" name="email" required autocomplete="${mode === 'login' ? 'username' : 'email'}" value="${mode === 'login' ? esc(rememberedEmail()) : ''}"></div>
          ${mode === 'login' ? `<label class="check-row remember-row"><input type="checkbox" name="remember" ${rememberedEmail() ? 'checked' : ''}> Email yaad rakhein (password kabhi save nahi hoga)</label>` : ''}
          ${passwordField('password', 'Password', mode === 'login' ? 'current-password' : 'new-password', mode === 'login' ? 'required' : 'minlength="10" required')}
          ${mode === 'signup' ? '<small>At least 10 characters with upper/lowercase and a number.</small><label class="check-row"><input type="checkbox" name="acceptTerms" required> I agree to the <a href="/terms.html">Terms of Use</a> and <a href="/privacy.html">Privacy Policy</a>.</label><label class="check-row"><input type="checkbox" name="ageConfirmed" required> I am 18 years or older.</label>' : ''}
          ${mode === 'signup' ? '<input type="hidden" name="captchaToken" value=""><div data-captcha></div><input type=\"text\" name=\"company_website\" tabindex=\"-1\" autocomplete=\"off\" aria-hidden=\"true\" style=\"position:absolute;left:-9999px;width:1px;height:1px;opacity:0\">' : ''}
          <button class="btn btn-primary" type="submit">${mode === 'login' ? 'Log in' : 'Sign up'}</button>
        </form>
        ${mode === 'login' ? '<button class="text-button" data-action="forgot-password">Forgot password?</button>' : ''}
        <button class="text-button" data-action="switch-auth" data-mode="${mode === 'login' ? 'signup' : 'login'}">${mode === 'login' ? 'Create account' : 'Already have an account? Log in'}</button>
      </div>`);
  }

  function openForgotPassword(){
    openModal(`<div class="auth-box"><span class="eyebrow">ACCOUNT RECOVERY</span><h2>Reset password</h2><p class="muted">Enter your account email. If it exists, PresetHub will send a reset code.</p><form id="forgotForm"><div class="form-group"><label>Email</label><input type="email" name="email" autocomplete="email" required></div><input type="hidden" name="captchaToken" value=""><div data-captcha></div><input type="text" name="company_website" tabindex="-1" autocomplete="off" aria-hidden="true" style="position:absolute;left:-9999px;width:1px;height:1px;opacity:0"><button class="btn btn-primary" type="submit"><i class="fas fa-envelope"></i> Send reset code</button></form></div>`);
  }
  function openResetOtpStep(email) {
    openModal(`<div class="auth-box"><span class="eyebrow">ACCOUNT RECOVERY</span><h2>Create new password</h2>
      <p class="muted">If the account exists, a 6-character reset code was sent to <b>${esc(email)}</b>. It expires in 10 minutes.</p>
      <form id="resetOtpForm" data-email="${esc(email)}">
        <div class="form-group"><label>6-character code from your email</label><input name="otp" inputmode="text" autocapitalize="characters" autocomplete="one-time-code" spellcheck="false" pattern="[A-Za-z0-9]{6}" maxlength="6" placeholder="K7P4ZB" style="text-transform:uppercase;letter-spacing:6px;font-weight:700;text-align:center" required></div>
        ${passwordField('password', 'New password', 'new-password', 'minlength="10" required')}
        <button class="btn btn-primary" type="submit"><i class="fas fa-key"></i> Reset password</button>
      </form>
      <button class="text-button" data-action="otp-resend" data-purpose="password-reset" data-email="${esc(email)}">Resend code</button>
    </div>`);
    setTimeout(() => { const i = document.querySelector('#resetOtpForm [name="otp"]'); if (i) i.focus(); }, 50);
  }
  function openResetPassword(token){
    openModal(`<div class="auth-box"><span class="eyebrow">ACCOUNT RECOVERY</span><h2>Create new password</h2><form id="resetForm" data-token="${esc(token)}">${passwordField('password', 'New password', 'new-password', 'minlength="10" required')}<button class="btn btn-primary" type="submit"><i class="fas fa-key"></i> Reset password</button></form></div>`);
  }

  // Only the email is remembered on this device. Passwords are never stored in the browser.
  const REMEMBER_KEY = 'ph_remember_email';
  function rememberedEmail() { try { return localStorage.getItem(REMEMBER_KEY) || ''; } catch (_) { return ''; } }
  function saveRememberedEmail(on, email) {
    try { if (on && email) localStorage.setItem(REMEMBER_KEY, email); else localStorage.removeItem(REMEMBER_KEY); } catch (_) {}
  }

  // E-mail one-time code step (shown after signup / password login when the server has e-mail codes switched on).
  function openOtpStep(info) {
    const purpose = info.purpose === 'signup' ? 'signup' : 'login';
    const email = String(info.email || '');
    openModal(`<div class="auth-box"><span class="eyebrow">EMAIL VERIFICATION</span><h2>Enter your code</h2>
      <p class="muted">We sent a 6-character code (letters and numbers) to <b>${esc(email)}</b>. It expires in 10 minutes. Check Spam / Promotions if you cannot see it.</p>
      <form id="otpForm" data-purpose="${purpose}" data-email="${esc(email)}">
        <div class="form-group"><label>6-character code from your email</label><input name="otp" inputmode="text" autocapitalize="characters" autocomplete="one-time-code" spellcheck="false" pattern="[A-Za-z0-9]{6}" maxlength="6" placeholder="K7P4ZB" style="text-transform:uppercase;letter-spacing:6px;font-weight:700;text-align:center" required></div>
        <button class="btn btn-primary" type="submit">${purpose === 'signup' ? 'Verify &amp; create account' : 'Verify &amp; log in'}</button>
      </form>
      <button class="text-button" data-action="otp-resend" data-purpose="${purpose}" data-email="${esc(email)}">Resend code</button>
      <button class="text-button" data-action="switch-auth" data-mode="${purpose}">Back</button></div>`);
    setTimeout(() => { const i = document.querySelector('#otpForm [name="otp"]'); if (i) i.focus(); }, 50);
  }
  async function resendOtp(el) {
    try {
      await api('/auth/otp/resend', { method: 'POST', body: JSON.stringify({ email: el.dataset.email, purpose: el.dataset.purpose }) });
      toast(el.dataset.purpose === 'password-reset' ? 'If that email exists, a reset code was sent.' : 'A new code was sent to your email.');
    } catch (e) { toast(e.message, 'error'); }
  }
  async function submitAuth(form) {
    const mode = form.dataset.mode;
    const data = Object.fromEntries(new FormData(form).entries());
    const remember = data.remember === 'on';
    delete data.remember;
    if (mode === 'signup') { data.acceptTerms = data.acceptTerms === 'on'; data.ageConfirmed = data.ageConfirmed === 'on'; }
    if (mode === 'login') saveRememberedEmail(remember, String(data.email || '').trim().toLowerCase());
    try {
      const r = await api(`/auth/${mode}`, { method: 'POST', body: JSON.stringify(data) });
      if (r && r.otpRequired) { openOtpStep(r); return; }
      state.token = '';
      localStorage.removeItem('presethub_token');
      state.user = r.user;
      updateAuthUI(); closeModal(); announceAuthChange();
      toast(mode === 'login' ? 'Logged in' : 'Account created');
      await loadPresets();
    } catch (e) {
      if (mode === 'login' && e.code === 'MFA_REQUIRED' && !form.querySelector('[name="mfaCode"]')) {
        const row = document.createElement('div');
        row.className = 'form-group';
        row.innerHTML = '<label>Two-step code</label><input name="mfaCode" inputmode="numeric" autocomplete="one-time-code" maxlength="12" placeholder="6-digit code or backup code" required>';
        form.querySelector('button[type="submit"]').before(row);
        row.querySelector('input').focus();
        return toast('Enter the code from your authenticator app', 'info');
      }
      toast(e.message, 'error');
    }
  }

  async function openAccount() {
    if (!requireAuth()) return;
    try {
      const [u, d] = await Promise.all([api('/auth/me'), api('/users/me/dashboard')]);
      if (!u.user) { state.user = null; updateAuthUI(); requireAuth(); return; }
      state.user = u.user;
      const s = d.stats || {};
      openModal(`
        <div class="account-panel professional-dashboard">
          <div class="dashboard-head"><div><span class="eyebrow">CREATOR STUDIO</span><h2>Professional Dashboard</h2><p>@${esc(d.user.username || d.user.name || 'creator')}</p></div><button class="btn btn-accent" data-action="upload"><i class="fas fa-cloud-arrow-up"></i> Upload</button></div>
          <div class="dashboard-stats"><div><b>${s.views || 0}</b><span>Views</span></div><div><b>${s.downloads || 0}</b><span>Downloads</span></div><div><b>${s.likes || 0}</b><span>Likes</span></div><div><b>${d.followers || 0}</b><span>Followers</span></div><div><b>${d.unreadNotifications || 0}</b><span>Unread</span></div></div>
          <div class="account-menu-hint"><i class="fas fa-ellipsis-vertical"></i> Profile, settings, notifications, messages, security and account actions are available in the ••• menu.</div>
          <div class="profile-section-head"><h3>Your presets</h3><span>${(d.presets || []).length} uploads</span></div>
          <div class="dashboard-preset-list">${(d.presets || []).map(p => `<div class="dashboard-row"><div class="dashboard-thumb">${imgTag(p.previewImage, p.name, '')}</div><div class="dashboard-row-main"><b>${esc(p.name)}</b><small>${esc(p.status)} · ${p.views || 0} views · ${p.downloads || 0} downloads</small></div><div class="dashboard-row-actions"><button class="icon-action" data-action="view-preset" data-id="${esc(p.id)}" title="View"><i class="fas fa-eye"></i></button><button class="icon-action" data-action="edit-preset" data-id="${esc(p.id)}" title="Edit"><i class="fas fa-pen"></i></button><button class="icon-action danger" data-action="delete-preset" data-id="${esc(p.id)}" title="Delete"><i class="fas fa-trash"></i></button></div></div>`).join('') || '<div class="empty-state"><i class="fas fa-cloud-arrow-up"></i><p>No uploads yet.</p></div>'}</div>
        </div>`);
    } catch (e) { toast(e.message, 'error'); }
  }

  // ============ WISHLIST (BATCH) ============
  async function showWishlist() {
    if (!requireAuth()) return;
    try {
      const list = await api('/users/me/wishlist/presets');
      openModal(`<h2>My Wishlist</h2><div class="mini-preset-grid">${list.map(presetCard).join('') || '<p>Your wishlist is empty.</p>'}</div>`);
    } catch (e) { toast(e.message, 'error'); }
  }

  async function showDownloads() {
    if (!requireAuth()) return;
    try {
      const list = await api('/users/me/downloads');
      openModal(`<h2>My Downloads</h2><div class="mini-preset-grid">${(list || []).map(presetCard).join('') || '<p>No downloads yet.</p>'}</div>`);
    } catch (e) { toast(e.message, 'error'); }
  }

  async function requestNotificationPermission() {
    if (!('Notification' in window)) { toast('This browser does not support notifications', 'info'); return false; }
    try {
      const permission = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
      if (permission !== 'granted') { toast('Notifications are blocked in browser settings', 'info'); return false; }
      if ('serviceWorker' in navigator && 'PushManager' in window) {
        const reg = await navigator.serviceWorker.ready;
        const key = await api('/users/push/public-key').catch(() => ({ enabled:false, publicKey:'' }));
        if (key.enabled && key.publicKey) {
          const existing = await reg.pushManager.getSubscription();
          const subscription = existing || await reg.pushManager.subscribe({ userVisibleOnly:true, applicationServerKey:base64UrlToUint8Array(key.publicKey) });
          await api('/users/push/subscribe', { method:'POST', body:JSON.stringify({ subscription }) });
        }
      }
      toast('Notifications enabled 🔔');
      return true;
    } catch (e) { toast(e.message || 'Notification permission failed', 'error'); return false; }
  }
  function base64UrlToUint8Array(base64String) {
    const padding = '='.repeat((4 - base64String.length % 4) % 4);
    const raw = atob((base64String + padding).replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from([...raw].map(c => c.charCodeAt(0)));
  }
  async function dropPushSubscription() {
    try {
      const reg = await navigator.serviceWorker?.getRegistration();
      const sub = await reg?.pushManager?.getSubscription();
      if (!sub) return;
      await api('/users/push/subscribe', { method: 'DELETE', body: JSON.stringify({ endpoint: sub.endpoint }) });
      await sub.unsubscribe();
    } catch (_) {}
  }
  async function refreshUnreadNotifications() {
    if (!state.user) return;
    try {
      const list = await api('/users/me/notifications');
      const unread = (list || []).filter(n => !n.read);
      const badge = $('#notificationBadge'); if (badge) { badge.textContent = unread.length > 99 ? '99+' : String(unread.length); badge.hidden = unread.length < 1; }
      const latest = unread[0];
      const key = latest && String(latest._id || latest.id || latest.createdAt);
      if (latest && !state.notificationIds.has(key)) {
        state.notificationIds.add(key);
        if ('Notification' in window && Notification.permission === 'granted' && 'serviceWorker' in navigator) {
          // Android Chrome does not allow new Notification(); the service worker works everywhere.
          const reg = await navigator.serviceWorker.ready;
          await reg.showNotification('PresetHub', { body: latest.message, icon: '/assets/icons/icon-192.png', tag: 'presethub-notification', data: { url: latest.link || '/' } });
        }
      }
    } catch (_) {}
  }

  async function showNotifications() {
    if (!requireAuth()) return;
    try {
      const list = await api('/users/me/notifications');
      openModal(`<div class="notifications-panel"><div class="notification-head"><div><span class="eyebrow">PRESETHUB</span><h2>Notifications</h2></div><button class="btn btn-outline btn-sm" data-action="enable-notifications"><i class="fas fa-bell"></i> Enable alerts</button></div><div class="notification-list">${(list || []).map(n => `<button class="notification ${n.read ? '' : 'unread'}" data-action="open-notification" data-link="${esc(n.link || '/')}" data-notification-id="${esc(n._id || n.id || '')}"><span class="notification-icon"><i class="fas ${esc(n.icon || 'fa-bell')}"></i></span><span><b>${esc(n.type)}</b><p>${esc(n.message)}</p><small>${new Date(n.createdAt).toLocaleString()}</small></span></button>`).join('') || '<div class="empty-state"><i class="fas fa-bell-slash"></i><p>No notifications yet.</p></div>'}</div><button class="btn btn-outline" data-action="read-notifications">Mark all read</button></div>`);
    } catch (e) { toast(e.message, 'error'); }
  }

  // ============ UPLOAD (SINGLE + BULK TABS) ============
  function openUpload() {
    if (!requireAuth()) return;
    openModal(`
      <div class="upload-panel">
        <h2>Upload</h2>
        <div class="upload-tabs">
          <button class="upload-tab active" data-upload-tab="single">📄 Single Upload</button>
          <button class="upload-tab" data-upload-tab="bulk">📦 Bulk Upload (max 8)</button>
          <button class="upload-tab" data-upload-tab="text">✍️ Shayari / Text Prompt</button>
        </div>

        <form id="uploadForm" enctype="multipart/form-data" data-tab="single">
          <p style="color:var(--muted);font-size:0.85rem;margin-bottom:14px">Accepted: XMP, DNG, LRTEMPLATE, CUBE, 3DL, LOOK, COSTYLE, XML, JSON, ZIP. Preset file max 19MB, preview image max 15MB (large photos are compressed automatically).</p>
          <div class="form-group"><label>Preset name</label><input name="name" required maxlength="100"></div>
          <div class="form-group"><label>Description</label><textarea name="description" maxlength="500"></textarea></div>
          <div class="form-group"><label>Category</label><input name="category" maxlength="50" placeholder="Natural, Vintage…"></div>
          <div class="form-group"><label>Tags</label><input name="tags" maxlength="300" placeholder="portrait, warm, mobile"></div>
          <div class="form-group"><label>Price (INR)</label><input name="price" type="number" min="0" max="999999.99" step="0.01" value="0"></div>
          <div class="form-group"><label>Preset file</label><input name="file" type="file" accept=".xmp,.dng,.lrtemplate,.cube,.3dl,.look,.costyle,.xml,.json,.zip" required></div>
          <div class="form-group"><label>Preview image</label><input name="previewImage" type="file" accept="image/png,image/jpeg,image/webp"></div>
          <div class="form-group"><label>Before photo (optional, without preset)</label><input name="beforeImage" type="file" accept="image/png,image/jpeg,image/webp"></div>
          <button class="btn btn-accent" type="submit">Publish preset</button>
          <button class="btn btn-outline" type="button" data-action="skip-details"><i class="fas fa-forward"></i> Skip details &amp; publish</button>
          <p style="color:var(--muted);font-size:.8rem">Only the preset file is needed. The name is taken from the file, and you can edit details later.</p>
        </form>

        <form id="bulkUploadForm" enctype="multipart/form-data" data-tab="bulk" hidden>
          <div class="bulk-hint">
            <strong>💡 Tip:</strong> Preview images pair by matching filename.<br>
            Example: <code>Sunset.xmp</code> + <code>Sunset.jpg</code> → 1 preset. If no name match, previews pair by order.
          </div>
          <div class="form-group">
            <label>Preset files (up to 8, total 50MB)</label>
            <input name="files" type="file" accept=".xmp,.dng,.lrtemplate,.cube,.3dl,.look,.costyle,.xml,.json,.zip" multiple required>
          </div>
          <div class="form-group">
            <label>Preview images (optional, pair by name)</label>
            <input name="previewImages" type="file" accept="image/png,image/jpeg,image/webp" multiple>
          </div>
          <div class="form-group"><label>Category (applies to all)</label><input name="category" maxlength="50" placeholder="General" value="General"></div>
          <div class="form-group"><label>Tags (applies to all, comma-separated)</label><input name="tags" maxlength="300" placeholder="portrait, warm, mobile"></div>
          <div class="form-group"><label>Price (INR, applies to all)</label><input name="price" type="number" min="0" max="999999.99" step="0.01" value="0"></div>
          <div class="form-group"><label>Description (applies to all, optional)</label><textarea name="description" maxlength="500" placeholder="Common description (preset name used if empty)"></textarea></div>
          <button class="btn btn-accent" type="submit">Publish All Presets</button>
        </form>

        <div data-tab="text" class="settings-menu-grid" hidden>
          <button type="button" class="menu-action" data-action="new-text" data-category="love"><i class="fas fa-pen-nib"></i><span>Post Shayari / Quote</span></button>
          <button type="button" class="menu-action" data-action="new-text" data-category="ai-prompt"><i class="fas fa-wand-magic-sparkles"></i><span>Post AI Prompt</span></button>
          <button type="button" class="menu-action" data-action="my-texts"><i class="fas fa-list"></i><span>My posts (edit / delete)</span></button>
        </div>
      </div>`);
  }

  function uploadSizeError(files, images, totalMb) {
    const MB = 1024 * 1024;
    if (files.some(f => f.size > 19 * MB)) return 'Each preset file must be 19MB or smaller';
    if (images.some(f => f.size > 15 * MB)) return 'Each preview image must be 15MB or smaller';
    if ([...files, ...images].reduce((n, f) => n + f.size, 0) > totalMb * MB) return `Total upload must be ${totalMb}MB or smaller`;
    return '';
  }

  async function showMyTexts() {
    if (!requireAuth()) return;
    try {
      const r = await api(`/texts?author=${encodeURIComponent(state.user.id)}&limit=30&t=${Date.now()}`);
      state.myTexts = r.items || [];
      openModal(`<div class="upload-panel"><h2>My text posts</h2>${state.myTexts.map(t => `<div class="my-text-row"><p>${esc((t.title || t.text).slice(0, 120))}</p><a class="btn btn-outline btn-sm" href="/shayari/${esc(t.id)}/">View</a> <button type="button" class="btn btn-outline btn-sm" data-action="edit-text" data-id="${esc(t.id)}">Edit</button> <button type="button" class="btn btn-outline btn-sm" data-action="delete-text" data-id="${esc(t.id)}">Delete</button></div>`).join('') || '<p>No posts yet.</p>'}<button type="button" class="btn btn-accent" data-action="new-text">Write new post</button></div>`);
    } catch (e) { toast(e.message, 'error'); }
  }
  function editMyText(id) {
    const t = (state.myTexts || []).find(x => String(x.id) === id);
    if (!t) return;
    openModal(`<form id="textEditForm" class="upload-panel" data-id="${esc(id)}"><h2>Edit post</h2><div class="form-group"><label>Your text</label><textarea name="text" rows="8" minlength="5" maxlength="2000" required>${esc(t.text)}</textarea></div><button class="btn btn-accent" type="submit">Save</button></form>`);
  }

  // Shrinks a large preview photo in the browser (max 2000px, JPEG) before upload. Preset files are never touched.
  async function compressImage(file) {
    if (!file?.size || file.size <= 1.5 * 1024 * 1024 || !/^image\/(jpeg|png|webp)$/.test(file.type)) return file;
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      const blob = await new Promise(done => canvas.toBlob(done, 'image/jpeg', 0.85));
      if (!blob || blob.size >= file.size) return file;
      return new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' });
    } catch (_) { return file; } // Old browsers upload the original; the 15MB check still applies.
  }

  async function submitUpload(form) {
    if (!state.user) return requireAuth();
    const btn = form.querySelector('button[type="submit"]');
    if (btn?.disabled) return;
    const fd = new FormData(form);
    if (btn) btn.disabled = true;
    for (const name of ['previewImage', 'beforeImage']) {
      const image = fd.get(name);
      if (image?.size) { toast('Preparing image…', 'info'); fd.set(name, await compressImage(image)); }
      else fd.delete(name);
    }
    if (btn) btn.disabled = false;
    const problem = uploadSizeError([fd.get('file')].filter(Boolean), [fd.get('previewImage'), fd.get('beforeImage')].filter(Boolean), 38);
    if (problem) return toast(problem, 'error');
    const tags = String(fd.get('tags') || '').split(',').map(x => x.trim()).filter(Boolean).slice(0, 10);
    fd.delete('tags'); tags.forEach(t => fd.append('tags', t));
    const uploadId = makeId(); fd.append('uploadId', uploadId);
    const record = { id: uploadId, kind: 'preset', method: 'POST', path: '/presets', token: state.token, name: String(fd.get('name')||'preset'), fields: [], files: [] };
    for (const [name,value] of fd.entries()) { if (value instanceof File) { if (value.size) record.files.push({field:name,file:value}); } else record.fields.push({name,value:String(value)}); }
    try { await queuePut(record); closeModal(); await processQueuedUpload(record, true); }
    catch (e) { toast('Upload queue could not be saved. Please retry.', 'error'); }
  }

  async function submitBulkUpload(form) {
    const fd = new FormData(form);
    const files = fd.getAll('files');
    if (!files.length) return toast('Select at least one preset file', 'error');
    if (files.length > 8) return toast('Max 8 presets per bulk upload', 'error');
    const submitBtn = form.querySelector('button[type="submit"]');
    if (submitBtn.disabled) return;
    submitBtn.disabled = true;
    const previews = [];
    // One at a time, so a phone does not run out of memory.
    for (const f of fd.getAll('previewImages').filter(f => f.size)) previews.push(await compressImage(f));
    submitBtn.disabled = false;
    const problem = uploadSizeError(files, previews, 50);
    if (problem) return toast(problem, 'error');
    fd.delete('previewImages'); previews.forEach(f => fd.append('previewImages', f));

    const btn = form.querySelector('button[type="submit"]');
    const origText = btn.textContent;
    btn.disabled = true;
    btn.textContent = `Uploading ${files.length} preset(s)…`;

    const batchId = form.dataset.batchId || makeId();
    form.dataset.batchId = batchId;
    fd.set('batchId', batchId);

    try {
      const r = await xhrUpload('POST', '/presets/bulk', fd, state.token, p => uploadProgress(`Uploading ${files.length} preset(s)`, p));
      closeModal();
      const failedNames = (r.errors || []).map(x => x.file).join(', ');
      toast(`${r.created} preset(s) published${r.failed ? `, ${r.failed} failed: ${failedNames}` : ''}`, r.created ? 'success' : 'error');
      loadPresets(true, true); loadFeatured(true); refreshUnreadNotifications();
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      hideUploadProgress(700);
      btn.disabled = false;
      btn.textContent = origText;
    }
  }

  function updateSelectionUI() {
    const toolbar = $('#bulkToolbar');
    const count = $('#selectedCount');
    if (toolbar) toolbar.hidden = state.selected.size === 0;
    if (count) count.textContent = state.selected.size;
  }

  async function bulkDownload() {
    if (!requireAuth()) return;
    const ids = [...state.selected];
    if (!ids.length) return toast('Select presets first', 'error');
    try {
      const r = await api('/presets/bulk-download', { method: 'POST', body: JSON.stringify({ ids }) });
      if (r.skipped?.length) toast(`${r.skipped.length} item(s) skipped because purchase/file access is required`, 'info');
      r.downloads.forEach((d, i) => setTimeout(() => {
        const a = document.createElement('a'); a.href = d.url; a.download = d.filename; a.target = '_blank'; a.rel = 'noopener'; document.body.appendChild(a); a.click(); a.remove();
      }, i * 450));
      state.selected.clear(); updateSelectionUI(); loadPresets(false); toast(`Starting ${r.count} download(s)…`); if ('Notification' in window && Notification.permission === 'granted') new Notification('PresetHub', {body:`${r.count} preset download(s) started`, icon:'/assets/icons/icon-192.png'});
    } catch (e) { toast(e.message, 'error'); }
  }

  async function editPreset(id) {
    if (!requireAuth()) return;
    try {
      const p = await api(`/presets/${id}`);
      openModal(`<div class="edit-preset-panel"><span class="eyebrow">PRESET MANAGEMENT</span><h2>Edit preset</h2><form id="editPresetForm" data-id="${esc(id)}"><div class="form-group"><label>Name</label><input name="name" maxlength="100" value="${esc(p.name)}" required></div><div class="form-group"><label>Description</label><textarea name="description" maxlength="500">${esc(p.description || '')}</textarea></div><div class="form-grid"><div class="form-group"><label>Category</label><input name="category" maxlength="50" value="${esc(p.category || 'General')}"></div><div class="form-group"><label>Price (INR)</label><input name="price" type="number" min="0" step="0.01" value="${Number(p.price||0)}"></div></div><div class="form-group"><label>Tags</label><input name="tags" maxlength="300" value="${esc((p.tags||[]).join(', '))}"></div><div class="form-group"><label>Replace preset file (optional)</label><input name="file" type="file" accept=".xmp,.dng,.lrtemplate,.cube,.3dl,.look,.costyle,.xml,.json,.zip"></div><div class="form-group"><label>Replace poster / preview (optional)</label><input name="previewImage" type="file" accept="image/png,image/jpeg,image/webp"></div><div class="form-group"><label>Before photo (optional, without preset)</label><input name="beforeImage" type="file" accept="image/png,image/jpeg,image/webp"></div><button class="btn btn-primary"><i class="fas fa-check"></i> Save changes</button></form></div>`);
    } catch(e){ toast(e.message,'error'); }
  }
  async function deletePreset(id) {
    if (!requireAuth()) return;
    if (!confirm('Delete this preset permanently?')) return;
    try { await api(`/presets/${id}`, {method:'DELETE'}); toast('Preset deleted'); closeModal(); openAccount(); loadPresets(); } catch(e){ toast(e.message,'error'); }
  }

  // ============ FOLLOW ============
  async function follow(id) {
    if (!requireAuth()) return;
    try {
      const r = await api(`/users/${id}/follow`, { method: 'POST' });
      toast(r.following ? 'Followed' : 'Unfollowed');
      showProfile(id);
    } catch (e) { toast(e.message, 'error'); }
  }

  async function submitComment(form) {
    try { await api(`/comments/${form.dataset.preset}`, { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(form).entries())) }); toast('Comment added'); showPreset(form.dataset.preset); }
    catch (e) { toast(e.message, 'error'); }
  }

  async function likeComment(presetId, commentId) {
    if (!requireAuth()) return;
    try { await api(`/comments/${presetId}/${commentId}/like`, { method: 'POST' }); showPreset(presetId); } catch (e) { toast(e.message, 'error'); }
  }

  // ============ REVIEW ============
  async function submitReview(form) {
    try {
      await api(`/reviews/${form.dataset.preset}`, {
        method: 'POST',
        body: JSON.stringify(Object.fromEntries(new FormData(form).entries()))
      });
      toast('Review added');
      showPreset(form.dataset.preset);
    } catch (e) { toast(e.message, 'error'); }
  }

  // ============ SEARCH HELPERS ============
  async function globalSearch(q) {
    q = String(q || '').trim();
    if (q.length < 2) { $('#searchEntityResults')?.setAttribute('hidden',''); return; }
    try {
      const r = await api(`/presets/global-search?q=${encodeURIComponent(q)}`);
      const box = $('#searchEntityResults');
      if (box) {
        const users = (r.users||[]).map(u => `<button class="search-entity user" data-action="profile" data-id="${esc(u.id)}"><span class="search-entity-avatar">${u.avatar?`<img src="${esc(thumbUrl(u.avatar, 320))}" alt="">`:esc((u.name||'U').charAt(0).toUpperCase())}</span><span><b>${esc(u.name||u.username||'User')}</b><small>@${esc(u.username||'user')} · ${u.followers||0} followers</small></span></button>`).join('');
        const cats = (r.categories||[]).map(c => `<button class="search-chip" data-action="category" data-category="${esc(c.name)}">Category: ${esc(c.name)} <small>${c.count}</small></button>`).join('');
        const tags = (r.tags||[]).map(t => `<button class="search-chip" data-action="tag-search" data-tag="${esc(t.name)}">#${esc(t.name)} <small>${t.count}</small></button>`).join('');
        const presetResults=(r.presets||[]).slice(0,6).map(p=>`<button class="search-entity preset" data-action="view-preset" data-id="${esc(p.id)}"><span class="search-entity-avatar">${imgTag(p.previewImage,p.name,'')}</span><span><b>${esc(p.name)}</b><small>${esc(p.category||'General')} · ${esc(p.author||'Creator')} · ${money(p.price)}</small></span><i class="fas fa-arrow-right"></i></button>`).join('');
      box.innerHTML = `<div class="search-result-head"><div><span class="eyebrow">SEARCH</span><h3>Results for “${esc(q)}”</h3></div><span>${(r.presets||[]).length} presets</span></div>${presetResults?`<div class="search-entity-group"><b>Presets</b><div class="search-entity-list">${presetResults}</div></div>`:''}${users?`<div class="search-entity-group"><b>Users</b><div class="search-entity-list">${users}</div></div>`:''}${cats?`<div class="search-entity-group"><b>Categories</b><div class="search-chip-list">${cats}</div></div>`:''}${tags?`<div class="search-entity-group"><b>Tags</b><div class="search-chip-list">${tags}</div></div>`:''}`;
        box.hidden = false;
      }
      return r;
    } catch (e) { toast(e.message,'error'); return null; }
  }
  function updateSearchUrl(query) {
    const url = new URL(location.href);
    if (query) url.searchParams.set('q', query);
    else url.searchParams.delete('q');
    history.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }
  async function suggestions(q) {
    const box = $('#searchSuggestions');
    if (!box) return;
    if (q.length < 2) { box.hidden = true; return; }
    try {
      const r = await api(`/presets/global-search?q=${encodeURIComponent(q)}`);
      const rows = [];
      (r.presets||[]).slice(0,5).forEach(p => rows.push(`<button class="suggestion-item" data-action="view-preset" data-id="${esc(p.id)}"><span class="suggestion-thumb">${imgTag(p.previewImage,p.name,'')}</span><span><strong>${esc(p.name)}</strong><small>${esc(p.author||'Creator')} · ${esc(p.category||'General')}</small></span><i class="fas fa-arrow-right"></i></button>`));
      (r.users||[]).slice(0,3).forEach(u => rows.push(`<button class="suggestion-item" data-action="profile" data-id="${esc(u.id)}"><span class="suggestion-thumb">${u.avatar?imgTag(u.avatar,u.name,'',320):esc((u.name||'U').charAt(0))}</span><span><strong>${esc(u.name||u.username)}</strong><small>@${esc(u.username||'user')}</small></span><i class="fas fa-user"></i></button>`));
      (r.categories||[]).slice(0,3).forEach(c => rows.push(`<button class="suggestion-item" data-action="category" data-category="${esc(c.name)}"><span class="suggestion-google"><i class="fas fa-layer-group"></i></span><span><strong>${esc(c.name)}</strong><small>${c.count} presets</small></span><i class="fas fa-arrow-right"></i></button>`));
      (r.tags||[]).slice(0,4).forEach(t => rows.push(`<button class="suggestion-item" data-action="tag-search" data-tag="${esc(t.name)}"><span class="suggestion-google"><i class="fas fa-hashtag"></i></span><span><strong>#${esc(t.name)}</strong><small>${t.count} presets</small></span><i class="fas fa-arrow-right"></i></button>`));
      box.innerHTML = rows.join('') || `<div class="suggestion-empty">No results found for “${esc(q)}”</div>`;
      box.hidden = false;
    } catch (_) { box.hidden = true; }
  }

  // ============ MESSAGES / INBOX ============
  async function refreshUnreadMessages() {
    if (!state.user) return;
    try {
      const r = await api('/chat/unread-count');
      const badge = $('#messageBadge');
      if (!badge) return;
      const count = Number(r.count || 0);
      badge.textContent = count > 99 ? '99+' : String(count);
      badge.hidden = count < 1;
    } catch (_) {}
  }

  async function showMessagesInbox() {
    if (!requireAuth()) return;
    try {
      const rows = await api('/chat/conversations');
      const list = (rows || []).map(c => {
        const name = c.user?.name || c.user?.username || 'User';
        const last = c.lastMessage?.text || 'No messages yet';
        const unread = Number(c.unread || 0);
        return `<div class="message-thread"><button class="message-profile-link" data-action="profile" data-id="${esc(c.user.id)}" aria-label="Open ${esc(name)} profile">${avatarTag(c.user.avatar, name)}<span><b>${esc(name)}</b><small>@${esc(c.user.username || 'user')}</small></span></button><button class="message-thread-open" data-action="chat" data-id="${esc(c.user.id)}" aria-label="Open conversation with ${esc(name)}"><span class="message-thread-main"><span>${esc(last)}</span></span><span class="message-thread-meta">${unread ? `<b class="thread-unread">${unread > 99 ? '99+' : unread}</b>` : ''}<small>${c.lastMessage?.createdAt ? new Date(c.lastMessage.createdAt).toLocaleDateString([], {day:'2-digit',month:'short'}) : ''}</small></span></button></div>`;
      }).join('');
      openModal(`<div class="messages-inbox"><div class="messages-inbox-head"><div><span class="eyebrow">PRESETHUB MESSAGES</span><h2>Messages</h2><p>Creators और users के साथ आपकी बातचीत यहाँ दिखाई देगी।</p></div><div class="messages-head-actions"><button class="icon-action" data-action="refresh-messages" title="Refresh messages" aria-label="Refresh messages"><i class="fas fa-rotate"></i></button><button class="icon-action" data-action="close" title="Close" aria-label="Close messages"><i class="fas fa-xmark"></i></button></div></div><div class="message-thread-list">${list || `<div class="empty-state"><i class="fas fa-message"></i><h3>अभी कोई message नहीं</h3><p>किसी creator को follow करके message भेजें।</p></div>`}</div></div>`);
      refreshUnreadMessages();
    } catch (e) { toast(e.message, 'error'); }
  }


  function openAccountHelp() {
    if (!requireAuth()) return;
    openModal(`<div class="security-panel"><span class="eyebrow">ACCOUNT SUPPORT</span><h2>Ask Admin for help</h2><p class="muted">Use this if you forgot your password, need account access help, want to request deletion, or need a blocked-account review.</p><form id="supportRequestForm"><div class="form-group"><label>Request type</label><select name="type"><option value="password_reset">Forgot password</option><option value="account_access">Account access</option><option value="delete_account">Delete my account</option><option value="block_review">Review blocked account</option><option value="other">Other</option></select></div><div class="form-group"><label>Message</label><textarea name="message" maxlength="1000" required placeholder="Tell the admin what you need…"></textarea></div><button class="btn btn-primary" type="submit"><i class="fas fa-paper-plane"></i> Send request</button></form></div>`);
  }

  // DPDP access right: downloads a JSON copy of the signed-in user's own data.
  async function downloadMyData() {
    if (!requireAuth()) return;
    try {
      const r = await fetch(`${API}/auth/my-data`, { credentials: 'same-origin', headers: state.token ? { Authorization: `Bearer ${state.token}` } : {} });
      if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error(d.error || 'Could not prepare your data.'); }
      const blob = await r.blob();
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
      a.download = (r.headers.get('content-disposition') || '').match(/filename="([^"]+)"/)?.[1] || 'presethub-my-data.json';
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      toast('Your data copy is downloaded.');
    } catch (e) { toast(e.message, 'error'); }
  }
  async function telegramLinkModal() {
    if (!requireAuth()) return;
    try {
      const r = await api('/auth/bot-link-code', { method: 'POST', body: '{}' });
      openModal(`<div class="security-panel"><span class="eyebrow">TELEGRAM</span><h2>Telegram link code</h2><p>Telegram bot par yeh command bhejein (10 minute tak valid):</p><p class="tx-h" style="font-size:1.6rem;letter-spacing:.2em">${esc(r.code)}</p><code>/link ${esc(r.code)}</code></div>`);
    } catch (e) { toast(e.message, 'error'); }
  }
  function changePasswordModal() {
    if (!requireAuth()) return;
    openModal(`<div class="security-panel"><span class="eyebrow">ACCOUNT SECURITY</span><h2>Change password</h2><form id="changePasswordForm">${passwordField('currentPassword', 'Current password', 'current-password', 'required')}${passwordField('newPassword', 'New password', 'new-password', 'minlength="10" required')}${passwordField('confirmPassword', 'Confirm new password', 'new-password', 'minlength="10" required')}<button class="btn btn-primary" type="submit"><i class="fas fa-key"></i> Change password</button></form></div>`);
  }
  async function deleteAccountModal() {
    if (!requireAuth()) return;
    openModal(`<div class="danger-panel"><span class="eyebrow">PERMANENT ACTION</span><h2>Delete your account</h2><p>This permanently removes your profile, published presets, messages, comments, downloads, shares and account data. This cannot be undone.</p><form id="deleteAccountForm">${passwordField('password', 'Enter your password to confirm', 'current-password', 'required')}<label class="danger-confirm"><input name="confirm" type="checkbox" required> I understand that this deletion is permanent.</label><button class="btn btn-danger" type="submit"><i class="fas fa-user-xmark"></i> Permanently delete account</button></form></div>`);
  }
  async function showMessageProfile(userId) {
    try { closeModal(); await showProfile(userId); } catch (e) { toast(e.message, 'error'); }
  }
  function openSiteMenu() {
    const u = state.user;
    const dark = document.body.classList.contains('dark');
    const theme = [dark ? 'fa-sun' : 'fa-moon', dark ? 'Light mode' : 'Dark mode', 'theme'];
    const help = ['Help', [['fa-circle-info','About PresetHub','site-about'], ['fa-circle-question','FAQ','site-faq'], ['fa-envelope','Contact','site-contact']]];
    const groups = u ? [
      ['My profile', [['fa-user','Profile','my-profile'], ['fa-user-pen','Edit profile','edit-profile'], ['fa-heart','Wishlist','wishlist-page'], ['fa-download','Downloads','downloads'], ['fa-link','Share Links','my-shares']]],
      ['Create', [['fa-cloud-arrow-up','Upload Preset','upload'], ['fa-feather','Post Shayari / Prompt','new-text'], ['fa-list','My text posts','my-texts'], ['fa-chart-line','My dashboard','my-dashboard'], ['fa-fire',`${u.streakCurrent || 0}-day streak · Check in`,'daily-streak'], ['fa-pen-nib','Shayari / Text Prompts','texts-page'], ['fa-crown', u.isPro ? 'Pro Active' : 'Go Pro','pro']]],
      ['Inbox', [['fa-bell','Notifications','notifications'], ['fa-message','Messages','messages']]],
      ['Settings', [['fa-gear','Settings & Security','settings'], theme, ['fa-paper-plane','Telegram link code','telegram-link'], ...(u.role === 'admin' ? [['fa-screwdriver-wrench','Admin Panel','admin-panel']] : [])]],
      help,
      ['Account', [['fa-right-from-bracket','Log out','logout']]]
    ] : [
      ['Account', [['fa-right-to-bracket','Log in','login'], ['fa-user-plus','Create Account','signup']]],
      ['Explore', [['fa-pen-nib','Shayari / Text Prompts','texts-page']]],
      ['Settings', [theme, ['fa-download','Install PresetHub','install']]],
      help
    ];
    const html = groups.map(([title, items], i) => `<details class="menu-group"${i === 0 ? ' open' : ''}><summary>${title}</summary><div class="site-menu-grid">${items.map(([icon,label,action]) => `<button type="button" class="site-menu-item" data-action="${action}"><i class="fas ${icon}" aria-hidden="true"></i><span>${label}</span></button>`).join('')}</div></details>`).join('');
    openModal(`<div class="site-menu"><div class="site-menu-head"><img class="site-menu-logo" src="/assets/images/presethub-p-logo.jpg" alt="PresetHub P logo"><div><span class="eyebrow">PRESETHUB</span><h2>${u ? esc(u.name || u.username || 'Account') : 'Welcome'}</h2><small>${u ? '@'+esc(u.username || 'user') : 'Explore presets and creators'}</small></div></div>${html}</div>`);
  }

  function showSettingsMenu() {
    if (!requireAuth()) return;
    const emailStatus = state.user.emailVerified === false
      ? `<button class="menu-action" data-action="resend-verification"><i class="fas fa-envelope-circle-check"></i><span>Verify email</span></button>`
      : `<div class="settings-status"><i class="fas fa-circle-check" aria-hidden="true"></i><span>Email verified</span></div>`;
    openModal(`<div class="settings-menu">
      <span class="eyebrow">ACCOUNT PREFERENCES</span><h2>Settings &amp; Security</h2>
      <section class="settings-group" aria-labelledby="settings-preferences-title">
        <h3 id="settings-preferences-title">Preferences</h3>
        <div class="settings-menu-grid">
          <button type="button" class="menu-action" data-action="theme"><i class="fas fa-moon"></i><span>Toggle theme</span></button>
          <button type="button" class="menu-action" data-action="enable-notifications"><i class="fas fa-bell"></i><span>Browser notifications</span></button>
          <button type="button" class="menu-action" data-action="notifications"><i class="fas fa-inbox"></i><span>View notifications</span></button>
        </div>
      </section>
      <section class="settings-group" aria-labelledby="settings-security-title">
        <h3 id="settings-security-title">Account &amp; security</h3>
        <div class="settings-menu-grid">
          <button type="button" class="menu-action" data-action="edit-profile"><i class="fas fa-user-pen"></i><span>Edit profile</span></button>
          <button type="button" class="menu-action" data-action="change-password"><i class="fas fa-key"></i><span>Change password</span></button>
          ${emailStatus}
          <button type="button" class="menu-action" data-action="my-data"><i class="fas fa-file-arrow-down"></i><span>Download my data</span></button>
          <button type="button" class="menu-action" data-action="account-help"><i class="fas fa-life-ring"></i><span>Account help</span></button>
          <button type="button" class="menu-action" data-action="delete-account"><i class="fas fa-user-xmark"></i><span>Delete account</span></button>
        </div>
      </section>
    </div>`);
  }

  function requestExit(destination = null) {
    if (!destination) return false;
    window.location.href = destination;
    return true;
  }
  function cancelExit() {
    const box=$('#exitConfirm'); if(box) box.hidden=true;
    state.exitDestination=null;
    if (!$('#overlay')?.classList.contains('active')) document.body.style.overflow='';
  }
  function confirmExit() {
    const destination=state.exitDestination;
    cancelExit();
    allowExitNavigation = true;
    exitGuardArmed = false;
    if (destination) window.location.href=destination;
    else { try { history.go(-2); } catch (_) { history.back(); } }
  }

  // ============ CHAT / MESSAGING ============
  let chatTimer = null;
  async function showChat(userId){
    if(!requireAuth()) return;
    try{
      const r=await api(`/chat/with/${encodeURIComponent(userId)}`);
      const render=()=>{ const box=$('#chatMessages'); if(!box) return; box.innerHTML=(r.messages||[]).map(m=>`<div class="chat-bubble ${m.senderId===state.user.id?'mine':'theirs'}"><p>${esc(m.text)}</p><small>${new Date(m.createdAt).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})}</small></div>`).join('')||'<div class="empty-state">No messages yet.</div>'; box.scrollTop=box.scrollHeight; };
      openModal(`<div class="chat-panel"><div class="chat-head"><button class="chat-profile-link" data-action="profile" data-id="${esc(userId)}"><div class="profile-mini">${avatarTag(r.user.avatar,r.user.name)}<div><b>${esc(r.user.name||r.user.username)}</b><small>@${esc(r.user.username||'user')} · ${Number(r.user.followers||0)} followers</small></div></div></button><button class="icon-action" data-action="close" aria-label="Close chat"><i class="fas fa-xmark"></i></button></div><div id="chatMessages" class="chat-messages"></div><form id="chatForm" data-user="${esc(userId)}" class="chat-form"><input name="text" maxlength="1000" placeholder="Message…" autocomplete="off" required><button class="btn btn-primary"><i class="fas fa-paper-plane"></i></button></form><small class="chat-note">Messages are stored securely in MongoDB and automatically expire after 24 hours.</small></div>`);
      render();
      if(chatTimer) clearInterval(chatTimer);
      chatTimer=setInterval(async()=>{if(document.hidden)return;try{const n=await api(`/chat/with/${encodeURIComponent(userId)}`);r.messages=n.messages||[];render();}catch(_){}} ,2000);
    }catch(e){toast(e.message,'error');}
  }
  // ============ PWA ============
  function installPWA() {
    if (state.installPrompt) {
      state.installPrompt.prompt();
      state.installPrompt.userChoice.finally(() => { state.installPrompt = null; });
    } else {
      toast('Browser menu → Add to Home screen / Install app', 'info');
    }
  }

  function setupInstallPrompt() {
    window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); state.installPrompt = e; });
  }

  // ============ BOOTSTRAP ============
  async function bootstrap() {
    const savedTheme = localStorage.getItem('presethub_theme');
    if (savedTheme === 'dark') document.body.classList.add('dark');
    setupInstallPrompt();
    installExitGuard();
    if (!navigator.onLine) setNetworkState(false, 'Offline — loading your saved PresetHub data');

    try { localStorage.removeItem('presethub_token'); } catch (_) {}
    const authPromise = (async () => {
      try { const r = await api('/auth/me'); state.user = r.user; } catch (_) { state.user = null; }
    })();


    const publicPromise = Promise.all([loadPresets(), loadCategories(), loadCreators(), loadFeatured(), loadAdFeed()]);
    await Promise.allSettled([authPromise, publicPromise]);
    updateAuthUI();
    if (state.user) {
      refreshUnreadNotifications();
      if (state.notificationTimer) clearInterval(state.notificationTimer);
      state.notificationTimer = setInterval(() => { if (!document.hidden) refreshUnreadNotifications(); }, 30000);
      refreshUnreadMessages();
      if (state.messageTimer) clearInterval(state.messageTimer);
      state.messageTimer = setInterval(() => { if (!document.hidden) refreshUnreadMessages(); }, 15000);
    }
    await flushPendingProfile();
    await resumeQueuedUploads();
    if (state.syncTimer) clearInterval(state.syncTimer);
    prefetchOfflineCatalog();

    const params = new URLSearchParams(location.search);
    if (params.get('reset')) {
      const resetToken = params.get('reset');
      // Remove the one-time token from the address bar at once so it does not reach browser history, Referer headers or analytics.
      try { params.delete('reset'); const qs = params.toString(); history.replaceState(history.state, '', location.pathname + (qs ? '?' + qs : '') + location.hash); } catch (_) {}
      openResetPassword(resetToken);
    }
    if (params.get('verify')) {
      const verifyToken = params.get('verify');
      try { params.delete('verify'); const qs = params.toString(); history.replaceState(history.state, '', location.pathname + (qs ? '?' + qs : '') + location.hash); } catch (_) {}
      api('/auth/verify-email', { method: 'POST', body: JSON.stringify({ token: verifyToken }) })
        .then(() => { toast('Email verified. Thank you!'); if (state.user) state.user.emailVerified = true; })
        .catch(err => toast(err.message, 'error', 7000));
    }
    if (params.get('q')) {
      state.query = params.get('q').trim();
      const input = $('#searchInput'); if (input) input.value = state.query;
      await globalSearch(state.query);
      await loadPresets();
    }
    const deepPreset = params.get('preset');
    if (/^[a-f0-9]{24}$/i.test(deepPreset || '')) {
      await showPreset(deepPreset); // the address keeps ?preset=<id>, so a refresh (or the one-time service worker reload) reopens it
    }
    if (params.get('action') === 'search') $('#searchInput')?.focus();
    if (params.get('action') === 'wishlist') showWishlist();
    if (params.get('action') === 'pro') { if (state.user) showProModal(); else openAuth('login'); }
    if (params.get('action') === 'login' && !state.user) openAuth('login');
    if (params.get('action') === 'signup' && !state.user) openAuth('signup');

    const shortcutAction = params.get('action');
    if (shortcutAction === 'upload') {
      if (state.user) openUpload();
      else openAuth('login');
    }
    if (shortcutAction === 'profile') {
      if (state.user) openAccount();
      else openAuth('login');
    }
    if (shortcutAction === 'messages') {
      if (state.user) showMessagesInbox();
      else openAuth('login');
    }
    if (shortcutAction === 'notifications') {
      if (state.user) showNotifications();
      else openAuth('login');
    }
    if (shortcutAction === 'logout') {
      if (state.user) {
        await dropPushSubscription(); try { await api('/auth/logout', { method: 'POST' }); } catch (_) {} try { if (window.caches) (await caches.keys()).filter(k => k.startsWith('presethub-api')).forEach(k => caches.delete(k)); } catch (_) {}
        state.token = '';
        state.user = null;
        announceAuthChange();
        try { localStorage.removeItem('presethub_token'); } catch (_) {}
        updateAuthUI();
        toast('Logged out');
      }
    }
  }

  // ============ EXIT GUARD ============
  // The confirmation appears ONLY when the visitor presses Back/leaves from the Home page's first entry
  // (i.e. they are really about to exit PresetHub). Clicking links, opening pages, refreshing or closing
  // the tab never shows it. Buttons: "Stay" (later) and "Exit".
  let allowExitNavigation = false;
  let exitGuardArmed = false;
  function isHomePage(){ return location.pathname==='/' || location.pathname==='/index.html'; }
  // Kept as a no-op: trapping the Back button breaks navigation and violates Google's spam policy.
  function installExitGuard() {}

  const prefetchedFooterDestinations = new Set();
  function prefetchFooterDestination(e) {
    if (!(e.target instanceof Element)) return;
    const link = e.target.closest('footer.site-footer a[href]');
    if (!link || link.hasAttribute('download') || link.hasAttribute('data-cookie-settings')) return;
    if (navigator.connection?.saveData) return;
    const destination = new URL(link.href, location.href);
    if (destination.origin !== location.origin ||
        (destination.pathname === location.pathname && destination.search === location.search)) return;
    const href = `${destination.pathname}${destination.search}`;
    if (prefetchedFooterDestinations.has(href)) return;
    prefetchedFooterDestinations.add(href);
    const hint = document.createElement('link');
    hint.rel = 'prefetch';
    hint.href = href;
    document.head.appendChild(hint);
  }
  document.addEventListener('pointerover', prefetchFooterDestination, { passive: true });
  document.addEventListener('focusin', prefetchFooterDestination);
  document.addEventListener('touchstart', prefetchFooterDestination, { passive: true });

  // ============ GLOBAL CLICK HANDLER ============
  document.addEventListener('click', async e => {
    const link = e.target.closest('a[href]');
    if (link && !e.defaultPrevented && !e.button && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey &&
        (!link.target || link.target === '_self') && !link.hasAttribute('download')) {
      const url = new URL(link.href, location.href);
      if (url.origin === location.origin) {
        const preset = url.pathname.match(/^\/preset\/([a-f0-9]{24})(?:\/([^/]*))?\/?$/i);
        const profile = url.pathname.match(/^\/profile\/([a-f0-9]{24})(?:\/([^/]*))?\/?$/i);
        if (preset || profile) {
          e.preventDefault();
          openRoute(preset
            ? { type: 'preset', id: preset[1], slug: preset[2], search: url.search, hash: url.hash }
            : { type: 'profile', id: profile[1], slug: profile[2], search: url.search, hash: url.hash });
          return;
        }
      }
    }

    if (e.target.dataset.uploadTab) {
      const tab = e.target.dataset.uploadTab;
      document.querySelectorAll('.upload-tab').forEach(t => t.classList.toggle('active', t.dataset.uploadTab === tab));
      document.querySelectorAll('[data-tab]').forEach(f => { f.hidden = f.dataset.tab !== tab; });
      return;
    }

    if (e.target.closest('[data-share-platform]')) {
      const btn = e.target.closest('[data-share-platform]');
      const platform = btn.dataset.sharePlatform;
      const ok = openSharePlatform(platform, btn.dataset.url, btn.dataset.text, btn.dataset.title);
      if (ok && state.currentPreset) trackShare(state.currentPreset.id, platform);
      return;
    }

    if (e.target.closest('[data-share-copy]')) {
      e.preventDefault(); e.stopPropagation();
      const btn = e.target.closest('[data-share-copy]');
      navigator.clipboard.writeText(btn.dataset.shareCopy).then(() => toast('Link copied!')).catch(() => toast('Copy failed','error'));
      return;
    }

    if (e.target.closest('[data-share-card]')) {
      e.preventDefault(); e.stopPropagation();
      shareCardAction(e.target.closest('[data-share-card]').dataset.shareCard);
      return;
    }

    const el = e.target.closest('[data-action]');
    if (!el) return;
    const action = el.dataset.action;

    if (action === 'close') {
      if (history.state?.phAppRoute) history.back();
      else closeModal();
      return;
    }
    if (action === 'login') { openAuth('login'); return; }
    if (action === 'signup') { openAuth('signup'); return; }
    if (action === 'account') { openAccount(); return; }
    if (action === 'logout') {
      await dropPushSubscription(); try { await api('/auth/logout', { method: 'POST' }); } catch (_) {} try { if (window.caches) (await caches.keys()).filter(k => k.startsWith('presethub-api')).forEach(k => caches.delete(k)); } catch (_) {}
      state.token = ''; state.user = null;
      localStorage.removeItem('presethub_token');
      updateAuthUI(); closeModal(); announceAuthChange(); toast('Logged out');
      return;
    }
    if (action === 'upload') { openUpload(); return; }
    if (action === 'pro') { closeModal(); showProModal(); return; }
    if (action === 'buy-pro') { Promise.resolve(buyPro()).catch(err => toast(err.message || 'Payment could not be started', 'error')); return; }
    if (action === 'texts-page') { window.location.href = '/shayari/'; return; }
    if (action === 'wishlist' || action === 'wishlist-page') {
      action === 'wishlist' ? toggleWishlist(el.dataset.id) : showWishlist();
      return;
    }
    if (action === 'downloads') { showDownloads(); return; }
    if (action === 'notifications') { showNotifications(); return; }
    if (action === 'new-text') {
      if (!requireAuth()) return;
      if (!window.PresetHubTexts) { toast('Still loading, please try again', 'info'); return; }
      closeModal(); window.PresetHubTexts.composer(window.__txAfterPost, el.dataset.category); return;
    }
    if (action === 'my-texts') { showMyTexts(); return; }
    if (action === 'skip-details') {
      const form = el.closest('form');
      const file = form.elements.file.files[0];
      if (!file) { toast('Select a preset file first', 'error'); return; }
      // Keep whatever was typed; fill only what is empty.
      if (!form.elements.name.value.trim()) form.elements.name.value = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 100) || 'My preset';
      if (!form.elements.price.value) form.elements.price.value = '0';
      if (!form.elements.previewImage.files.length) form.elements.beforeImage.value = '';
      form.requestSubmit();
      return;
    }
    if (action === 'edit-text') { editMyText(el.dataset.id); return; }
    if (action === 'delete-text') {
      if (!confirm('Delete this post permanently?')) return;
      try { await api(`/texts/${encodeURIComponent(el.dataset.id)}`, { method: 'DELETE' }); toast('Post deleted'); window.__txAfterPost?.(); showMyTexts(); }
      catch (e) { toast(e.message, 'error'); }
      return;
    }
    if (action === 'enable-notifications') { requestNotificationPermission(); return; }
    if (action === 'open-notification') { const nid=el.dataset.notificationId; if(nid) api(`/users/notifications/read/${encodeURIComponent(nid)}`, {method:'POST'}).catch(()=>{}); const link=el.dataset.link||'/'; closeModal(); if(link.startsWith('/')) { const url=new URL(link,location.origin); const route=url.pathname.match(/^\/(profile|preset)\/([a-f0-9]{24})(?:\/([^/]*))?\/?$/i); if(route) openRoute({type:route[1].toLowerCase(),id:route[2],slug:route[3]}); else if(link==='/'||link.startsWith('/?')) location.href=link; else requestExit(link); } return; }
    if (action === 'read-notifications') {
      if (requireAuth()) {
        await api('/users/notifications/read-all', { method: 'POST' });
        showNotifications();
      }
      return;
    }
    if (action === 'my-profile') { openRoute({ type: 'profile', id: state.user.id, slug: 'creator' }); return; }
    if (action === 'edit-profile') { editProfileModal(); return; }
    if (action === 'change-password') { changePasswordModal(); return; }
    if (action === 'resend-verification') { api('/auth/resend-verification', { method: 'POST', body: '{}' }).then(r => toast(r.alreadyVerified ? 'Your email is already verified.' : 'Verification email sent. Please check your inbox (and spam).')).catch(err => toast(err.message, 'error')); return; }
    if (action === 'telegram-link') { telegramLinkModal(); return; }
    if (action === 'daily-streak') { if (!requireAuth()) return; window.phCheckin && window.phCheckin(); return; }
    if (action === 'my-dashboard') { if (!requireAuth()) return; location.href = '/creator.html'; return; }
    if (action === 'my-data') { downloadMyData(); return; }
    if (action === 'delete-account') { deleteAccountModal(); return; }
    if (action === 'edit-preset') { editPreset(el.dataset.id); return; }
    if (action === 'delete-preset') { deletePreset(el.dataset.id); return; }
    if (action === 'my-shares') { showMyShares(); return; }
    if (action === 'select-preset') {
      const id = String(el.dataset.id);
      if (el.checked) state.selected.add(id); else state.selected.delete(id);
      updateSelectionUI(); return;
    }
    if (action === 'bulk-download') { bulkDownload(); return; }
    if (action === 'clear-selection') { state.selected.clear(); $$('#presetGrid input[data-action=\"select-preset\"]').forEach(x => x.checked = false); updateSelectionUI(); return; }
    if (action === 'comment-like') { likeComment(el.dataset.preset, el.dataset.comment); return; }
    if (action === 'reply-comment') { const f=$('#commentForm'); if(f){ const h=f.querySelector('input[name=parentId]'); if(h) h.value=el.dataset.comment||''; const r=$('#replyingTo'); if(r) r.textContent='Replying to this comment'; f.querySelector('textarea')?.focus(); } return; }
    if (action === 'view-preset') { openRoute({ type: 'preset', id: el.dataset.id, slug: 'preset' }); return; }
    if (action === 'download') { downloadPreset(el.dataset.id); return; }
    if (action === 'like') { likePreset(el.dataset.id); return; }
    if (action === 'share') { sharePreset(el.dataset.id); return; }
    if (action === 'share-stats') { showShareStats(el.dataset.id); return; }
    if (action === 'creator-menu') { openCreatorMenu(el.dataset.id); return; }
    if (action === 'site-menu') { openSiteMenu(); return; }
    if (action === 'messages') { showMessagesInbox(); return; }
    if (action === 'refresh-messages') { showMessagesInbox(); return; }
    if (action === 'cancel-exit') { cancelExit(); return; }
    if (action === 'confirm-exit') { confirmExit(); return; }
    if (action === 'site-about') { requestExit('/about.html'); return; }
    if (action === 'site-contact') { requestExit('/contact.html'); return; }
    if (action === 'site-faq') { requestExit('/faq.html'); return; }
    if (action === 'share-profile') { shareProfile(el.dataset.id); return; }
    if (action === 'invite-referral') {
      const url = `${location.origin}${profileUrl({id: el.dataset.id, username: ''})}`;
      if (navigator.share) { try { await navigator.share({title:'Join PresetHub', text:'Discover creators and Lightroom presets on PresetHub.', url}); } catch (_) {} }
      else { try { await navigator.clipboard.writeText(url); toast('Invite link copied'); } catch (_) { toast('Unable to copy invite link','error'); } }
      return;
    }
    if (action === 'download-profile') { closeModal(); openRoute({ type: 'profile', id: el.dataset.id, slug: 'creator' }); return; }
    if (action === 'profile-wishlist') { showWishlist(); return; }
    if (action === 'copy-link') { try { await navigator.clipboard.writeText(el.dataset.link); toast('Profile link copied'); } catch (_) { toast('Unable to copy link','error'); } return; }
    if (action === 'profile') { openRoute({ type: 'profile', id: el.dataset.id, slug: 'creator' }); return; }
    if (action === 'follow') { follow(el.dataset.id); return; }
    if (action === 'creator-prev') { scrollCreators(-1); return; }
    if (action === 'creator-next') { scrollCreators(1); return; }
    if (action === 'nearby-creators') { enableNearbyCreators(); return; }
    if (action === 'toggle-password') { togglePassword(el); return; }
    if (action === 'account-help') { openAccountHelp(); return; }
    if (action === 'chat') { showChat(el.dataset.id); return; }
    if (action === 'switch-auth') { openAuth(el.dataset.mode); return; }
    if (action === 'otp-resend') { resendOtp(el); return; }
    if (action === 'forgot-password') { openForgotPassword(); return; }
    if (action === 'tag-search') { state.query = el.dataset.tag || ''; state.category=''; $('#searchInput').value=state.query; $('#searchSuggestions')?.setAttribute('hidden',''); updateSearchUrl(state.query); globalSearch(state.query); loadPresets(); return; }
    if (action === 'retry') { refreshPublicData(); return; }
    if (action === 'category') {
      state.query = ''; state.category = el.dataset.category;
      $('#searchInput').value = '';
      $('#searchSuggestions')?.setAttribute('hidden','');
      $('#searchEntityResults')?.setAttribute('hidden','');
      updateSearchUrl('');
      loadPresets();
      return;
    }
    if (action === 'install') { installPWA(); return; }
    if (action === 'admin-panel') {
      if (state.user?.role !== 'admin') return;
      const url = state.user.adminUrl || (await api('/auth/me').catch(() => null))?.user?.adminUrl;
      if (url) location.href = url; else toast('Set ADMIN_PATH (20+ characters) on the server first', 'error');
      return;
    }
    if (action === 'settings') { showSettingsMenu(); return; }
    if (action === 'theme') {
      document.body.classList.toggle('dark');
      localStorage.setItem('presethub_theme', document.body.classList.contains('dark') ? 'dark' : 'light');
      const dark = document.body.classList.contains('dark');
      const icon = el.querySelector('i'); const label = el.querySelector('span');
      if (icon) icon.className = dark ? 'fas fa-sun' : 'fas fa-moon';
      if (label) label.textContent = dark ? 'Light mode' : 'Dark mode';
      return;
    }
  });

  // ============ GLOBAL SUBMIT HANDLER ============
  document.addEventListener('change', e => {
    const input = e.target;
    if (input.id !== 'profileAvatarFile') return;
    const file = input.files?.[0];
    if (!file) return;
    const status = $('#profileAvatarStatus');
    const preview = $('.profile-avatar-preview');
    if (file.size > 5 * 1024 * 1024) {
      input.value = '';
      if (status) status.textContent = 'Photo must be 5MB or smaller.';
      toast('Profile image must be 5MB or smaller.', 'error');
      return;
    }
    if (file.type && !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      input.value = '';
      if (status) status.textContent = 'Choose a JPG, PNG or WEBP image.';
      toast('Only JPG, PNG or WEBP images are allowed.', 'error');
      return;
    }
    if (preview) {
      const previousUrl = preview.dataset.previewUrl;
      if (previousUrl) URL.revokeObjectURL(previousUrl);
      const url = URL.createObjectURL(file);
      preview.dataset.previewUrl = url;
      const img = document.createElement('img');
      img.src = url; img.alt = 'Selected profile image preview';
      preview.replaceChildren(img);
    }
    if (status) status.textContent = `${file.name} · ${(file.size / (1024 * 1024)).toFixed(2)} MB · ready to upload`;
  });
  document.addEventListener('submit', async e => {
    if (e.target.id === 'searchForm') {
      e.preventDefault();
      state.query = $('#searchInput')?.value.trim() || '';
      state.category = '';
      $('#searchSuggestions')?.setAttribute('hidden', '');
      updateSearchUrl(state.query);
      if (state.query) await globalSearch(state.query); else $('#searchEntityResults')?.setAttribute('hidden','');
      await loadPresets();
      document.querySelector('#presets')?.scrollIntoView({behavior:'smooth',block:'start'});
      return;
    }
    if (e.target.id === 'uploadForm') { e.preventDefault(); submitUpload(e.target); return; }
    if (e.target.id === 'textEditForm') {
      e.preventDefault();
      try { await api(`/texts/${encodeURIComponent(e.target.dataset.id)}`, { method: 'PUT', body: JSON.stringify({ text: new FormData(e.target).get('text') }) }); toast('Post updated'); window.__txAfterPost?.(); showMyTexts(); }
      catch (err) { toast(err.message, 'error'); }
      return;
    }
    if (e.target.id === 'bulkUploadForm') { e.preventDefault(); submitBulkUpload(e.target); return; }
    if (e.target.id === 'supportRequestForm') { e.preventDefault(); try { await api('/users/me/support-request',{method:'POST',body:JSON.stringify(Object.fromEntries(new FormData(e.target).entries()))}); closeModal(); toast('Request sent to admin.'); } catch(err) { toast(err.message,'error'); } return; }
    if (e.target.id === 'profileForm') {
      e.preventDefault();
      if (!requireAuth()) return;
      const fd = new FormData(e.target);
      const avatarFile = fd.get('avatarFile');
      const payload = { name: fd.get('name'), username: fd.get('username'), bio: fd.get('bio'), socialLinks: { instagram: fd.get('instagram') || '', youtube: fd.get('youtube') || '', twitter: fd.get('twitter') || '', website: fd.get('website') || '' } };
      try {
        localStorage.setItem('presethub_pending_profile', JSON.stringify({ uid: state.user.id, payload, t: Date.now() }));
        // baseRev = the profile revision this tab last saw; the server answers 409 if it was edited elsewhere in the meantime.
        const r = await api('/auth/profile', { method: 'PUT', body: JSON.stringify({ ...payload, baseRev: state.user.profileRev || 0 }) });
        localStorage.removeItem('presethub_pending_profile'); state.user = r.user; updateAuthUI();
        if (avatarFile instanceof File && avatarFile.size) {
          const id=makeId(); const record={id,kind:'avatar',method:'PUT',path:'/users/me/avatar',token:state.token,name:'profile image',fields:[],files:[{field:'avatar',file:avatarFile}]};
          try {
            await queuePut(record);
            await processQueuedUpload(record, true);
          } catch (queueError) {
            console.warn('Profile image could not be queued; trying direct upload:', queueError.message);
            try {
              uploadProgress('Uploading profile image', 1, 'fa-image');
              const uploaded = await xhrUpload('PUT', record.path, buildFormData(record), state.token, p => uploadProgress('Uploading profile image', p, 'fa-image'));
              state.user = { ...state.user, avatar: uploaded.avatar };
              updateAuthUI();
              updateProfileAvatarPreview(uploaded.avatar);
              hideUploadProgress(700);
              toast('Profile image updated');
            } catch (uploadError) {
              hideUploadProgress(1200);
              toast(`Profile details saved, but the photo could not be uploaded: ${uploadError.message}`, 'error', 7000);
            }
          }
        } else toast('Profile updated');
      } catch (err) {
        if (err.status === 409 && err.code === 'PROFILE_CONFLICT') {
          // Never replay our older copy over the newer one: drop the queued retry and adopt the server's version.
          localStorage.removeItem('presethub_pending_profile');
          if (err.data && err.data.user) { state.user = { ...state.user, ...err.data.user }; updateAuthUI(); }
          toast(err.message, 'error', 7000);
          Promise.resolve(openAccount()).catch(() => {});
          return;
        }
        toast(err.message || 'Profile update failed.', 'error');
      }
      return;
    }
    if (e.target.id === 'editPresetForm') {
      e.preventDefault();
      try {
        const fd = new FormData(e.target);
        const files = []; for (const [k,v] of [...fd.entries()]) if (v instanceof File && v.size) files.push([k,v]);
        const clean = new FormData(); for (const [k,v] of fd.entries()) if (!(v instanceof File)) clean.append(k,v); for (const [k,v] of files) { const out = k === 'file' ? v : await compressImage(v); clean.append(k,out,out.name); }
        const r = await api(`/presets/${e.target.dataset.id}`, { method:'PUT', body: clean });
        toast('Preset updated'); closeModal(); openAccount(); await loadPresets(); await loadFeatured(true);
      } catch(err){ toast(err.message,'error'); }
      return;
    }
    if (e.target.id === 'reviewForm') { e.preventDefault(); submitReview(e.target); return; }
    if (e.target.id === 'commentForm') { e.preventDefault(); submitComment(e.target); return; }
    if (e.target.id === 'chatForm') { e.preventDefault(); try { const fd=new FormData(e.target); await api(`/chat/with/${e.target.dataset.user}`,{method:'POST',body:JSON.stringify({text:fd.get('text')})}); e.target.reset(); await refreshUnreadMessages(); const n=await api(`/chat/with/${e.target.dataset.user}`); const box=$('#chatMessages'); if(box){box.innerHTML=(n.messages||[]).map(m=>`<div class="chat-bubble ${m.senderId===state.user.id?'mine':'theirs'}"><p>${esc(m.text)}</p><small>${new Date(m.createdAt).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})}</small></div>`).join('');box.scrollTop=box.scrollHeight;} } catch(err){toast(err.message,'error');} return; }
  });

  // ============ SEARCH INPUT ============
  document.addEventListener('click', e => {
    const ad = e.target.closest('[data-ad-click]');
    if (ad) api(`/ads/${encodeURIComponent(ad.dataset.adClick)}/click`, { method: 'POST' }).catch(() => {});
  }, { passive: true });

  $('#searchInput')?.addEventListener('input', e => {
    clearTimeout(state.searchTimer);
    state.searchTimer = setTimeout(() => suggestions(e.target.value.trim()), 220);
  });
  document.addEventListener('click', e => {
    if (!e.target.closest('.nav-search')) $('#searchSuggestions')?.setAttribute('hidden', '');
  });

  // ============ FILTERS ============
  $('#priceFilter')?.addEventListener('change', e => { state.price = e.target.value; loadPresets(true, true); });
  $('#sortFilter')?.addEventListener('change', e => { state.sort = e.target.value; loadPresets(true, true); });

  // ============ MODAL CLOSE ============
  $('#overlay')?.addEventListener('click', e => { if (e.target.id === 'overlay') closeModal(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });

  // ============ EXPORTS ============
  window.PresetHub = { showPreset, showProfile, openUpload, openAuth, installPWA, showShareStats, showMessagesInbox, openSiteMenu };

  // CSP-safe image fallbacks (no inline onerror): one capturing listener handles every <img data-ph-img>.
  document.addEventListener('error', e => {
    const t = e.target;
    if (!(t instanceof HTMLImageElement) || !t.dataset.phImg) return;
    const mode = t.dataset.phImg;
    if (mode === 'hide-self') { t.style.display = 'none'; return; }
    if (mode === 'avatar') { t.style.display = 'none'; if (t.nextElementSibling) t.nextElementSibling.hidden = false; return; }
    if (mode === 'hide-media') { t.closest('.home-ad-media')?.remove(); return; }
    if (mode === 'fallback') { if (!t.dataset.fellBack && t.dataset.fallback) { t.dataset.fellBack = '1'; t.src = t.dataset.fallback; } return; }
    if (mode === 'placeholder') {
      t.classList.add('img-failed');
      const w = t.parentElement;
      if (w) { w.classList.add('img-failed-wrap'); w.setAttribute('data-initial', (t.alt || 'P').trim().charAt(0).toUpperCase()); }
    }
  }, true);
  // Password-based account forms (login, signup, reset, change password, delete account).
  document.addEventListener('submit', async (e) => {
    const f = e.target;
    if (!f || !['authForm', 'otpForm', 'forgotForm', 'resetOtpForm', 'resetForm', 'changePasswordForm', 'deleteAccountForm'].includes(f.id)) return;
    e.preventDefault();
    if (f.dataset.submitting === 'true') return;
    f.dataset.submitting = 'true';
    f.setAttribute('aria-busy', 'true');
    const submitButton = f.querySelector('button[type="submit"],button:not([type])');
    const originalButtonHtml = submitButton?.innerHTML;
    if (submitButton) {
      submitButton.disabled = true;
      submitButton.innerHTML = '<i class="fas fa-spinner fa-spin" aria-hidden="true"></i> Please wait…';
    }
    const d = Object.fromEntries(new FormData(f).entries());
    try {
      if (f.id === 'authForm') { await submitAuth(f); return; }
      if (f.id === 'otpForm') {
        const path = f.dataset.purpose === 'signup' ? '/auth/signup/verify' : '/auth/login/verify';
        const r = await api(path, { method: 'POST', body: JSON.stringify({ email: f.dataset.email, otp: String(d.otp || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase() }) });
        state.token = ''; localStorage.removeItem('presethub_token');
        state.user = r.user; updateAuthUI(); closeModal(); announceAuthChange();
        toast(f.dataset.purpose === 'login' ? 'Logged in' : 'Account created');
        await loadPresets(); return;
      }
      if (f.id === 'forgotForm') {
        const r = await api('/auth/request-reset', { method: 'POST', body: JSON.stringify({ email: d.email, captchaToken: d.captchaToken || '', company_website: d.company_website || '' }) });
        if (r.resetMethod === 'otp') { openResetOtpStep(d.email); return; }
        toast('If this email exists, a password reset link was sent.'); closeModal(); return;
      }
      if (f.id === 'resetOtpForm') {
        await api('/auth/reset-password/otp', { method: 'POST', body: JSON.stringify({ email: f.dataset.email, otp: String(d.otp || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase(), password: d.password }) });
        toast('Password updated. Please log in.'); closeModal(); openAuth('login'); return;
      }
      if (f.id === 'resetForm') { await api('/auth/reset-password', { method: 'POST', body: JSON.stringify({ token: d.token, password: d.password }) }); toast('Password updated. Please log in.'); closeModal(); openAuth('login'); return; }
      if (f.id === 'changePasswordForm') { await api('/auth/change-password', { method: 'PUT', body: JSON.stringify({ currentPassword: d.currentPassword, newPassword: d.newPassword }) }); toast('Password changed.'); closeModal(); return; }
      if (f.id === 'deleteAccountForm') {
        if (!window.confirm('Delete your PresetHub account permanently? This cannot be undone.')) return;
        await api('/auth/account', { method: 'DELETE', body: JSON.stringify({ password: d.password }) });
        state.user = null; closeModal(); toast('Your account has been deleted.'); updateAuthUI(); announceAuthChange(); return;
      }
    } catch (err) { resetCaptcha(f); toast(err.message, 'error'); }
    finally {
      f.dataset.submitting = 'false';
      f.removeAttribute('aria-busy');
      if (submitButton && f.isConnected) {
        submitButton.disabled = false;
        submitButton.innerHTML = originalButtonHtml;
      }
    }
  });

  // Ad card clicks: only http(s) links open, in a new tab with noopener.
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-ad-open]');
    if (!el) return;
    const url = el.getAttribute('data-ad-open') || '';
    const id = el.getAttribute('data-ad-id') || '';
    if (id) api(`/ads/${id}/click`, { method: 'POST', body: '{}' }).catch(() => {});
    if (/^https?:\/\//i.test(url)) window.open(url, '_blank', 'noopener');
  });

  window.PresetHubApp = { openAuth: m => openAuth(m || 'login'), toast: (...a) => toast(...a), user: () => state.user, showPro: () => showProModal(), checkout: (endpoint, body) => openCheckout(endpoint, body) };
  // Read by texts.js to place one sponsored card in the Shayari section.
  window.PresetHubAds = { textCard: () => { const list = adsFor('text'); return list.length ? adTextCardHtml(list[list.length > 1 ? 1 : 0]) : ''; } };
  window.addEventListener('DOMContentLoaded', bootstrap);
  window.addEventListener('pageshow', () => { resumeQueuedUploads().catch(()=>{}); });
  window.addEventListener('focus', () => { resumeQueuedUploads().catch(()=>{}); if (navigator.onLine) refreshPublicData(); });
  window.addEventListener('online', () => { setNetworkState(true, 'Back online — syncing latest data…'); resumeQueuedUploads().catch(()=>{}); flushPendingProfile().catch(()=>{}); refreshPublicData(); });
  window.addEventListener('offline', () => setNetworkState(false, 'Network disconnected — showing saved data'));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    resumeQueuedUploads().catch(()=>{});
    // Polling is paused while the tab is hidden: catch up as soon as the user comes back.
    if (state.user) { refreshUnreadNotifications(); refreshUnreadMessages(); }
  });
})();

// ============ ANTI-TAMPERING & SECURITY ============
(function() {
  // डेवलपर टूल्स को ब्लॉक करने का प्रयास (सिर्फ बेसिक प्रोटेक्शन)
  document.addEventListener('contextmenu', function(e) {
    // e.preventDefault(); // अगर आप राइट-क्लिक पूरी तरह बंद करना चाहते हैं तो इसे अनकमेंट करें
  });

  // अगर कोई विज्ञापन कोड हटाता है तो पेज को रीफ्रेश करने का लूप
  let adCheckCount = 0;
  // Runs only while the tab is visible and stops for good after the first warning (it used to poll every 3 s forever, even in background tabs).
  const adCheckTimer = setInterval(() => {
    if (document.hidden) return;
    const adIns = document.querySelectorAll('.adsbygoogle');
    if (adIns.length === 0 && document.body.contains(document.querySelector('#presetGrid'))) {
      adCheckCount++;
      if (adCheckCount > 5) {
        console.warn("AdSense Block Detected. Please disable AdBlocker.");
        clearInterval(adCheckTimer);
      }
    } else {
      adCheckCount = 0;
    }
  }, 3000);
})();
/* PresetHub admin: Site controls & security (Super Admin). Maintenance mode, IP block list, sign-out-all, environment health. */
(() => {
  'use strict';
  const API = location.origin + '/api/admin';
  const $ = s => document.querySelector(s);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const csrf = () => { const m = document.cookie.match(/(?:^|; )ph_csrf=([^;]+)/); return m ? decodeURIComponent(m[1]) : ''; };
  async function api(path, opts = {}) {
    const method = String(opts.method || 'GET').toUpperCase();
    const headers = new Headers(opts.headers || {});
    if (method !== 'GET') { const c = csrf(); if (c) headers.set('X-CSRF-Token', c); }
    if (opts.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
    const r = await fetch(API + path, { ...opts, headers, credentials: 'same-origin' });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `Request failed (${r.status})`);
    return d;
  }
  function note(text, type = 'success') {
    const box = $('#message'); if (!box) return;
    box.innerHTML = `<i class="fas ${type === 'error' ? 'fa-circle-exclamation' : 'fa-circle-check'}"></i><span>${esc(text)}</span><button type="button" aria-label="Close">×</button>`;
    box.className = `admin-message ${type}`;
    box.querySelector('button').onclick = () => { box.className = ''; };
    clearTimeout(note.t); note.t = setTimeout(() => { box.className = ''; }, 6000);
  }
  const BADGE = { set: ['ok', 'Set'], missing: ['bad', 'Missing'], placeholder: ['bad', 'Placeholder'], weak: ['warn', 'Weak'] };

  function render(d) {
    const box = $('#controlsBox'); if (!box) return;
    const groups = {};
    d.env.items.forEach(i => { (groups[i.group] = groups[i.group] || []).push(i); });
    const problems = d.env.items.filter(i => i.level !== 'optional' && i.status !== 'set');
    box.innerHTML = `
      <div class="ctl-grid">
        <div class="ctl-card">
          <h3>Maintenance (read-only) mode</h3>
          <p class="muted">When ON, visitors can browse but cannot sign up, upload or buy. Login, payment confirmations and this admin panel keep working.</p>
          <label class="ctl-row"><input type="checkbox" id="mtOn" ${d.maintenance.on ? 'checked' : ''}> <b>Maintenance mode ON</b></label>
          <input id="mtMsg" maxlength="300" placeholder="Message shown to visitors" value="${esc(d.maintenance.message || '')}">
          <button class="btn btn-sm" id="mtSave" type="button">Save</button>
        </div>
        <div class="ctl-card">
          <h3>Block an IP address</h3>
          <p class="muted">Your IP: <code>${esc(d.you.ip)}</code> (cannot be blocked). Blocked visitors get "Access denied" on every page.</p>
          <input id="ipVal" placeholder="e.g. 203.0.113.7" autocomplete="off">
          <input id="ipWhy" maxlength="200" placeholder="Reason (optional)">
          <select id="ipHours"><option value="0">Permanent</option><option value="24">24 hours</option><option value="168">7 days</option><option value="720">30 days</option></select>
          <button class="btn btn-sm" id="ipBlock" type="button">Block IP</button>
          <div class="ctl-list">${d.blockedIps.length ? d.blockedIps.map(b => `<div class="ctl-item"><span><code>${esc(b.ip)}</code> ${esc(b.reason || '')}<br><small>${esc(b.by || '')} · ${b.expiresAt ? 'until ' + new Date(b.expiresAt).toLocaleString('en-IN') : 'permanent'}</small></span><button class="btn btn-sm btn-outline" data-unblock="${esc(b.ip)}" type="button">Unblock</button></div>`).join('') : '<small class="muted">No blocked IPs.</small>'}</div>
        </div>
        <div class="ctl-card ctl-danger">
          <h3>Emergency: sign everyone out</h3>
          <p class="muted">Use after a suspected leak. Every user (not you) must log in again. Type <b>LOGOUT</b> to confirm.</p>
          <input id="outConfirm" placeholder="LOGOUT" autocomplete="off">
          <button class="btn btn-sm btn-danger" id="outAll" type="button">Sign out all users</button>
          <p class="muted">Admin URL: ${d.adminPathHidden ? '<b>hidden</b> (ADMIN_PATH is set)' : 'public <code>/admin.html</code>. Set <code>ADMIN_PATH</code> in Render to hide it.'}</p>
        </div>
      </div>
      <h3 style="margin-top:18px">Environment health ${problems.length ? `<span class="ctl-pill bad">${problems.length} to fix</span>` : '<span class="ctl-pill ok">All good</span>'}</h3>
      <p class="muted">Shows only whether each setting exists. Values are never shown. Change them in Render → Environment.</p>
      <div class="ctl-env">${Object.entries(groups).map(([g, items]) => `<div class="ctl-card"><h4>${esc(g)}</h4>${items.map(i => { const b = BADGE[i.status] || ['bad', i.status]; return `<div class="ctl-item"><span><code>${esc(i.name)}</code><br><small>${esc(i.why)}${i.level === 'optional' ? ' · optional' : ''}</small></span><span class="ctl-pill ${b[0]}">${b[1]}</span></div>`; }).join('')}</div>`).join('')}</div>`;
  }

  async function load() {
    try { render(await api('/controls')); }
    catch (e) { const box = $('#controlsBox'); if (box) box.innerHTML = `<p class="muted">${esc(e.message)}${/role/i.test(e.message) ? '' : ''}</p>`; }
  }
  document.addEventListener('click', async e => {
    const t = e.target.closest('button'); if (!t) return;
    try {
      if (t.id === 'mtSave') { await api('/controls/maintenance', { method: 'PUT', body: JSON.stringify({ on: $('#mtOn').checked, message: $('#mtMsg').value }) }); note('Maintenance settings saved.'); load(); }
      else if (t.id === 'ipBlock') { await api('/controls/block-ip', { method: 'POST', body: JSON.stringify({ ip: $('#ipVal').value, reason: $('#ipWhy').value, hours: $('#ipHours').value }) }); note('IP blocked.'); load(); }
      else if (t.dataset.unblock) { await api('/controls/unblock-ip', { method: 'POST', body: JSON.stringify({ ip: t.dataset.unblock }) }); note('IP unblocked.'); load(); }
      else if (t.id === 'outAll') { if (!confirm('Sign out ALL users now?')) return; const r = await api('/controls/logout-all', { method: 'POST', body: JSON.stringify({ confirm: $('#outConfirm').value.trim() }) }); note(`${r.signedOut} user(s) signed out.`); $('#outConfirm').value = ''; }
      else if (t.dataset.userLogout) { if (!confirm('Sign this user out of every device?')) return; await api(`/users/${encodeURIComponent(t.dataset.userLogout)}/force-logout`, { method: 'POST', body: '{}' }); note('User signed out of all devices.'); }
    } catch (err) { note(err.message, 'error'); }
  });
  load();
})();

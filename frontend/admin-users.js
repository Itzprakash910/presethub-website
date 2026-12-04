/* PresetHub admin: per-user "Manage" window - role, Pro plan, block, delete, reset, sign-out. Server checks every permission again. */
(() => {
  'use strict';
  const API = location.origin + '/api/admin';
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const csrf = () => { const m = document.cookie.match(/(?:^|; )ph_csrf=([^;]+)/); return m ? decodeURIComponent(m[1]) : ''; };
  async function api(path, opts = {}) {
    const headers = new Headers({ 'Content-Type': 'application/json', 'X-CSRF-Token': csrf() });
    const r = await fetch(API + path, { ...opts, headers, credentials: 'same-origin' });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `Request failed (${r.status})`);
    return d;
  }
  function note(text, type = 'success') {
    const box = document.querySelector('#message'); if (!box) return;
    box.innerHTML = `<i class="fas ${type === 'error' ? 'fa-circle-exclamation' : 'fa-circle-check'}"></i><span>${esc(text)}</span>`;
    box.className = `admin-message ${type}`; clearTimeout(note.t); note.t = setTimeout(() => { box.className = ''; }, 6000);
  }
  const d8 = v => v ? new Date(v).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
  let modal = null, lastFocus = null;
  function close() { if (modal) { modal.remove(); modal = null; document.removeEventListener('keydown', onKey); lastFocus?.focus?.(); } }
  function onKey(e) { if (e.key === 'Escape') close(); }

  function open(id) {
    const x = (window.__adminUsers || {})[id]; if (!x) return;
    lastFocus = document.activeElement; close();
    const proOn = x.subscription?.expiry && new Date(x.subscription.expiry) > new Date();
    const isAdmin = x.role === 'admin', blocked = x.status === 'blocked' || x.status === 'deactivated';
    const rows = [
      ['Name', x.name], ['Username', '@' + (x.username || '')], ['Email', x.email], ['User ID', x.id],
      ['Role', isAdmin ? `admin (${x.adminRole || 'super'})` : 'user'], ['Status', x.status || 'active'],
      ['Pro plan', proOn ? `${x.subscription.plan || 'pro'} until ${d8(x.subscription.expiry)}` : 'Free'],
      ['Presets (approved / all)', `${x.stats?.approvedPresets ?? 0} / ${x.stats?.totalPresets ?? 0}`],
      ['Views · Downloads · Likes', `${x.stats?.views ?? 0} · ${x.stats?.downloads ?? 0} · ${x.stats?.likes ?? 0}`],
      ['Creator earnings', '₹' + Number(x.stats?.creatorRevenue || 0).toFixed(0)],
      ['Paid orders · Spent', `${x.stats?.paidOrders ?? 0} · ₹${Number(x.stats?.totalSpent || 0).toFixed(0)}`],
      ['Joined', d8(x.createdAt)], ['Last active', d8(x.lastActive)]
    ];
    modal = document.createElement('div');
    modal.className = 'um-backdrop';
    modal.innerHTML = `<div class="um-box" role="dialog" aria-modal="true" aria-label="Manage user">
      <div class="um-head"><div><h3>${esc(x.name || x.username)}</h3><small>${esc(x.email)}</small></div><button class="btn btn-sm btn-outline" data-um-close type="button" aria-label="Close">✕</button></div>
      <div class="um-grid">${rows.map(r => `<div><small>${esc(r[0])}</small><b>${esc(r[1] ?? '—')}</b></div>`).join('')}</div>

      <div class="um-sec"><h4>Admin access</h4>
        <p class="muted">Give this person admin power, change their role, or take it away. (Super Admin only.)</p>
        <div class="um-row"><select id="umRole">
          <option value="none"${!isAdmin ? ' selected' : ''}>Normal user (no admin)</option>
          ${['super', 'operations', 'finance', 'marketing', 'support'].map(r => `<option value="${r}"${isAdmin && (x.adminRole || 'super') === r ? ' selected' : ''}>${r}${r === 'super' ? ' (everything)' : ''}</option>`).join('')}
        </select><button class="btn btn-sm" data-um-role="${esc(x.id)}" type="button">Apply role</button></div>
      </div>

      <div class="um-sec"><h4>Pro plan</h4>
        <p class="muted">Adds days on top of any time they already have. A negative number removes days.</p>
        <div class="um-row">
          <button class="btn btn-sm btn-outline" data-um-pro="30" data-id="${esc(x.id)}" type="button">+30 days</button>
          <button class="btn btn-sm btn-outline" data-um-pro="90" data-id="${esc(x.id)}" type="button">+90 days</button>
          <button class="btn btn-sm btn-outline" data-um-pro="365" data-id="${esc(x.id)}" type="button">+1 year</button>
          <input id="umDays" type="number" min="-3650" max="3650" placeholder="days" style="width:90px">
          <button class="btn btn-sm" data-um-pro="custom" data-id="${esc(x.id)}" type="button">Apply</button>
          ${proOn ? `<button class="btn btn-sm btn-danger" data-um-pro="-3650" data-id="${esc(x.id)}" type="button">Remove Pro</button>` : ''}
        </div>
      </div>

      <div class="um-sec"><h4>Account</h4><div class="um-row">
        <button class="btn btn-sm btn-outline" data-user-details="${esc(x.id)}" type="button">Full details</button>
        <button class="btn btn-sm btn-outline" data-user-notify="${esc(x.id)}" type="button">Send notification</button>
        <button class="btn btn-sm btn-outline" data-user-reset="${esc(x.id)}" type="button">Reset password</button>
        <button class="btn btn-sm btn-outline" data-user-logout="${esc(x.id)}" type="button">Sign out everywhere</button>
        ${!isAdmin ? `<button class="btn btn-sm ${blocked ? 'btn-outline' : 'btn-danger'}" data-user-status="${esc(x.id)}" data-next-status="${blocked ? 'active' : 'blocked'}" type="button">${blocked ? 'Activate account' : 'Block account'}</button>
        <button class="btn btn-sm btn-danger" data-user-delete="${esc(x.id)}" type="button">Delete user</button>` : '<small class="muted">Admins cannot be blocked or deleted here. Remove their admin role first.</small>'}
      </div></div></div>`;
    document.body.appendChild(modal);
    document.addEventListener('keydown', onKey);
    modal.querySelector('[data-um-close]').focus();
  }

  document.addEventListener('click', async e => {
    const t = e.target.closest('button,[data-user-manage]'); if (!t) return;
    if (modal && e.target === modal) return close();
    try {
      if (t.dataset.userManage) return open(t.dataset.userManage);
      if (t.hasAttribute('data-um-close')) return close();
      if (t.dataset.umRole) {
        const role = modal.querySelector('#umRole').value;
        if (!confirm(role === 'none' ? 'Remove admin access from this user?' : `Make this user admin with role "${role}"?`)) return;
        await api(`/users/${encodeURIComponent(t.dataset.umRole)}/admin-role`, { method: 'PUT', body: JSON.stringify({ adminRole: role }) });
        note('Role updated.'); close(); window.__reloadAdminUsers?.();
      } else if (t.dataset.umPro) {
        const days = t.dataset.umPro === 'custom' ? parseInt(modal.querySelector('#umDays').value, 10) : parseInt(t.dataset.umPro, 10);
        if (!days) return note('Enter the number of days (not 0).', 'error');
        if (days < 0 && !confirm('Remove Pro time from this user?')) return;
        await api(`/users/${encodeURIComponent(t.dataset.id)}/pro`, { method: 'POST', body: JSON.stringify({ days }) });
        note(days > 0 ? `Added ${days} day(s) of Pro.` : 'Pro time reduced.'); close(); window.__reloadAdminUsers?.();
      } else if (modal && modal.contains(t) && /^(userStatus|userDelete|userReset|userNotify|userDetails|userLogout)$/.test(Object.keys(t.dataset).find(k => k.startsWith('user')) || '')) {
        // These buttons are handled by admin.js / admin-controls.js; just close this window right after.
        setTimeout(close, 50);
      }
    } catch (err) { note(err.message, 'error'); }
  });
})();

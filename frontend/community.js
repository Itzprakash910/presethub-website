/* Home section: preset of the week, suggestions, unfinished uploads, request board and "coming soon". */
(() => {
  const box = document.getElementById('community');
  if (!box) return;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const call = async (path, options = {}) => {
    const res = await fetch(`/api/community${path}`, { credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, ...options });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'कृपया login करके दोबारा कोशिश करें');
    return data;
  };
  const toast = m => window.PresetHubApp?.toast(m);
  const tile = p => `<button type="button" class="cm-tile" data-action="view-preset" data-id="${esc(p.id)}">${p.image ? `<img src="${esc(p.image)}" alt="${esc(p.name)}" loading="lazy">` : ''}<strong>${esc(p.name)}</strong><small>${esc(p.author)}</small></button>`;
  async function load() {
    try {
      const [all, me] = await Promise.all([call(''), window.PresetHubApp?.user() ? call('/me').catch(() => null) : null]);
      box.querySelector('[data-cm="weekly"]').innerHTML = all.weekly ? `<h3>🏆 इस हफ़्ते का Best Preset</h3><div class="cm-row">${tile(all.weekly)}</div>` : '';
      box.querySelector('[data-cm="foryou"]').innerHTML = me?.forYou?.length ? `<h3>✨ आपके लिए</h3><div class="cm-row">${me.forYou.map(tile).join('')}</div>` : '';
      box.querySelector('[data-cm="drafts"]').innerHTML = me?.drafts?.length ? `<h3>📝 Details बाकी हैं</h3>${me.drafts.map(d => `<p class="cm-item"><span>${esc(d.name)}</span><button type="button" class="btn btn-outline btn-sm" data-action="edit-preset" data-id="${esc(d.id)}">भरें</button></p>`).join('')}` : '';
      box.querySelector('[data-cm="requests"]').innerHTML = all.requests.map(r => `<p class="cm-item"><span>${esc(r.text)} <small>— ${esc(r.author)}</small></span><button type="button" class="btn btn-outline btn-sm" data-vote="${esc(r.id)}">▲ ${Number(r.votes)}</button><button type="button" class="btn btn-outline btn-sm" data-remove="${esc(r.id)}" aria-label="Delete request">✕</button></p>`).join('') || '<p>अभी कोई request नहीं है।</p>';
    } catch (_) {}
  }
  box.addEventListener('submit', async e => {
    e.preventDefault();
    try { await call('/requests', { method: 'POST', body: JSON.stringify({ text: e.target.elements.text.value }) }); e.target.reset(); toast('Request जुड़ गई'); load(); }
    catch (err) { toast(err.message); }
  });
  box.addEventListener('click', async e => {
    const btn = e.target.closest('[data-vote], [data-remove]');
    if (!btn) return;
    try {
      if (btn.dataset.vote) await call(`/requests/${btn.dataset.vote}/vote`, { method: 'POST' });
      else await call(`/requests/${btn.dataset.remove}`, { method: 'DELETE' });
      load();
    } catch (err) { toast(err.message); }
  });
  // Wait a moment so the login check can finish before asking for personal suggestions.
  setTimeout(load, 2500);
})();

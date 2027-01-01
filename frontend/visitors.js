/* Footer visitor counter: each browser is counted once a day. */
(async () => {
  const box = document.querySelector('[data-visitors]');
  document.querySelector('.footer-dp img')?.addEventListener('error', e => e.target.replaceWith('OA'));
  if (!box) return;
  const day = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  let counted = false;
  try { counted = localStorage.getItem('ph_visit_day') === day; } catch (_) {}
  try {
    const res = await fetch('/api/visitors', { method: counted ? 'GET' : 'POST', credentials: 'same-origin' });
    if (!res.ok) return;
    const { total, today } = await res.json();
    try { localStorage.setItem('ph_visit_day', day); } catch (_) {}
    box.textContent = `👥 कुल विज़िटर: ${total.toLocaleString('en-IN')} · आज: ${today.toLocaleString('en-IN')}`;
    box.hidden = false;
  } catch (_) {}
})();

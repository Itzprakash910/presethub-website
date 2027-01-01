/* Copy buttons for the ready-made wishes; the optional name goes in front. */
document.getElementById('wishes')?.addEventListener('click', async e => {
  const btn = e.target.closest('[data-copy]');
  if (!btn) return;
  const name = document.getElementById('wishName').value.trim();
  const text = (name ? `${name}, ` : '') + btn.previousElementSibling.textContent;
  try { await navigator.clipboard.writeText(text); btn.textContent = 'Copied!'; }
  catch (_) { btn.textContent = 'Copy नहीं हुआ'; }
  setTimeout(() => { btn.textContent = 'Copy'; }, 1500);
});

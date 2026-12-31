/* Applies the saved light/dark choice on every page, and follows changes made in another tab. */
(() => {
  const apply = () => { try { document.body.classList.toggle('dark', localStorage.getItem('presethub_theme') === 'dark'); } catch (_) {} };
  apply();
  window.addEventListener('storage', e => { if (e.key === 'presethub_theme') apply(); });
})();

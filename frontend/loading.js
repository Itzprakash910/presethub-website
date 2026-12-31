/* Loading feedback for every API call: a thin bar at the top, and a spinner on the button that started a save. */
(() => {
  const realFetch = window.fetch.bind(window);
  let active = 0, timer, click = { el: null, at: 0 };
  const bar = document.createElement('div');
  bar.id = 'topLoader'; bar.setAttribute('aria-hidden', 'true');
  document.body.appendChild(bar);
  document.addEventListener('click', e => { click = { el: e.target.closest('button'), at: Date.now() }; }, true);
  window.fetch = (input, options) => {
    const url = String(input?.url || input);
    // Background polling stays silent.
    if (!url.includes('/api/') || /notifications|unread|push/.test(url)) return realFetch(input, options);
    const method = String(options?.method || input?.method || 'GET').toUpperCase();
    const btn = method !== 'GET' && Date.now() - click.at < 500 ? click.el : null;
    btn?.classList.add('is-loading'); btn?.setAttribute('aria-busy', 'true');
    if (++active === 1) timer = setTimeout(() => bar.classList.add('show'), 200);
    return realFetch(input, options).finally(() => {
      btn?.classList.remove('is-loading'); btn?.removeAttribute('aria-busy');
      if (--active === 0) { clearTimeout(timer); bar.classList.remove('show'); }
    });
  };
})();

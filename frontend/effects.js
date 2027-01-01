/* Light animations: cards fade up, likes burst into hearts, copy buttons show a tick. */
(() => {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const CARDS = '.preset-card:not(.skel-card), .creator-card, [data-text-card], .wish-cat';
  if ('IntersectionObserver' in window) {
    const seen = new IntersectionObserver(entries => entries.forEach(e => {
      if (!e.isIntersecting) return;
      e.target.classList.add('fx-in'); seen.unobserve(e.target);
    }), { rootMargin: '0px 0px -30px' });
    const watch = () => document.querySelectorAll(CARDS).forEach(el => {
      if (el.dataset.fx) return;
      el.dataset.fx = '1'; el.classList.add('fx-wait'); seen.observe(el);
    });
    watch();
    new MutationObserver(watch).observe(document.body, { childList: true, subtree: true });
  }
  document.addEventListener('click', e => {
    const like = e.target.closest('[data-action="like"], [data-t-action="like"]');
    if (like) {
      const box = like.getBoundingClientRect();
      for (let i = 0; i < 6; i++) {
        const heart = document.createElement('span');
        heart.className = 'fx-heart'; heart.textContent = '❤'; heart.setAttribute('aria-hidden', 'true');
        heart.style.left = `${box.left + box.width / 2}px`; heart.style.top = `${box.top + box.height / 2}px`;
        heart.style.setProperty('--x', `${Math.round(Math.cos(i * Math.PI / 3) * 34)}px`);
        heart.style.setProperty('--y', `${Math.round(Math.sin(i * Math.PI / 3) * 34)}px`);
        document.body.appendChild(heart);
        setTimeout(() => heart.remove(), 600);
      }
    }
    const copy = e.target.closest('[data-t-action="copy"], [data-copy]');
    if (copy) { copy.classList.add('fx-copied'); setTimeout(() => copy.classList.remove('fx-copied'), 1200); }
  }, true);
})();

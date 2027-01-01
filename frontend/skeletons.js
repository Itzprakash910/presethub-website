/* Shimmer placeholders while the home page loads. The real renderers overwrite them with innerHTML. */
(() => {
  const sections = { categories: ['chip', 5], featuredGrid: ['card', 4], presetGrid: ['card', 6], creators: ['card', 3], textGrid: ['text', 3] };
  Object.entries(sections).forEach(([id, [type, count]]) => {
    const box = document.getElementById(id);
    if (!box || box.childElementCount) return;
    box.innerHTML = `<div class="ph-skel ph-skel-${type}" aria-hidden="true">${'<i></i>'.repeat(count)}</div>`;
  });
  // Never shimmer forever: after 15 seconds offer a retry.
  setTimeout(() => document.querySelectorAll('.ph-skel').forEach(el => {
    el.outerHTML = '<div class="ph-retry">लोड होने में समय लग रहा है। <button type="button" class="btn btn-outline btn-sm" data-retry>दोबारा कोशिश करें</button></div>';
  }), 15000);
  document.addEventListener('click', e => { if (e.target.closest('[data-retry]')) location.reload(); });
})();

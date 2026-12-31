/* "Back" returns to the previous PresetHub page; if the visitor came from elsewhere it goes home. */
document.querySelector('[data-back]')?.addEventListener('click', e => {
  if (history.length > 1 && document.referrer.startsWith(location.origin + '/')) { e.preventDefault(); history.back(); }
});

/* Before / after slider: the range input decides how much of the "before" photo shows. */
document.addEventListener('input', e => {
  if (e.target.classList?.contains('ba-range')) e.target.parentElement.style.setProperty('--pos', `${e.target.value}%`);
});

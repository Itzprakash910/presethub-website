/* AdSense queue init (external so the strict CSP allows it). */
(() => {
  const config = window.PresetHubAdsConfig || {};
  const slot = document.querySelector('.adsbygoogle[data-ad-slot-key="home"]');
  if (!slot || !config.client || !config.homeSlot) return;
  slot.dataset.adClient = config.client;
  slot.dataset.adSlot = config.homeSlot;
  (window.adsbygoogle = window.adsbygoogle || []).push({});
})();

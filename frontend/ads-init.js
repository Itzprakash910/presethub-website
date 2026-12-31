/* Fills every <ins data-ad-slot-key> with its unit id from /ads-config.js (external so the CSP allows it). */
(() => {
  const config = window.PresetHubAdsConfig || {};
  if (!config.client || Number(localStorage.getItem('ph_pro_until') || 0) > Date.now()) return;
  document.querySelectorAll('ins.adsbygoogle[data-ad-slot-key]').forEach(slot => {
    const id = config[`${slot.dataset.adSlotKey}Slot`];
    if (!id) return;
    slot.dataset.adClient = config.client;
    slot.dataset.adSlot = id;
    (window.adsbygoogle = window.adsbygoogle || []).push({});
  });
})();

/* Until the visitor allows advertising cookies, ask AdSense for non-personalised ads only. */
(() => {
  let allowed = false;
  try { allowed = !!JSON.parse(localStorage.getItem('presethub_cookie_consent_v2') || 'null')?.ads; } catch (_) {}
  (window.adsbygoogle = window.adsbygoogle || []).requestNonPersonalizedAds = allowed ? 0 : 1;
})();

/* Compact footer for server-rendered pages (preset, shayari, lists, profiles). */
const SITE_FOOTER = `<footer class="site-footer compact-footer">
  <div class="container footer-grid">
    <div class="footer-brand">
      <a class="logo footer-logo" href="/" aria-label="PresetHub home"><img class="brand-logo" src="/assets/images/presethub-p-logo.jpg" alt="PresetHub P logo">Preset<span>Hub</span></a>
      <p>Discover, preview, download and share Lightroom presets from creators around the world.</p>
      <a href="/contact.html">Contact PresetHub</a>
    </div>
    <div class="footer-col"><h3>Legal &amp; support</h3><ul>
      <li><a href="/privacy.html">Privacy Policy</a></li>
      <li><a href="/terms.html">Terms</a></li>
      <li><a href="/cookies.html">Cookie Policy</a></li>
      <li><a href="/refund-policy.html">Refund &amp; Shipping</a></li>
      <li><a href="/copyright-policy.html">Copyright &amp; Takedown</a></li>
      <li><a href="/community-guidelines.html">Community Guidelines</a></li>
      <li><a href="/.well-known/security.txt">Security</a></li>
      <li><a href="#" data-cookie-settings>Cookie settings</a></li>
    </ul></div>
  </div>
  <div class="container footer-bottom"><span>© PresetHub</span><span>Made for photographers <i class="fas fa-camera" aria-hidden="true"></i></span></div>
</footer>`;

module.exports = { SITE_FOOTER };

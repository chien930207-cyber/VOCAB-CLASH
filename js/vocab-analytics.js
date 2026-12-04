/* VOCAB CLASH - Google Analytics 4 (GA4) integration.
 * Inactive until a valid G-XXXXXXXXXX Measurement ID is set in
 * <meta name="vocab-ga-id" content="..."> or window.VOCAB_CLASH_CONFIG.gaMeasurementId.
 */
(function (root) {
  'use strict';

  const doc = root.document;
  if (!doc) return;

  const metaId = doc.querySelector('meta[name="vocab-ga-id"]')?.content?.trim() || '';
  const cfg = root.VOCAB_CLASH_CONFIG || {};
  const measurementId = String(cfg.gaMeasurementId || metaId || '').trim();
  const validId = /^G-[A-Z0-9]{6,20}$/i.test(measurementId);
  const isLocalHost = ['localhost', '127.0.0.1', '[::1]'].includes(root.location.hostname);
  const allowedOrigin = root.location.protocol === 'https:' || (cfg.gaAllowLocal === true && root.location.protocol === 'http:');
  const enabled = validId && allowedOrigin && (!isLocalHost || cfg.gaAllowLocal === true);

  let initialized = false;
  let lastView = '';

  function ensureGtag() {
    if (!enabled || initialized) return;
    initialized = true;
    root.dataLayer = root.dataLayer || [];
    root.gtag = root.gtag || function () { root.dataLayer.push(arguments); };
    if (root.__vcGaConfigured !== measurementId) {
      root.gtag('js', new Date());
      root.gtag('config', measurementId, {
        send_page_view: true,
        anonymize_ip: true,
        allow_google_signals: false,
        allow_ad_personalization_signals: false
      });
      root.__vcGaConfigured = measurementId;
    }

    if (doc.querySelector('script[src*="googletagmanager.com/gtag/js"]')) return;

    const loadScript = () => {
      if (root.VocabFullReset?.active) return;
      const s = doc.createElement('script');
      s.async = true;
      s.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(measurementId);
      doc.head.appendChild(s);
    };

    if (doc.readyState === 'complete') loadScript();
    else root.addEventListener('load', loadScript, { once: true });
  }

  function track(eventName, params = {}) {
    if (!enabled) return false;
    ensureGtag();
    try {
      const clean = {};
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== null && v !== '') clean[k] = v;
      }
      root.gtag('event', eventName, clean);
      return true;
    } catch (_) {
      return false;
    }
  }

  function onViewChange() {
    const view = doc.body?.dataset?.view || '';
    if (!view || view === lastView) return;
    lastView = view;
    track('screen_view', {
      app_name: 'VOCAB CLASH',
      screen_name: view
    });
  }

  if (enabled) {
    ensureGtag();
    if (doc.body) {
      new MutationObserver(onViewChange).observe(doc.body, {
        attributes: true,
        attributeFilter: ['data-view']
      });
      onViewChange();
    }
    root.addEventListener('vocab-prompt-presented', e => {
      const d = e.detail || {};
      track('engagement_prompt', { prompt_kind: d.kind, prompt_source: d.source });
    });
    root.addEventListener('appinstalled', () => {
      track('pwa_installed');
    });
  }

  root.VocabAnalytics = Object.freeze({
    get enabled() { return enabled; },
    get measurementId() { return validId ? measurementId : ''; },
    track
  });
})(typeof globalThis !== 'undefined' ? globalThis : this);

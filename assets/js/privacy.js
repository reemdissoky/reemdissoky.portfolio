/* Reem Dissoky — optional first-party analytics preferences.
   No Google Analytics resource is requested until an affirmative choice. */
(() => {
  'use strict';

  const ID = 'G-HLHS3ME3RG';
  const LIVE = 'https://reem.marketing';
  const STORAGE = 'rd.analytics.consent.v1';
  const DISABLE = 'ga-disable-' + ID;
  const doc = document;
  const rtl = doc.documentElement.lang.toLowerCase().startsWith('ar');
  const words = rtl ? {
    title: 'تفضيلات الخصوصية',
    description: 'يساعدني التحليل الاختياري للزيارات على فهم الصفحات الأكثر فائدة. إذا سمحت به، سيستخدم Google Analytics ملفات تعريف الارتباط ويجمع معلومات عن زيارتك. يمكنك الرفض والمتابعة أو تغيير اختيارك في أي وقت.',
    allow: 'السماح بالتحليلات',
    decline: 'الرفض',
    notice: 'إشعار الخصوصية',
    accepted: 'تم السماح بالتحليلات الاختيارية.',
    refused: 'تم إيقاف التحليلات الاختيارية.'
  } : {
    title: 'Privacy preferences',
    description: 'Optional analytics helps me understand which pages are useful. If you allow it, Google Analytics will use cookies and collect information about your visit. You can decline and continue using the site, or change your choice at any time.',
    allow: 'Allow analytics',
    decline: 'Decline analytics',
    notice: 'Privacy notice',
    accepted: 'Optional analytics allowed.',
    refused: 'Optional analytics declined.'
  };

  const denied = Object.freeze({
    analytics_storage: 'denied',
    ad_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied'
  });

  // Only intentionally approved campaign values are passed to GA.
  const campaignSources = new Set(['linkedin']);
  const campaignMedia = new Set(['profile', 'social', 'organic_social']);
  const campaignNames = new Set(['geo_v1']);
  const valid = value => value === 'allow' || value === 'decline';
  let preference = null;
  let started = false;
  let opener = null;
  window[DISABLE] = true;

  try {
    const value = window.localStorage.getItem(STORAGE);
    if (valid(value)) preference = value;
  } catch (_) { /* Storage unavailable: safe default is no consent. */ }

  function record(value) {
    preference = value;
    try { window.localStorage.setItem(STORAGE, value); } catch (_) {}
  }

  function cleanPage() {
    let pathname = window.location.pathname;
    try {
      const canonical = doc.querySelector('link[rel="canonical"]');
      const candidate = canonical && new URL(canonical.href);
      if (candidate && candidate.origin === LIVE) pathname = candidate.pathname;
    } catch (_) {}
    // Canonical origin and pathname only. No query, fragments or free text.
    return LIVE + pathname;
  }

  function cleanReferrer() {
    if (!doc.referrer) return '';
    try {
      const ref = new URL(doc.referrer);
      return ['https:', 'http:'].includes(ref.protocol) ? ref.origin + '/' : '';
    } catch (_) { return ''; }
  }

  function campaign() {
    const q = new URLSearchParams(window.location.search);
    const s = q.get('utm_source'), m = q.get('utm_medium'), n = q.get('utm_campaign');
    if (!campaignSources.has(s) || !campaignMedia.has(m) || !campaignNames.has(n)) return {};
    const result = { campaign_source: s, campaign_medium: m, campaign_name: n };
    const item = q.get('utm_content');
    if (item === 'portfolio' || (item && /^w0[1-4]p0[1-3]$/.test(item))) result.campaign_content = item;
    return result;
  }

  // Prevent unapproved URL values from being accessible to the third-party tag.
  // The site uses static page paths; preserve only its approved campaign values and
  // meaningful existing anchors (including the work page's filter links).
  function sanitizeAddress(fields) {
    const query = new URLSearchParams();
    if (fields.campaign_source) query.set('utm_source', fields.campaign_source);
    if (fields.campaign_medium) query.set('utm_medium', fields.campaign_medium);
    if (fields.campaign_name) query.set('utm_campaign', fields.campaign_name);
    if (fields.campaign_content) query.set('utm_content', fields.campaign_content);
    const raw = window.location.hash.slice(1);
    let fragment = '';
    try {
      const key = decodeURIComponent(raw);
      if (/^[A-Za-z0-9_-]{1,80}$/.test(key) &&
          (doc.getElementById(key) || [...doc.querySelectorAll('[data-filter]')].some(e => e.dataset.filter === key))) {
        fragment = '#' + key;
      }
    } catch (_) {}
    const next = window.location.pathname + (query.size ? '?' + query.toString() : '') + fragment;
    const before = window.location.pathname + window.location.search + window.location.hash;
    if (before === next) return true;
    try {
      window.history.replaceState(window.history.state, '', next);
      return true;
    } catch (_) { return false; } // fail closed if unapproved data cannot be removed
  }

  function startAnalytics() {
    if (started || preference !== 'allow' || window.location.origin !== LIVE) return;
    // The real Google library may read document.referrer directly before honoring
    // config. Never load it if the browser supplied more than a bare origin.
    if (doc.referrer && doc.referrer !== cleanReferrer()) return;
    const fields = campaign();
    if (!sanitizeAddress(fields)) return;
    started = true;
    window[DISABLE] = false;
    window.dataLayer = window.dataLayer || [];
    window.gtag = function gtag() { window.dataLayer.push(arguments); };
    const gtag = window.gtag;
    const page = {
      page_location: cleanPage(),
      page_referrer: cleanReferrer(),
      ...fields
    };
    gtag('consent', 'default', { ...denied });
    gtag('consent', 'update', { ...denied, analytics_storage: 'granted' });
    gtag('js', new Date());
    gtag('set', 'allow_google_signals', false);
    gtag('set', 'allow_ad_personalization_signals', false);
    gtag('set', 'url_passthrough', false);
    gtag('config', ID, {
      ...page,
      send_page_view: true,
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
      cookie_expires: 60 * 60 * 24 * 60,
      cookie_update: false,
      cookie_flags: 'SameSite=Lax;Secure'
    });
    const tag = doc.createElement('script');
    tag.id = 'rd-analytics-tag';
    tag.async = true;
    tag.referrerPolicy = 'no-referrer';
    tag.src = 'https://www.googletagmanager.com/gtag/js?id=' + ID;
    doc.head.append(tag);
  }

  function clearAnalyticsCookies() {
    // Delete only this site's GA cookies, not unrelated preferences.
    for (const name of ['_ga', '_ga_' + ID.slice(2)]) {
      const attrs = '; Max-Age=0; Path=/; SameSite=Lax' +
        (window.location.protocol === 'https:' ? '; Secure' : '');
      doc.cookie = name + '=' + attrs;
      doc.cookie = name + '=' + attrs + '; Domain=' + window.location.hostname;
      if (window.location.hostname === 'reem.marketing') {
        doc.cookie = name + '=' + attrs + '; Domain=.reem.marketing';
      }
    }
  }

  function element(tag, className, text) {
    const el = doc.createElement(tag);
    if (className) el.className = className;
    if (text) el.textContent = text;
    return el;
  }

  const banner = element('section', 'rd-privacy-banner');
  banner.id = 'rd-privacy-panel';
  banner.lang = rtl ? 'ar' : 'en';
  banner.dir = rtl ? 'rtl' : 'ltr';
  banner.setAttribute('aria-labelledby', 'rd-privacy-title');
  banner.hidden = true;

  const title = element('h2', 'rd-privacy-title', words.title);
  title.id = 'rd-privacy-title';
  const desc = element('p', 'rd-privacy-copy', words.description);
  const copy = element('div', 'rd-privacy-text');
  copy.append(title, desc);
  const notice = element('a', 'rd-privacy-policy', words.notice);
  notice.href = rtl ? '/ar/privacy.html' : '/privacy.html';
  copy.append(notice);
  const buttons = element('div', 'rd-privacy-actions');
  const allow = element('button', 'rd-privacy-choice', words.allow);
  const decline = element('button', 'rd-privacy-choice', words.decline);
  allow.type = decline.type = 'button';
  allow.id = 'rd-privacy-allow'; decline.id = 'rd-privacy-decline';
  buttons.append(allow, decline);
  banner.append(copy, buttons);
  const status = element('span', 'rd-privacy-status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  const footer = doc.querySelector('footer');
  (footer || doc.body).append(banner);
  doc.body.append(status);

  const openButtons = [...doc.querySelectorAll('[data-rd-privacy-open]')];
  for (const button of openButtons) {
    button.hidden = false;
    button.setAttribute('aria-controls', banner.id);
    button.setAttribute('aria-expanded', 'false');
    button.addEventListener('click', () => {
      opener = button;
      if (banner.hidden) show(true);
      else hide('');
    });
  }

  function show(moveFocus) {
    banner.hidden = false;
    openButtons.forEach(b => b.setAttribute('aria-expanded', 'true'));
    if (moveFocus) allow.focus();
  }

  function hide(message) {
    banner.hidden = true;
    openButtons.forEach(b => b.setAttribute('aria-expanded', 'false'));
    status.textContent = message || '';
    if (opener) { opener.focus(); opener = null; }
  }

  allow.addEventListener('click', () => {
    record('allow');
    hide(words.accepted);
    startAnalytics();
  });
  decline.addEventListener('click', () => {
    const wasStarted = started;
    window[DISABLE] = true;
    record('decline');
    clearAnalyticsCookies();
    hide(words.refused);
    // Unload the already-running Google library without sending a new event.
    if (wasStarted) window.location.reload();
  });

  // Honor withdrawal in other tabs on the same origin.
  window.addEventListener('storage', event => {
    if (event.key !== STORAGE) return;
    if (event.newValue === 'decline' || !valid(event.newValue)) {
      window[DISABLE] = true;
      preference = event.newValue === 'decline' ? 'decline' : null;
      clearAnalyticsCookies();
      if (started) window.location.reload();
      else hide(words.refused);
    }
    // Do not start tracking just because another tab granted consent.
  });

  if (preference === 'allow') startAnalytics();
  else if (preference === 'decline') clearAnalyticsCookies();
  else clearAnalyticsCookies();
})();

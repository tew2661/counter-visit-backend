(() => {
  'use strict';

  // Capture the embedding script before any asynchronous work starts.
  const script = document.currentScript;
  if (!script?.src) return;
  const site = script.dataset.site?.trim();
  const selector = script.dataset.target || '#visit-count';
  const metric = script.dataset.metric === 'uniqueVisitors' ? 'uniqueVisitors' : 'totalVisits';
  const origin = new URL(script.src).origin;

  function uuid() {
    if (crypto.randomUUID) return crypto.randomUUID();
    // getRandomValues also works on HTTP pages where randomUUID is unavailable.
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
  }

  function getVisitorId(key) {
    const id = uuid();
    try {
      const existing = localStorage.getItem(key);
      if (/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(existing)) return existing;
      localStorage.setItem(key, id);
    } catch {
      // If storage is blocked, this ID lasts only for this page load.
    }
    return id;
  }

  async function request(url, options = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(url, {
        credentials: 'omit',
        referrerPolicy: 'strict-origin',
        cache: 'no-store',
        signal: controller.signal,
        ...options
      });
      if (!response.ok) throw new Error('Counter API returned ' + response.status);
      const counts = await response.json();
      for (const value of [counts.totalVisits, counts.uniqueVisitors]) {
        if (!Number.isSafeInteger(value) || value < 0) throw new Error('Invalid visit count');
      }
      return counts;
    } finally {
      clearTimeout(timer);
    }
  }

  async function recordVisit(base) {
    const saved = await request(base + '/visits', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      body: JSON.stringify({
        visitorId: getVisitorId('counter-visit:' + base),
        eventId: uuid(),
        path: location.pathname.slice(0, 1024)
      })
    });
    // A failed refresh should never repeat a successful write.
    return request(base + '/count').catch(() => saved);
  }

  function start() {
    let target;
    try {
      target = document.querySelector(selector);
    } catch {
      // An invalid display selector should not affect visit collection.
    }
    if (target) target.dataset.counterState = 'loading';
    if (!site || !/^[a-zA-Z0-9_-]+$/.test(site)) {
      if (target) target.dataset.counterState = 'error';
      return;
    }

    // Every embed for the same site in this document shares a single write.
    const base = origin + '/api/sites/' + encodeURIComponent(site);
    const key = Symbol.for('counter-visit.requests');
    const visits = document[key] || (document[key] = new Map());
    if (!visits.has(base)) visits.set(base, recordVisit(base).catch(() => null));
    visits.get(base).then(counts => {
      if (!target) return;
      target.textContent = counts ? counts[metric].toLocaleString('th-TH') : '—';
      target.dataset.counterState = counts ? 'ready' : 'error';
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();

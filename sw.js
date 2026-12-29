/* VOCAB CLASH offline shell & asset cache */
'use strict';

const CACHE_NAME = 'vocab-clash-shell-v11';
const CORE_ASSETS = [
  './',
  './css/vocab-clash.css?v=vc-r11',
  './site.webmanifest?v=vc-app-identity-r3',
  './js/vocab-bank.js?v=vc-r10',
  './js/vocab-lexicon.js?v=vc-r8',
  './js/vocab-analytics.js?v=vc-r10',
  './js/vocab-qr.js?v=vc-r8',
  './js/vocab-room-invite.js?v=vc-r11',
  './js/vocab-migrate.js?v=vc-r11',
  './icons/vocab-app-r2-192.png',
  './icons/vocab-tab-r2-16.png',
  './icons/vocab-tab-r2-32.png',
  './icons/vocab-tab-r2-48.png'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => Promise.allSettled(
        CORE_ASSETS.map(url => cache.add(url).catch(() => {}))
      ))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys
          .filter(key => /^vocab-?clash(?:[-_:]|$)/i.test(key) && key !== CACHE_NAME)
          .map(key => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.endsWith('/api/config')) return;

  const isDocument = req.mode === 'navigate' || req.destination === 'document' || url.pathname.endsWith('.html');

  if (isDocument) {
    event.respondWith(
      fetch(req)
        .then(res => {
          if (res && res.ok && !res.redirected) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then(cache => cache.put('./', copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match('./').then(hit => hit || new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })))
    );
    return;
  }

  if (url.pathname.endsWith('.js') || url.pathname.endsWith('.css')) {
    event.respondWith(
      caches.open(CACHE_NAME).then(cache =>
        cache.match(req).then(hit => {
          const network = fetch(req).then(res => {
            if (res && res.ok && res.type === 'basic') {
              cache.put(req, res.clone()).catch(() => {});
            }
            return res;
          }).catch(() => hit || new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }));
          if (hit) {
            event.waitUntil(network);
            return hit;
          }
          return network;
        })
      )
    );
    return;
  }

  event.respondWith(
    caches.match(req).then(hit => {
      if (hit) return hit;
      return fetch(req).then(res => {
        if (res && res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(req, copy)).catch(() => {});
        }
        return res;
      }).catch(() => new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }));
    })
  );
});

/* VOCAB CLASH offline shell & asset cache */
'use strict';

const CACHE_NAME = 'vocab-clash-shell-v5';
const CORE_ASSETS = [
  './',
  './index.html',
  './site.webmanifest?v=vc-app-identity-r3',
  './js/vocab-bank.js',
  './js/vocab-lexicon.js',
  './js/vocab-analytics.js',
  './js/vocab-qr.js',
  './js/vocab-room-invite.js',
  './js/vocab-migrate.js',
  './icons/vocab-app-r2-192.png',
  './icons/vocab-app-r2-512.png',
  './icons/vocab-maskable-r2-512.png',
  './icons/vocab-tab-r2-16.png',
  './icons/vocab-tab-r2-32.png',
  './icons/vocab-tab-r2-48.png',
  './icons/vocab-tab-r2.ico'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(CORE_ASSETS))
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
  if (url.pathname.endsWith('/logo-check.html') || url.pathname.endsWith('/api/config')) return;

  const isDocument = req.mode === 'navigate' || req.destination === 'document' || url.pathname.endsWith('.html');

  if (isDocument) {
    event.respondWith(
      fetch(req)
        .then(res => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then(cache => cache.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(req).then(hit => hit || caches.match('./index.html')))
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
      });
    })
  );
});

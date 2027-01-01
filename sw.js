// Opens the app from the home screen and shows the saved copy when there is no connection.
const CACHE = 'orders-v24';
const LIB = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js';
const SHELL = ['./', 'index.html', 'style.css', 'config.js', 'parse.js', 'pdftext.js', 'app.js', 'manifest.webmanifest', 'icons/icon-192.png', 'fonts/barlow-latin-400-normal.woff2', 'fonts/barlow-latin-600-normal.woff2', 'fonts/barlow-semi-condensed-latin-600-normal.woff2', 'fonts/barlow-semi-condensed-latin-700-normal.woff2', LIB];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('orders-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const req = e.request, own = new URL(req.url).origin === location.origin;
  if (req.method !== 'GET' || (!own && req.url !== LIB)) return; // order data is always live
  e.respondWith(fetch(req, own ? { cache: 'no-cache' } : {}).then(res => { if (res.ok) { const c = res.clone(); caches.open(CACHE).then(x => x.put(req, c)); } return res; })
    .catch(() => caches.match(req, { ignoreSearch: true }).then(r => r || (req.mode === 'navigate' ? caches.match('index.html') : Response.error()))));
});
// A notification: show it, and put the number of things to check off on the app's icon
self.addEventListener('push', e => {
  let d = {}; try { d = e.data.json(); } catch { /* shown as a plain update */ }
  e.waitUntil(Promise.all([
    self.registration.showNotification(d.title || 'Orders', { body: d.body || 'There is an update.', icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', tag: d.tag }),
    self.navigator.setAppBadge && d.badge != null ? (d.badge ? self.navigator.setAppBadge(d.badge) : self.navigator.clearAppBadge()).catch(() => { }) : null
  ]));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(w => w[0] ? w[0].focus().then(c => (c || w[0]).postMessage('board')) : self.clients.openWindow('./')));
});

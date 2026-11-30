// Service worker for the installed dashboard app (30 Nov 2026). It deliberately caches nothing but the offline page:
// the dashboard's data is private and always fetched fresh, so a lost connection shows "You're offline" rather than
// old figures.
const CACHE = "beamore-offline-v1";
const OFFLINE = "/offline.html";

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.add(OFFLINE)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// only page loads are handled, and only to fall back to the offline page; everything else goes to the network as normal
self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return;
  event.respondWith(fetch(event.request).catch(() => caches.match(OFFLINE)));
});

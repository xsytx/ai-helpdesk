// Service worker: only an offline page. Opening the site (or a link to it)
// with no internet shows /offline.html (Barys, "No internet connection",
// Try again) instead of the browser's error page. Nothing else is stored:
// pages, code and data always come from the network, so a deploy can never
// leave anyone on an old version.
//
// Changed offline.html / offline.js / their images? Bump VERSION, so phones
// store the new copies.
const VERSION = "offline-v1";
const OFFLINE_FILES = ["/offline.html", "/offline.js", "/theme-init.js", "/mascot/barys-sad.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(VERSION)
      .then((cache) => cache.addAll(OFFLINE_FILES.map((url) => new Request(url, { cache: "reload" }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key !== VERSION) await caches.delete(key);
      }
      // Lets the page request start while the worker wakes up (no delay).
      if (self.registration.navigationPreload) await self.registration.navigationPreload.enable();
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // A page: from the network as always; only when that fails, the offline page.
  if (req.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          const preloaded = await event.preloadResponse;
          if (preloaded) return preloaded;
          return await fetch(req);
        } catch {
          const offline = await caches.match("/offline.html");
          return offline || Response.error();
        }
      })(),
    );
    return;
  }

  // The offline page's own files: the network first (fresh after a deploy),
  // the stored copy when offline. Everything else is left to the browser.
  if (OFFLINE_FILES.includes(url.pathname)) {
    event.respondWith(fetch(req).catch(() => caches.match(url.pathname)));
  }
});

const CACHE_NAME = "indonesian-textbook-v0.9.63";
const IMAGE_CACHE_NAME = "indonesian-textbook-images-v2";
const AUDIO_CACHE_NAME = "indonesian-textbook-audio-v2";
const BASE = "/indonesian-textbook/";
const CORE_URLS = [
  BASE,
  `${BASE}index.html`,
  `${BASE}ru/id/`,
  `${BASE}favicon.svg`,
  `${BASE}icon-192.png`,
  `${BASE}manifest.webmanifest`,
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(CORE_URLS).catch(() => {}))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (k) =>
                k.startsWith("indonesian-textbook-") &&
                k !== CACHE_NAME &&
                k !== IMAGE_CACHE_NAME &&
                k !== AUDIO_CACHE_NAME,
            )
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Navigation requests: network-first, fallback to cached page or index.html
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return res;
        })
        .catch(() =>
          caches
            .match(req)
            .then((cached) => cached || caches.match(`${BASE}index.html`)),
        ),
    );
    return;
  }

  // Dictionary & UI images: cache-first in persistent image cache (survives app version bumps)
  if (url.pathname.includes("/images/")) {
    event.respondWith(
      caches.open(IMAGE_CACHE_NAME).then((cache) =>
        cache.match(req).then((cached) => {
          if (cached) return cached;
          return fetch(req).then((res) => {
            if (res && res.ok) {
              cache.put(req, res.clone());
            }
            return res;
          });
        }),
      ),
    );
    return;
  }

  // Pre-recorded dialogue audio: let browser handle Range requests directly, cache full 200 responses
  if (url.pathname.includes("/audio/")) {
    if (req.headers.has("range")) return;
    event.respondWith(
      caches.open(AUDIO_CACHE_NAME).then((cache) =>
        cache.match(req).then((cached) => {
          if (cached) return cached;
          return fetch(req).then((res) => {
            if (res && res.status === 200) {
              cache.put(req, res.clone());
            }
            return res;
          });
        }),
      ),
    );
    return;
  }

  // Other static assets: stale-while-revalidate
  event.respondWith(
    caches.match(req).then((cached) => {
      const networkFetch = fetch(req)
        .then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return res;
        })
        .catch(() => cached);
      return cached || networkFetch;
    }),
  );
});

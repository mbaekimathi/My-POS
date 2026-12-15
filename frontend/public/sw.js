// My Accountant service worker — makes the app installable and keeps the
// app shell working offline. API calls always go to the network.
const VERSION = "v2";
const SHELL_CACHE = `ma-shell-${VERSION}`;
const RUNTIME_CACHE = `ma-runtime-${VERSION}`;

// Dev hosts: the SW stays registered (installability checks need it) but must
// never cache — Vite module URLs aren't hashed, so cache-first would serve
// stale code forever.
const DEV =
  self.location.hostname === "localhost" ||
  self.location.hostname === "127.0.0.1";

const SHELL = [
  "/",
  "/index.html",
  "/manifest.webmanifest",
  "/favicon.svg",
  "/apple-touch-icon.png",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL))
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
            .filter((key) => !key.endsWith(`-${VERSION}`))
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

function cacheable(request, response) {
  return (
    response &&
    response.ok &&
    response.type === "basic" &&
    request.method === "GET"
  );
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Only handle same-origin GETs; API traffic always hits the network.
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;
  if (DEV) return;

  // SPA navigations: network-first, offline fallback to the cached shell.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches
            .open(SHELL_CACHE)
            .then((cache) => cache.put("/index.html", copy));
          return response;
        })
        .catch(() => caches.match("/index.html")),
    );
    return;
  }

  // Static assets (JS/CSS/icons/fonts): cache-first, then network + cache.
  event.respondWith(
    caches.match(request).then(
      (hit) =>
        hit ||
        fetch(request).then((response) => {
          if (cacheable(request, response)) {
            const copy = response.clone();
            caches
              .open(RUNTIME_CACHE)
              .then((cache) => cache.put(request, copy));
          }
          return response;
        }),
    ),
  );
});

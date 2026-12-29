// Veyro's app shell. Static build files load from the cache at once, pages come from the network
// first so a deploy is picked up immediately (with the cached page as the offline fallback).
// API calls and chain RPCs are other origins and are never touched here: data caching is React
// Query's job (see lib/cache.ts).
const SHELL = "veyro-shell-v1";
const ASSETS = "veyro-assets-v1";

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL)
      .then((cache) => cache.addAll(["/", "/index.html"]))
      .catch(() => {}),
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== SHELL && key !== ASSETS).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // Never cache the API, the worker script itself or anything under /api.
  if (url.pathname.startsWith("/api/") || url.pathname === "/sw.js") return;

  // Hashed build files never change under the same name: cache first, then network.
  if (url.pathname.startsWith("/assets/")) {
    event.respondWith(cacheFirst(request));
    return;
  }
  // Pages (the single-page app's index.html): network first, cached copy when offline.
  if (request.mode === "navigate") {
    event.respondWith(networkFirstPage(request));
    return;
  }
  // Other static files (icons, images, fonts): instant from cache, refreshed in the background.
  event.respondWith(staleWhileRevalidate(request));
});

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) (await caches.open(ASSETS)).put(request, response.clone());
  return response;
}

async function networkFirstPage(request) {
  try {
    const response = await fetch(request);
    if (response.ok) (await caches.open(SHELL)).put("/index.html", response.clone());
    return response;
  } catch {
    const cached = (await caches.match("/index.html")) ?? (await caches.match("/"));
    return cached ?? new Response("You are offline and Veyro has not been opened on this device yet.", { status: 503, headers: { "content-type": "text/plain" } });
  }
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(ASSETS);
  const cached = await cache.match(request);
  const network = fetch(request)
    .then((response) => {
      if (response.ok) cache.put(request, response.clone());
      return response;
    })
    .catch(() => cached);
  return cached ?? network;
}

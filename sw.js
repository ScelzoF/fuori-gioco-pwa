const APP_BASE = new URL("./", self.registration.scope);
const APP_ROOT_URL = APP_BASE.href;
const APP_INDEX_URL = new URL("index.html", APP_BASE).href;
const APP_EXIT_URL = new URL("exit.html", APP_BASE).href;
const API_PREFIX = new URL("api/", APP_BASE).pathname;
const CACHE_NAME = `fuori-gioco-v6-${APP_BASE.pathname.replace(/[^a-z0-9]/gi, "-")}`;
const APP_SHELL = [
  APP_ROOT_URL,
  APP_INDEX_URL,
  APP_EXIT_URL,
  new URL("manifest.json", APP_BASE).href,
  new URL("icon.svg", APP_BASE).href,
  new URL("icon-192.png", APP_BASE).href,
  new URL("icon-512.png", APP_BASE).href,
  new URL("apple-touch-icon.png", APP_BASE).href,
];

async function precacheAsset(url, cache, seen) {
  const assetUrl = new URL(url, APP_BASE);
  if (assetUrl.origin !== self.location.origin || seen.has(assetUrl.href)) return;
  seen.add(assetUrl.href);

  try {
    const response = await fetch(assetUrl.href);
    if (!response.ok) return;
    await cache.put(assetUrl.href, response.clone());
    if (!/\.(?:m?js|css)$/.test(assetUrl.pathname)) return;

    const source = await response.text();
    const dependencies = [...source.matchAll(/["']([^"']+\.(?:m?js|css))(?:\?[^"']*)?["']/gi)]
      .map((match) => {
        const reference = match[1];
        if (reference.startsWith("assets/")) {
          return new URL(reference, APP_BASE).href;
        }
        return new URL(reference, assetUrl).href;
      })
      .filter((dependency) => new URL(dependency).origin === self.location.origin);
    await Promise.all(dependencies.map((dependency) => precacheAsset(dependency, cache, seen)));
  } catch {
    // Keep other cached assets available if one request fails.
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await cache.addAll(APP_SHELL);
      try {
        const response = await fetch(APP_ROOT_URL, { cache: "no-cache" });
        if (!response.ok) return;
        const html = await response.text();
        const assets = [...html.matchAll(/(?:src|href)=["']([^"']+\.(?:m?js|css))(?:\?[^"']*)?["']/gi)]
          .map((match) => new URL(match[1], APP_BASE).href)
          .filter((url) => new URL(url).origin === self.location.origin);
        const seen = new Set();
        await Promise.all(assets.map((url) => precacheAsset(url, cache, seen)));
      } catch {
        // A cached app shell is still useful if precaching assets fails.
      }
    }).catch(() => {}),
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key.startsWith("fuori-gioco-") && key !== CACHE_NAME).map((key) => caches.delete(key))),
    ),
  );
  self.clients.claim();
});

function fetchWithTimeout(request, ms = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    fetch(request)
      .then((response) => {
        clearTimeout(timer);
        resolve(response);
      })
      .catch((error) => {
        clearTimeout(timer);
        reject(error);
      });
  });
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);

  if (url.href === APP_EXIT_URL && request.method === "GET") {
    event.respondWith(
      caches.match(APP_EXIT_URL).then((cached) => cached || fetch(request)),
    );
    return;
  }

  if (
    request.method !== "GET" ||
    url.pathname.startsWith(API_PREFIX) ||
    url.pathname.startsWith("/api/")
  ) {
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(
      fetchWithTimeout(request, 5000)
        .then((response) => {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(APP_INDEX_URL, clone)).catch(() => {});
          return response;
        })
        .catch(() =>
          caches.match(APP_INDEX_URL).then((response) => response || caches.match(APP_ROOT_URL)),
        ),
    );
    return;
  }

  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(request).then((cached) => {
        const networkFetch = fetch(request)
          .then((response) => {
            if (response?.status === 200) {
              const clone = response.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(request, clone)).catch(() => {});
            }
            return response;
          })
          .catch(() => cached);
        return cached || networkFetch;
      }),
    );
  }
});

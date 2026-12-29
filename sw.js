const CACHE = "pocket-doom-v6";
const ROOT = new URL("./", self.location.href);

function assetUrl(path) {
  return new URL(path, ROOT).href;
}

const PRECACHE = [
  "./",
  "./index.html",
  "./licenses.html",
  "./manifest.webmanifest",
  "./css/app.css",
  "./js/app.js",
  "./js/audio.js",
  "./engine/doom.js",
  "./engine/doom.wasm",
  "./game/freedoom1.wad",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/apple-touch-icon.png",
  "./og.jpg",
  "./licenses/GPL-2.0.txt",
  "./licenses/FREEDOOM-COPYING.txt",
  "./licenses/FREEDOOM-CREDITS.txt",
  "./licenses/FREEDOOM-CREDITS-MUSIC.txt",
].map(assetUrl);

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(CACHE).then(function (cache) {
      return cache.addAll(PRECACHE);
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (key) { return key !== CACHE; }).map(function (key) {
        return caches.delete(key);
      }));
    }).then(function () {
      return self.clients.claim();
    }).then(function () {
      return self.clients.matchAll({ type: "window" });
    }).then(function (clients) {
      clients.forEach(function (client) {
        client.postMessage({ type: "offline-ready" });
      });
    })
  );
});

self.addEventListener("fetch", function (event) {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (!url.pathname.startsWith(ROOT.pathname)) return;

  event.respondWith(
    caches.match(request, { ignoreSearch: true }).then(function (cached) {
      if (cached) return cached;
      return fetch(request).then(function (response) {
        if (response && response.ok && response.type === "basic") {
          const copy = response.clone();
          caches.open(CACHE).then(function (cache) { cache.put(request, copy); });
        }
        return response;
      }).catch(function () {
        if (request.mode === "navigate") {
          return caches.match(assetUrl("index.html")).then(function (page) {
            return page || caches.match(assetUrl("./")) || caches.match(request, { ignoreSearch: true });
          });
        }
        return caches.match(request, { ignoreSearch: true });
      });
    })
  );
});

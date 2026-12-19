/* Service worker: lets the app open without a connection.
   - app files: cached when the app is first opened
   - the page itself: fetched fresh when online (so updates arrive), cached copy when offline.
     A slow answer is no longer thrown away: the copy shown at once is replaced as soon as the network answers.
   - Firebase SDK, ExcelJS and Google Fonts: cached the first time they are used
   Firestore's own network traffic is never touched here. */
const VERSION = "v5";
const CORE = "wh-core-" + VERSION;
const RUNTIME = "wh-rt-" + VERSION;
const CORE_FILES = ["./", "index.html", "manifest.webmanifest", "icon-192.png", "icon-512.png", "icon-512-maskable.png", "apple-touch-icon.png"];
const CDN_HOSTS = ["www.gstatic.com", "fonts.googleapis.com", "fonts.gstatic.com", "cdnjs.cloudflare.com"];

self.addEventListener("install", (e) => {
  /* one missing file must never stop the new worker from installing */
  e.waitUntil(
    caches.open(CORE)
      .then((c) => Promise.all(CORE_FILES.map((f) => c.add(new Request(f, { cache: "reload" })).catch(() => null))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k.indexOf("wh-") === 0 && k !== CORE && k !== RUNTIME)
            .map((k) => caches.delete(k).catch(() => false))
      ))
      .then(() => self.clients.claim())
  );
});

function timeout(ms) { return new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), ms)); }

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  /* the app's own version check asks for the newest page and must reach the server */
  if (req.cache === "no-store" || req.cache === "reload") return;

  if (req.mode === "navigate") {
    /* no-cache: always ask the server whether the page changed (GitHub Pages otherwise lets browsers reuse it for 10 minutes) */
    const net = fetch(req.url, { cache: "no-cache", credentials: "same-origin" }).then((res) => {
      if (res && res.ok) {
        const copy = res.clone();
        caches.open(CORE).then((c) => c.put("index.html", copy)).catch(() => {});
        return res;
      }
      /* non-OK: reject so the fallback serves the cached copy if available */
      throw new Error("HTTP " + (res ? res.status : "?"));
    });
    net.catch(() => null); /* a late failure after the timeout is not an error */
    e.respondWith(
      Promise.race([net, timeout(4000)])
        .catch(() => caches.match("index.html").then((r) => r || caches.match("./")).then((r) => r || net))
    );
    return;
  }

  if (url.origin === self.location.origin) {
    e.respondWith(
      caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CORE).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      }))
    );
    return;
  }

  if (CDN_HOSTS.indexOf(url.hostname) >= 0) {
    e.respondWith(
      caches.open(RUNTIME).then((cache) => cache.match(req).then((hit) => {
        const net = fetch(req).then((res) => {
          if (res && (res.ok || res.type === "opaque")) {
            cache.put(req, res.clone()).catch(() => {});
          }
          return res;
        }).catch((err) => {
          /* fixed: only fall back to hit when it exists; otherwise re-throw so respondWith rejects properly instead of receiving undefined */
          if (hit) return hit;
          throw err;
        });
        return hit || net;
      }))
    );
  }
});

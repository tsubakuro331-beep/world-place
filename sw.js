/* オフライン用 Service Worker（相対パスで登録され、GitHub Pagesのサブパスでも動きます） */
const CACHE = "world-places-study-v5";
const SHELL = [
  "./",
  "./index.html",
  "./styles.css?v=5",
  "./data.js?v=5",
  "./app.js?v=5",
  "./manifest.webmanifest",
  "./icons/icon.svg"
];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE).then(cache => Promise.all(SHELL.map(u => fetch(u, { cache: "reload" }).then(res => { if (res.ok) return cache.put(u, res); })))).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  /* Wikipedia APIは常に最新を取りに行き、失敗したらアプリ側の代替表示に任せる */
  if (url.hostname.endsWith("wikipedia.org") && url.pathname.includes("api.php")) return;

  /* 同じサイト内のファイル：ネットワーク優先（更新をすぐ反映）、オフライン時はキャッシュ */
  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(req, { cache: "no-cache" }).then(res => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then(cache => cache.put(req, copy));
        }
        return res;
      }).catch(() => caches.match(req, { ignoreSearch: true }))
    );
    return;
  }

  /* Wikimediaの写真はブラウザに直接読み込ませる（横取りしない） */

});

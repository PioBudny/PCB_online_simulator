// Service worker of the offline version. The build (see vite.config.ts) puts the list of the site's files and a
// version in place of the two names below: every file is kept in the browser, so the page also opens without internet.
const FILES = self.__FILES__;
const CACHE = 'pcb-' + self.__VERSION__;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

// Older versions are removed once the new one has taken over.
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('pcb-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  // The page: the newest from the network, the kept copy when offline. The circuit is in the address (#…), so any
  // address of the page is the same index.html.
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put('./', copy));
          }
          return res;
        })
        .catch(() => caches.open(CACHE).then((c) => c.match('./'))),
    );
    return;
  }
  // The Arduino compiler (avr/<version>/…): kept from its first download on, also across versions of the site (its
  // own cache); a new version of it replaces the old one.
  const avr = /\/avr\/([^/]+)\//.exec(new URL(req.url).pathname);
  if (avr) {
    e.respondWith(
      caches.open('arduino-compiler').then((c) =>
        c.match(req, { ignoreSearch: true }).then(
          (hit) =>
            hit ??
            fetch(req).then((res) => {
              if (!res.ok) return res;
              c.put(req, res.clone());
              c.keys().then((ks) => ks.forEach((k) => !k.url.includes(`/avr/${avr[1]}/`) && c.delete(k)));
              return res;
            }),
        ),
      ),
    );
    return;
  }
  // The list of KiCad's libraries (kicad/…): big too, kept once the library window was opened, and brought up to date behind it.
  if (/\/kicad\/[\w.]+$/.test(new URL(req.url).pathname)) {
    const fresh = caches.open(CACHE).then((c) => fetch(req).then((res) => (res.ok && c.put(req, res.clone()), res)));
    e.respondWith(caches.match(req, { ignoreSearch: true }).then((hit) => (hit && fresh.catch(() => {}), hit ?? fresh)));
    return;
  }
  // Scripts, styles and icons have the version in their names: the kept copy is always right.
  e.respondWith(caches.match(req, { ignoreSearch: true }).then((hit) => hit ?? fetch(req)));
});

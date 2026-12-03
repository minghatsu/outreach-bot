/*
 * Service Worker für die installierbare App (PWA).
 * Speichert nur die Oberfläche (CSS, JS, Symbole, Offline-Seite), niemals Daten aus /api/
 * und keine HTML-Seiten. Ohne Verbindung erscheint die Offline-Seite.
 */
const CACHE = "ob-shell-v7";
const SHELL = ["/offline.html", "/ui/app.css", "/ui/shell.js", "/ui/fonts/inter-latin-wght-normal.woff2", "/icons/icon.svg", "/icons/icon-192.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;

  if (req.mode === "navigate") {
    // Seiten immer frisch vom PC; nur wenn er nicht erreichbar ist, die Offline-Seite
    e.respondWith(fetch(req).catch(() => caches.match("/offline.html")));
    return;
  }
  if (/^\/(ui|icons|m)\/([a-z]+\/)?[\w.-]+\.(css|js|png|svg|woff2)$/.test(url.pathname)) {
    // Netz zuerst, damit Updates sofort ankommen; Kopie nur für den Offline-Fall
    e.respondWith(fetch(req).then((res) => {
      if (res.ok && res.type === "basic" && !res.redirected) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy));
      }
      return res;
    }).catch(() => caches.match(req)));
  }
});

// Benachrichtigungen (src/push.ts): Der PC schickt Titel, Text und Ziel verschlüsselt.
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data ? e.data.text() : "" }; }
  e.waitUntil(self.registration.showNotification(d.title || "Tria", {
    body: d.body || "",
    tag: d.tag || undefined,
    renotify: !!d.tag,
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    data: { url: typeof d.url === "string" && d.url.startsWith("/m/") ? d.url : "/m/" },
  }));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  // Am PC (kein Handy) führt die Meldung in die PC-Inbox statt in die Handy-Ansicht
  const pc = !/Mobi|Android/i.test(self.navigator.userAgent || "");
  const url = new URL(pc ? "/inbox.html" : (e.notification.data && e.notification.data.url) || "/m/", location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    const mine = location.origin + (pc ? "/" : "/m/");
    for (const c of list) {
      if (c.url.startsWith(mine) && "focus" in c) return c.navigate(url).then((x) => (x || c).focus());
    }
    return self.clients.openWindow(url);
  }));
});

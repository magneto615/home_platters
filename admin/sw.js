// Network-first: always try for the latest version, fall back to the
// cached app shell when offline. Data requests are never cached.
const CACHE = "hpp-admin-v102";
const SHELL = ["/admin/", "/admin/config.js", "/admin/site-admin.js", "/admin/push.js", "/admin/stats-admin.js", "/admin/profit-admin.js", "/admin/stage-local.js", "/admin/sketch-local.js", "/admin/payments-ui.js", "/admin/shipping-ui.js", "/admin/vendor/supabase-2.45.4/supabase.js",
  "/admin/manifest.webmanifest", "/images/apple-touch-icon.png?v=4"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && !k.startsWith("hpp-models")).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  // the photo cut-out tool's big files (kept separately by stage-local.js)
  if (/\.(onnx|wasm)$/.test(url.pathname) || url.pathname.startsWith("/admin/vendor/ort")) return;
  // cache: "no-cache" = always ask the server if there's a newer version
  // (GitHub Pages otherwise lets browsers reuse files for 10 minutes)
  // If the server is slow or unreachable, open from the saved copy after a few seconds
  // instead of showing Safari's "server stopped responding" page.
  const net = fetch(e.request, { cache: "no-cache" }).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return res;
  });
  const saved = () => caches.match(e.request, { ignoreSearch: true })
    .then((hit) => hit || (e.request.mode === "navigate" ? caches.match("/admin/") : undefined));
  const wait = e.request.mode === "navigate" ? 4000 : 6000;
  e.respondWith(new Promise((resolve, reject) => {
    let done = false;
    const finish = (r) => { if (!done && r) { done = true; resolve(r); } };
    const timer = setTimeout(() => saved().then(finish), wait);
    net.then((r) => { clearTimeout(timer); finish(r); })
      .catch(() => { clearTimeout(timer); saved().then((r) => r ? finish(r) : (!done && reject(new Error("offline")))); });
  }));
});

// ---------- push notifications ----------
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data && e.data.text() }; }
  const jobs = [self.registration.showNotification(d.title || "New inquiry", {
    body: d.body || "",
    icon: "/images/icon-192.png",
    badge: "/images/icon-192.png",
    tag: d.tag || "inquiry",
    data: { url: d.url || "/admin/" },
  })];
  if (typeof d.badge === "number" && self.navigator.setAppBadge) jobs.push(self.navigator.setAppBadge(d.badge).catch(() => {}));
  e.waitUntil(Promise.all(jobs));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || "/admin/", self.location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    for (const c of list) {
      if (c.url.includes("/admin/")) return c.focus().then((w) => (w && w.navigate ? w.navigate(url) : w)).catch(() => self.clients.openWindow(url));
    }
    return self.clients.openWindow(url);
  }));
});

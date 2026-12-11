const ALERTS_CACHE = "vigia-meta";
const ALERTS_URL = "/vigia-alerts.json";
const SHOWN_KEY = "/vigia-shown";
const VERSION_KEY = "/vigia-last-version";
const icon = "/vigia-som-192.png";

self.addEventListener("install", (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

async function checkExpiry() {
  if (self.Notification.permission !== "granted") return;
  const cache = await caches.open(ALERTS_CACHE);
  const snapshot = await cache.match(ALERTS_URL);
  if (!snapshot) return;
  const { counts, days } = await snapshot.json();
  if (!counts || !Array.isArray(days) || !days.length) return;
  const now = new Date();
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const shown = await cache.match(SHOWN_KEY);
  const previous = shown && (await shown.json());
  const seen = previous?.day === today ? previous.counts : {};
  const fresh = [];
  const next = { ...seen };
  for (const [date, count] of Object.entries(counts).sort()) {
    const left = (Date.parse(date + "T00:00:00Z") - today) / 86400000;
    if (!(left <= Math.min(...days) || days.includes(left)) || count <= (seen[date] || 0)) continue;
    fresh.push({ left, count: count - (seen[date] || 0) });
    next[date] = count;
  }
  if (!fresh.length) return;
  const count = fresh.reduce((sum, row) => sum + row.count, 0);
  const body = fresh
    .map(
      ({ left, count }) =>
        count + (left < 0 ? " vencidos" : left === 0 ? " para hoy" : " en " + left + " días"),
    )
    .slice(0, 4)
    .join(" · ");
  await self.registration.showNotification(
    count === 1 ? "Un lote requiere revisión" : count + " lotes requieren revisión",
    { body, tag: "vigia-digest", icon, data: { path: "/inventario" } },
  );
  await cache.put(SHOWN_KEY, new Response(JSON.stringify({ day: today, counts: next })));
}

async function checkVersion() {
  if (self.Notification.permission !== "granted") return;
  const response = await fetch("/vigia-version.json", { cache: "no-store" });
  if (!response.ok || !response.headers.get("content-type")?.includes("json")) return;
  const { version } = await response.json();
  if (typeof version !== "string" || !/^[a-f0-9]{20}$/.test(version)) return;
  const cache = await caches.open("vigia-release");
  const last = await cache.match(VERSION_KEY);
  if (last) {
    if ((await last.text()) === version) return;
    await self.registration.showNotification("Vigía se actualizó", {
      body: "Tocá para abrir la versión más reciente.",
      tag: "vigia-update",
      icon,
      data: { path: "/" },
    });
  }
  await cache.put(VERSION_KEY, new Response(version));
}

// Serialize foreground and background checks so tabs share one delivery record.
let checking = Promise.resolve();
function queue(event, fn) {
  checking = checking.then(fn).catch((error) => console.warn("[Vigía]", error));
  event.waitUntil(checking);
}
self.addEventListener("message", (event) => {
  const type = event.data?.type;
  if (type === "CHECK_ALERTS") queue(event, checkExpiry);
  if (type === "CHECK_VERSION") queue(event, checkVersion);
  if (type === "CHECK_ALL") queue(event, () => Promise.all([checkExpiry(), checkVersion()]));
});
self.addEventListener("periodicsync", (event) => {
  if (event.tag === "vigia-expiry-check")
    queue(event, () => Promise.all([checkExpiry(), checkVersion()]));
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(
    event.notification.tag === "vigia-digest" ? "/inventario" : "/",
    self.location.origin,
  ).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const win of windows) {
        if (new URL(win.url).origin !== self.location.origin) continue;
        const target = await win.navigate(url);
        if (target) return target.focus();
      }
      return self.clients.openWindow(url);
    })(),
  );
});

const SALES_ROUTE = "/facturador";
const SALES_POINTER = "vigia-facturador-current";
const SALES_RELEASE = "vigia-facturador-release-";
const SALES_MARKER = "/vigia-facturador-version";
let preparingSales;

async function salesCacheName() {
  const pointer = await caches.open(SALES_POINTER);
  const result = await pointer.match(SALES_MARKER);
  const name = result && await result.text();
  return name && /^vigia-facturador-release-[0-9a-f]{20}$/.test(name) ? name : undefined;
}

async function prepareSales() {
  const response = await fetch("/vigia-facturador.json", { cache: "no-store", credentials: "omit" });
  if (!response.ok) throw new Error("Facturador no disponible.");
  const { version, assets } = await response.json();
  if (!/^[0-9a-f]{20}$/.test(version) || !Array.isArray(assets) || !assets.length ||
      assets.length > 300 || !assets.every((url) => typeof url === "string" && /^\/assets\/[\w.-]+\.(js|css)$/.test(url))) {
    throw new Error("Archivos del facturador inválidos.");
  }
  const name = SALES_RELEASE + version;
  if (await salesCacheName() !== name) {
    const cache = await caches.open(name);
    try {
      await cache.addAll([SALES_ROUTE, ...assets, "/catalogo-precios.json", "/vigia-som.svg",
        "/fonts/lmroman10-regular.otf", "/fonts/lmroman10-bold.otf",
      ].map((path) => new Request(new URL(path, self.location.origin), { credentials: "omit", cache: "reload" })));
      const pointer = await caches.open(SALES_POINTER);
      await pointer.put(SALES_MARKER, new Response(name));
    } catch (error) {
      await caches.delete(name);
      throw error;
    }
  }
  // Keep the previous release available for browsers already using its HTML.
  const old = (await caches.keys()).filter((key) => key.startsWith(SALES_RELEASE) && key !== name);
  await Promise.all(old.slice(0, -1).map((key) => caches.delete(key)));
}

self.addEventListener("message", (event) => {
  if (event.data?.type !== "PREPARE_FACTURADOR") return;
  preparingSales ??= prepareSales().finally(() => { preparingSales = undefined; });
  event.waitUntil(preparingSales.catch(() => {}).then(async () => {
    const name = await salesCacheName();
    const ready = Boolean(name && await (await caches.open(name)).match(SALES_ROUTE));
    event.ports[0]?.postMessage(ready);
  }));
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);
  if (request.method !== "GET" || origin !== self.location.origin) return;

  if (request.mode === "navigate" && ["/", "/precio", SALES_ROUTE].includes(pathname)) {
    event.respondWith((async () => {
      try {
        const response = await fetch(request, pathname === SALES_ROUTE ? { signal: AbortSignal.timeout(4000) } : {});
        if (response.ok || response.status < 500) return response;
      } catch { /* Try the locally prepared sales page. */ }
      const name = await salesCacheName();
      const cached = name && await (await caches.open(name)).match(SALES_ROUTE);
      if (!cached) return Response.error();
      return pathname === SALES_ROUTE ? cached : Response.redirect(new URL(SALES_ROUTE, origin).href);
    })());
  } else if (pathname.startsWith("/assets/") || pathname.startsWith("/fonts/") ||
      pathname === "/catalogo-precios.json" || pathname === "/vigia-som.svg") {
    event.respondWith((async () => {
      try { return await fetch(request); } catch (error) {
        const name = await salesCacheName();
        const cached = name && await (await caches.open(name)).match(request);
        const previous = pathname.startsWith("/assets/")
          ? await caches.match(request) : undefined;
        return cached || previous || Response.error();
      }
    })());
  }
});

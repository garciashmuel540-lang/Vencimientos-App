const ALERTS_CACHE = "vigia-meta";
const ALERTS_URL = "/vigia-alerts.json";
const SHOWN_KEY = "/vigia-shown";
const VERSION_KEY = "/vigia-last-version";
const icon = "/vigia-som-192.png";

self.addEventListener("install", (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", (event) => event.waitUntil((async () => {
  // An installed old sales shell could otherwise reopen a local-writing version.
  const keys = await caches.keys().catch(() => []);
  await Promise.allSettled(keys.filter((key) =>
    key === "vigia-facturador-current" || key.startsWith("vigia-facturador-release-"),
  ).map((key) => caches.delete(key)));
  await self.clients.claim();
})()));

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

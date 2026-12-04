import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import test from "node:test";
const script = readFileSync(new URL("../../public/sw-vigia.js", import.meta.url), "utf8");

test("avisa antes del vencimiento y al cambiar de versión, sin duplicar avisos", async () => {
  let now = new Date(2026, 11, 4, 12).valueOf();
  class Clock extends Date {
    constructor(...args) {
      super(...(args.length ? args : [now]));
    }
  }
  const handlers = {},
    records = new Map(),
    shown = [];
  let version = "a".repeat(20);
  const cache = {
    match: async (k) => records.get(k)?.clone(),
    put: async (k, v) => records.set(k, v),
  };
  const self = {
    Notification: { permission: "granted" },
    addEventListener: (n, f) => (handlers[n] = f),
    registration: { showNotification: async (title, options) => shown.push([title, options]) },
  };
  vm.runInNewContext(script, {
    self,
    caches: { open: async () => cache },
    fetch: async () => Response.json({ version }),
    Response,
    Date: Clock,
    console,
  });
  async function check() {
    let done;
    handlers.periodicsync({ tag: "vigia-expiry-check", waitUntil: (p) => (done = p) });
    await done;
  }
  records.set("/vigia-alerts.json", Response.json({ counts: { "2026-12-12": 1 }, days: [7, 1] }));
  await check();
  assert.equal(shown.length, 0);
  now = new Date(2026, 11, 5, 12).valueOf();
  version = "b".repeat(20);
  await check();
  await check();
  assert.deepEqual(shown.map(([, o]) => o.tag).sort(), ["vigia-digest", "vigia-update"]);
  assert.match(shown.find(([, o]) => o.tag === "vigia-digest")[1].body, /7 días/);
});

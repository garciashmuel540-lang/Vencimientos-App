import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { salePromotion, saleLineTotal, withoutExpiredPromos } from "../../src/lib/vigia/sale-promotions.ts";

const entry = new URL("../../src/lib/vigia/offline-sales.ts", import.meta.url).href;
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === entry && specifier === "@/lib/supabase")
      return next("data:text/javascript,export const supabase=null;", context);
    if (context.parentURL === entry && specifier === "./db")
      return next("data:text/javascript,export const getDb=()=>globalThis.testDB;", context);
    return next(specifier, context);
  },
});
const { calculateSaleCash, offlineSalesCsv, persistSaleDraft, readSaleDraft, saleTotal, validSaleLine } = await import(entry);
hooks.deregister();

const product = { id: "1", name: "Galletas", barcode: "123456", quantity: 1, unitCents: 4000 };
const promo = salePromotion({ priceNow: 33.33, quantityOffer: { minimum: 3, total: 100 } }, 4000);
test("cobra grupos completos sin redondear la unidad y revierte al reducir la cantidad", () => {
  for (const [quantity, expected] of [[1,4000],[2,8000],[3,10000],[4,14000],[6,20000],[2,8000]])
    assert.equal(saleLineTotal({ ...product, promo, quantity }), expected);
  assert.equal(saleLineTotal(product), 4000);
  assert.equal(validSaleLine({ ...product, promo: { minimum: 0, totalCents: 1 } }), false);
});

test("vigencia local inclusiva y fin exacto de Workspace, sin recalcular el historial", () => {
  const end = Date.parse("2026-12-17T06:00:00Z");
  const p = { startDate: "2026-12-16", endDate: "2026-12-16", priceNow: 35 };
  assert.equal(salePromotion(p, 4000, end - 86400001), undefined);
  assert.equal(salePromotion(p, 4000, end), undefined);
  const offer = salePromotion({ ...p, expiresAt: end - 123 }, 4000, end - 124);
  const lines = [{ ...product, promo: offer, quantity: 2 }];
  assert.equal(saleTotal(withoutExpiredPromos(lines, end - 124)), 7000);
  assert.equal(saleTotal(withoutExpiredPromos(lines, end - 123)), 8000);
  assert.equal(saleTotal(lines), 7000);
});

test("no usa importes inseguros, sobreprecios ni condiciones ambiguas como descuentos directos", () => {
  for (const priceNow of [0, -1, NaN, Infinity, 40, 50])
    assert.equal(salePromotion({ priceNow }, 4000), undefined);
  const offer = salePromotion({ priceNow: 25, dynamic: "Llevá dos sabores distintos" }, 4000);
  assert.ok(offer.review);
  assert.equal(saleLineTotal({ ...product, promo: offer }), 4000);
});

test("el total, el vuelto y el CSV usan la misma promoción", () => {
  const lines = [{ ...product, quantity: 4, promo }, product];
  const total = saleTotal(lines);
  assert.equal(total, 18000);
  assert.equal(calculateSaleCash({ currency: "NIO", receivedCents: 20000 }, total, 3662).changeCents, 2000);
  const csv = offlineSalesCsv([{ id: "1", createdAt: new Date().toISOString(), state: "pending", lines }]);
  assert.match(csv, /"4";"40.00";"140.00"/);
  assert.match(csv, /"3 x C\$ 100[.,]00";"20.00"/);
});

test("recupera promociones y el mismo intento de cobro por usuario sin pisar otra ventana", async () => {
  const rows = new Map();
  globalThis.localStorage = { getItem: () => "a" };
  globalThis.testDB = {
    transaction: async (_, __, fn) => fn(),
    sales: { put: row => rows.set(row.id, structuredClone(row)), get: id => structuredClone(rows.get(id)), delete: id => rows.delete(id) },
  };
  const lines = [{ ...product, quantity: 3, promo }];
  const created = await persistSaleDraft("a", undefined, lines);
  assert.deepEqual((await readSaleDraft("a")).lines, lines);
  assert.equal(await readSaleDraft("b"), undefined);
  await assert.rejects(persistSaleDraft("b", undefined, lines), /sesión/);
  const checkout = { id: "retry-id", createdAt: new Date().toISOString(), cash: { receivedCents: 10000 } };
  await persistSaleDraft("a", created, lines, checkout);
  assert.deepEqual((await readSaleDraft("a")).checkout, checkout);
  await assert.rejects(persistSaleDraft("a", created, []), /otra ventana/);
});

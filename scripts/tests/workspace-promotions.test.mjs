import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";

const source = await readFile(new URL("../../src/lib/vigia/workspace-promotions.ts", import.meta.url), "utf8");
const code = stripTypeScriptTypes(source
  .replace('import { getDb } from "./db";', `
    const getDb = () => ({
      products: { where: () => ({ anyOf: () => ({ toArray: async () => [] }) }) },
      history: { where: () => ({ equals: () => ({ filter: () => ({ first: async () => undefined }) }) }) },
    });
  `)
  .replace('import { readWorkspacePromotionsPage, workspacePriceBarcode } from "./workspace-prices";', `
    export let payload, token, calls = 0;
    export const setFixture = (data, session = token) => { payload = data; token = session; };
    const readWorkspacePromotionsPage = async () => {
      calls++;
      if (!payload) throw new Error("offline");
      return payload;
    };
    const workspacePriceBarcode = (code) => code.trim().replace(/^0+/, "");
  `)
  .replace('import { workspacePriceSession } from "./workspace-session";',
    "const workspacePriceSession = () => token;"));

test("reconsulta la promoción 240 → 255 incluso dentro del intervalo normal del caché", async (t) => {
  const pricing = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
  let now = Date.parse("2026-12-07T23:00:00Z");
  t.mock.method(Date, "now", () => now);
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ items: [{ barcode: "123", price: 300, priceC: 300 }] }),
  );
  const item = {
    cod: "123", desc: "Pastel de prueba", desde: "2026-12-07T16:00:00-06:00",
    hasta: "2026-12-08T23:00:00Z", precio: 300, oferta: 240,
  };
  pricing.setFixture({ ofertas: [item], qd: [] }, "session-example");
  assert.equal(pricing.workspacePromotionsCheckedAt(), undefined);
  assert.equal((await pricing.getWorkspacePromotion("000123")).priceNow, 240);
  assert.equal(pricing.workspacePromotionsCheckedAt(), now);
  pricing.setFixture({ ofertas: [{ ...item, oferta: 255 }], qd: [] });
  assert.equal((await pricing.getWorkspacePromotion("123")).priceNow, 240);
  assert.equal(pricing.calls, 1);
  now += 1000;
  assert.equal(await pricing.refreshWorkspacePromotions(true), true);
  assert.equal(pricing.workspacePromotionsCheckedAt(), now);
  assert.equal((await pricing.getWorkspacePromotion("123")).priceNow, 255);
  assert.equal(pricing.calls, 2);

  pricing.setFixture(null);
  now += 1000;
  assert.equal(await pricing.refreshWorkspacePromotions(true), false);
  assert.equal(pricing.workspacePromotionsCheckedAt(), now - 1000);
  assert.equal((await pricing.getWorkspacePromotion("123")).priceNow, 255);
  pricing.setFixture(null, "different-session");
  assert.equal(pricing.workspacePromotionsCheckedAt(), undefined);
  assert.equal(await pricing.getWorkspacePromotion("123"), undefined);
});

test("usa el total de la oferta por cantidad antes de redondear el precio unitario", async (t) => {
  const pricing = await import(`data:text/javascript;base64,${Buffer.from(code + "\n// quantity").toString("base64")}`);
  t.mock.method(Date, "now", () => Date.parse("2026-12-07T23:00:00Z"));
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ items: [
      { barcode: "123", price: 100, priceC: 115 },
      { barcode: "124", price: 20, priceC: 23 },
    ] }),
  );
  const dates = { desde: "2026-12-07T16:00:00-06:00", hasta: "2026-12-08T23:00:00Z" };
  pricing.setFixture({ ofertas: [], qd: [
    { ...dates, cod: "123", precio: 100, lleva: 2, precio_unid_promo: 80.43, oferta: 99 },
    { ...dates, cod: "124", precio: 20, lleva: 3, precio_unid_promo: 10.03, hasta: "2050-12-08T23:00:00Z" },
  ] }, "session-example");
  const first = await pricing.getWorkspacePromotion("123");
  assert.equal(first.priceNow, 92.49);
  assert.deepEqual(first.quantityOffer, { minimum: 2, total: 185 });
  assert.equal(first.startDate, "2026-12-07");
  assert.equal(first.endDate, "2026-12-08");
  const second = await pricing.getWorkspacePromotion("124");
  assert.equal(second.priceNow, 11.53);
  assert.deepEqual(second.quantityOffer, { minimum: 3, total: 34.6 });
  assert.equal(second.endDate, undefined);
});

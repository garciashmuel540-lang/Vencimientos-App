import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const entry = new URL("../../src/lib/vigia/register-sales.ts", import.meta.url).href;
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === entry && specifier === "@/lib/supabase")
      return next("data:text/javascript,export const supabase=null;", context);
    if (context.parentURL === entry && specifier === "./db")
      return next("data:text/javascript,export function getDb() {}", context);
    return next(specifier, context);
  },
});
const { sameRegisterSale } = await import(entry);
hooks.deregister();

test("verifica todos los importes y artículos antes de retirar una venta anterior", () => {
  const sale = { id: "id", owner: "owner", created_at: "2026-12-10T20:30:00Z", payment: "Efectivo",
    cash: { currency: "NIO", receivedCents: 200 }, lines: [{ name: "Pan", unitCents: 150, quantity: 1 }] };
  const confirmed = { ...sale, created_at: "2026-12-10T20:30:00+00:00",
    cash: { receivedCents: 200, currency: "NIO" }, lines: [{ quantity: 1, unitCents: 150, name: "Pan" }] };
  assert.ok(sameRegisterSale(sale, confirmed));
  assert.equal(sameRegisterSale(sale, { ...confirmed, owner: "other" }), false);
  assert.equal(sameRegisterSale(sale, { ...confirmed, cash: { ...confirmed.cash, receivedCents: 250 } }), false);
  assert.equal(sameRegisterSale(sale, { ...confirmed, lines: [{ ...confirmed.lines[0], quantity: 2 }] }), false);
});

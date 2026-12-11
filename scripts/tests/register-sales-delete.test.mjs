import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
const entry = new URL("../../src/lib/vigia/register-sales.ts", import.meta.url).href;
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === entry && specifier === "@/lib/supabase")
      return next("data:text/javascript,export const supabase={rpc:(...args)=>globalThis.mockDelete(...args)};", context);
    if (context.parentURL === entry && specifier === "./db")
      return next("data:text/javascript,export function getDb() {}", context);
    return next(specifier, context);
  },
});
const { deleteRegisterSale } = await import(entry);
hooks.deregister();
Object.defineProperty(globalThis.navigator, "onLine", { value: true });

test("solo quita la venta si Supabase confirma la eliminación", async () => {
  globalThis.mockDelete = async (name, args) => {
    assert.equal(name, "vigia_delete_register_sale");
    assert.deepEqual(args, { p_sale_id: "sale-id" });
    return { data: true, error: null };
  };
  await deleteRegisterSale("sale-id");
  globalThis.mockDelete = async () => ({ data: false, error: null });
  await assert.rejects(deleteRegisterSale("sale-id"), /No se pudo eliminar/);
});

import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const entry = new URL("../../src/lib/vigia/recount-share.ts", import.meta.url).href;
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === entry && specifier === "./recount-font")
      return next("data:text/javascript,export function recountFontCss(){return '';}", context);
    if (context.parentURL === entry && specifier === "./recounts")
      return next("./recounts.ts", context);
    return next(specifier, context);
  },
});
const { recountShareRow } = await import(entry);
hook.deregister();

test("la imagen compartida separa faltantes y sobrantes, sin compensarlos", () => {
  const item = { code: "001", name: "Producto de prueba", system: "10" };
  const row = (physical, system = item.system) => recountShareRow({ ...item, physical, system });
  const cells = (physical, system) => row(physical, system)?.cells ?? null;
  assert.deepEqual(cells("12"), ["001", item.name, "10", "12", "0", "2"]);
  assert.deepEqual(cells("7"), ["001", item.name, "10", "7", "3", "0"]);
  assert.deepEqual(cells("10").slice(-2), ["0", "0"]);
  assert.deepEqual(cells("0").slice(-2), ["10", "0"]);
  assert.deepEqual(cells("2", "").slice(-2), ["—", "—"]);
  assert.deepEqual(cells("2,5", "1").slice(-2), ["0", (1.5).toLocaleString("es-NI")]);
  assert.equal(cells(""), null);
  assert.equal(row("7").status, "falta");
  assert.equal(row("12").status, "sobra");
  assert.equal(row("10").status, "ok");
  assert.equal(row("2", "").status, "pending");
});

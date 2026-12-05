import assert from "node:assert/strict";
import test from "node:test";
import {
  hotDogStoreCode, workspaceHotDogDay, workspaceHotDogReading, answerWorkspaceHotDog,
} from "../../src/lib/vigia/workspace-hot-dog.ts";

const sales = (normal, pay) => Array.from({ length: 29 }, (_, i) => i >= 7 && i < 14 ? pay : normal).join(";");
const data = { dias: 29, desde: "2026-11-02", generado: "2026-11-30 10:00:00", tiendas: [
  { c: "AMPM74", h: sales(4, 8) },
  { c: "AMPM19", h: sales(6, 12) },
] };

test("interpreta A74 y distingue día, otras fechas y una semana", () => {
  assert.equal(hotDogStoreCode("a74"), "AMPM74");
  assert.equal(hotDogStoreCode("AMPM 74"), "AMPM74");
  assert.equal(hotDogStoreCode("a74.quejas"), null);
  assert.equal(workspaceHotDogDay("ayer", "2026-12-05"), "2026-12-04");
  assert.equal(workspaceHotDogDay("el lunes", "2026-12-05"), "2026-12-07");
  assert.equal(workspaceHotDogDay("semana pasada", "2026-12-05"), "2026-11-28");
  assert.equal(workspaceHotDogDay("2026-02-30", "2026-12-05"), null);
});

test("reproduce el Plan Hot Dog: fin de mes usa el factor histórico de pago", () => {
  const r = workspaceHotDogReading(data, "AMPM74", "2026-12-05", 10);
  assert.equal(r.weekMode, "pago");
  assert.equal(r.expected, 8);
  assert.equal(r.weeklyExpected, 56);
  assert.equal(r.actual, null);
  const a = answerWorkspaceHotDog(r, "cual es la meta de hot dog", "AMPM74", 10, "2026-12-05");
  assert.match(a, /estima \*\*8 hot dogs/);
  assert.match(a, /no una cuota oficial/);
  assert.match(a, /2026-11-30/);
  assert.doesNotMatch(a, /AMPM19|registros de inventario/);
});

test("revisa corte y no confunde venta real con pronóstico", () => {
  const old = workspaceHotDogReading(data, "AMPM74", "2026-11-04", 10);
  assert.equal(old.expected, 4);
  assert.equal(old.actual, 4);
  assert.equal(old.weeklyActual, 28);
  assert.match(answerWorkspaceHotDog(old, "cuantos se vendieron", "AMPM74", 10, "2026-12-05"), /RMH registró \*\*4 hot dogs/);
  const open = workspaceHotDogReading(data, "AMPM74", "2026-11-30", 10);
  assert.match(answerWorkspaceHotDog(open, "cuantos se vendieron", "AMPM74", 10, "2026-11-30"), /no tiene ventas cerradas/);
  assert.match(answerWorkspaceHotDog(old, "cuota oficial", "AMPM74", 10, "2026-11-30"), /no muestra una cuota oficial/);
});

test("no inventa datos ni cambia de tienda con una fuente incompleta", () => {
  assert.equal(workspaceHotDogReading({ ...data, dias: 2 }, "AMPM74", "2026-12-05", 10), null);
  assert.equal(workspaceHotDogReading(data, "AMPM44", "2026-12-05", 10), null);
  assert.equal(workspaceHotDogReading({ ...data, tiendas: [{ c: "AMPM74", h: "error" }] }, "AMPM74", "2026-12-05", 10), null);
});

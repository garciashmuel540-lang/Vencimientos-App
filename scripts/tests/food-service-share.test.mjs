import test from "node:test";
import assert from "node:assert/strict";
import { calcFSItem, roundFSQuantity } from "../../src/lib/vigia/food-service-calc.ts";
import { FS_PRODUCTS } from "../../src/lib/vigia/food-service-catalog.ts";
import { foodServiceShareRow, foodServiceShareRows, hasFSShareData } from "../../src/lib/vigia/food-service-share.ts";

test("share excludes empty rows but preserves explicit zero and partial measurements", () => {
  for (const row of [undefined, null, { opened: null, sealed: null, system_qty: null }])
    assert.equal(hasFSShareData(row), false);
  for (const field of ["opened", "sealed", "system_qty"]) {
    assert.equal(
      hasFSShareData({ opened: null, sealed: null, system_qty: null, [field]: 0 }),
      true,
    );
  }
});

const cappuccino = FS_PRODUCTS.find(({ itemCode }) => itemCode === "AMPMFSI0326");
const count = { opened: 1613, sealed: 3, system_qty: 4.13 };

test("rounded physical and system quantities that match are correct, including positive and negative residues", () => {
  for (const system_qty of [4.126, 4.13, 4.134]) {
    const result = calcFSItem(cappuccino, { ...count, system_qty });
    assert.equal(result.inventory, 4.13);
    assert.equal(roundFSQuantity(system_qty), 4.13);
    assert.equal(result.difference, 0);
    assert.equal(result.status, "ok");
    assert.equal(result.label, "Correcto");
  }
});

test("differences follow the visible quantities on either side of a rounding boundary", () => {
  for (const [system_qty, difference, status] of [
    [4.135, -0.01, "falta"],
    [4.1249, 0.01, "sobra"],
  ]) {
    const result = calcFSItem(cappuccino, { ...count, system_qty });
    assert.equal(result.difference, difference);
    assert.equal(result.status, status);
    assert.equal(result.label, `${status === "falta" ? "Falta" : "Sobra"} 0.01`);
  }
  assert.equal(calcFSItem(cappuccino, { ...count, system_qty: null }).status, "incompleto");
  assert.equal(calcFSItem(cappuccino, { opened: 0, sealed: 0, system_qty: 0 }).status, "ok");
});

test("compartir Food Service separa faltantes y sobrantes en las columnas del recuento", () => {
  const shortage = foodServiceShareRow(cappuccino, { ...count, system_qty: 4.135 });
  assert.deepEqual(shortage.cells.slice(2), ["4.14", "4.13", "0.01", "0"]);
  assert.equal(shortage.status, "falta");
  const surplus = foodServiceShareRow(cappuccino, { ...count, system_qty: 4.1249 });
  assert.deepEqual(surplus.cells.slice(2), ["4.12", "4.13", "0", "0.01"]);
  assert.equal(surplus.status, "sobra");
  assert.equal(surplus.cells[0], "AMPMFSI0326");
  assert.deepEqual(foodServiceShareRow(cappuccino, count).cells.slice(4), ["0", "0"]);
});

test("la hoja conserva ceros y no inventa diferencias para filas incompletas", () => {
  assert.equal(foodServiceShareRow(cappuccino, null), null);
  const partial = foodServiceShareRow(cappuccino, { opened: null, sealed: 0, system_qty: 0 });
  assert.equal(partial.status, "pending");
  assert.deepEqual(partial.cells.slice(2), ["0", "—", "—", "—"]);
  const zeros = foodServiceShareRow(cappuccino, { opened: 0, sealed: 0, system_qty: 0 });
  assert.equal(zeros.status, "ok");
  assert.deepEqual(zeros.cells.slice(2), ["0", "0", "0", "0"]);
});

test("el conteo general separa café, relish y salchichas según sus categorías", () => {
  const relish = FS_PRODUCTS.find(({ code }) => code === "FSI_RELISH_128");
  const sausage = FS_PRODUCTS.find(({ code }) => code === "FSI_SALCHICHA_DELMOR_15");
  const secondCoffee = FS_PRODUCTS.find(({ category, code }) => category === "cafe" && code !== cappuccino.code);
  const products = [cappuccino, relish, sausage, secondCoffee];
  const rows = foodServiceShareRows(products, () => count);
  assert.deepEqual(rows.map((row) => row.section), [
    "Café / Nescafé", "Café / Nescafé", "Ingredientes", "Pan y Salchichas",
  ]);
  assert.equal(rows[2].cells[0], relish.itemCode);
  assert.equal(rows[3].cells[0], sausage.itemCode);
  const category = foodServiceShareRows(products, () => count, "pan");
  assert.equal(category.length, 1);
  assert.equal(category[0].section, undefined);
  assert.equal(category[0].cells[0], sausage.itemCode);
  assert.deepEqual(foodServiceShareRows(products, () => null), []);
});

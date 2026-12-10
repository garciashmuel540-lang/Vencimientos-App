import test from "node:test";
import assert from "node:assert/strict";
import {
  quantity,
  compareRecount,
  mergeDocumentRows,
  reconcileDocumentVision,
  mergeRecountReread,
  readDocumentRows,
} from "../../src/lib/vigia/recounts.ts";
import { reconcileRecountCatalog } from "../../src/lib/vigia/recount-catalog.ts";
const word = (text, x, y) => ({
  text,
  bbox: { x0: x, x1: x + text.length * 10, y0: y, y1: y + 20 },
});
test("zero is counted, missing and invalid counts are pending, differences are accurate", () => {
  assert.equal(compareRecount({ system: "5", physical: "" }).status, "pending");
  assert.equal(compareRecount({ system: "", physical: "0" }).status, "pending");
  assert.equal(compareRecount({ system: "5", physical: "0" }).difference, -5);
  assert.equal(compareRecount({ system: "5", physical: "5" }).status, "ok");
  assert.equal(compareRecount({ system: "5", physical: "6.5" }).difference, 1.5);
  assert.equal(compareRecount({ system: "0", physical: "-1" }).status, "falta");
  assert.equal(compareRecount({ system: "5", physical: "−1,25" }).difference, -6.25);
  assert.equal(compareRecount({ system: "-2", physical: "-2" }).status, "ok");
  assert.equal(quantity("1,234.50"), 1234.5);
  assert.equal(quantity("1.234,50"), 1234.5);
  assert.equal(quantity("0,5"), 0.5);
  assert.equal(quantity("12abc"), null);
});
test("OCR uses system column, keeps leading zeros and does not use product size or price", () => {
  const words = [
    word("Código", 0, 0),
    word("Producto", 200, 0),
    word("Sistema", 800, 0),
    word("Precio", 1000, 0),
    word("050000122424", 0, 40),
    word("Cocoa", 200, 40),
    word("680gr", 300, 40),
    word("4", 830, 40),
    word("98.50", 1000, 40),
  ];
  const rows = readDocumentRows(words, [
    { barcode: "050000122424", name: "Cocoa Mix 680gr", category: "Café" },
  ]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].code, "050000122424");
  assert.equal(rows[0].system, "4");
  assert.equal(rows[0].physical, "");
});
test("unknown columns require review instead of guessing a quantity", () => {
  const rows = readDocumentRows(
    [word("1234567", 0, 20), word("Producto", 200, 20), word("3", 800, 20), word("50", 1000, 20)],
    [],
  );
  assert.equal(rows[0].system, "");
  assert.deepEqual(rows[0].candidates, ["3", "50"]);
});
test("Cantidad Disponible excludes a weight misread as a number in Descripción", () => {
  const header = [
    word("Código", 0, 0),
    word("Descripción", 350, 0),
    word("Cantidad", 700, 0),
    word("Disponible", 800, 0),
  ];
  const product = [word("022000018465", 0, 40), word("Skittles", 350, 40), word("61.59", 480, 40)];
  assert.equal(readDocumentRows([...header, ...product], [])[0].system, "");
  assert.equal(readDocumentRows([...header, ...product, word("9", 704, 40)], [])[0].system, "9");
});

test("signed amounts in separate columns exclude price, preserve leading zeros and include the last row", () => {
  const rows = readDocumentRows([
    word("Código", 0, 0),
    word("Producto", 200, 0),
    word("Sistema", 630, 0),
    word("Físico", 800, 0),
    word("Precio", 970, 0),
    word("0012", 0, 50),
    word("Paquete", 200, 50),
    word("250", 295, 50),
    word("−", 642, 50),
    word("2,5", 656, 50),
    word("-1", 825, 50),
    word("80", 980, 50),
    word("0013", 0, 85),
    word("Último", 200, 85),
    word("49,95", 980, 85),
    word("Subtotal", 220, 120),
    word("200", 655, 120),
  ]);
  assert.deepEqual(
    rows.map(({ code, name, system, suggestedPhysical, candidates }) => ({
      code,
      name,
      system,
      suggestedPhysical,
      candidates,
    })),
    [
      {
        code: "0012",
        name: "Paquete 250",
        system: "-2.5",
        suggestedPhysical: "-1",
        candidates: ["-2.5"],
      },
      { code: "0013", name: "Último", system: "", suggestedPhysical: undefined, candidates: [] },
    ],
  );
});

test("conflicting readings remain pending and a missed row is restored in reading order", () => {
  const row = (code, name, system) => ({
    id: code,
    code,
    name,
    system,
    physical: "",
    raw: name,
    candidates: [],
  });
  const [coffee, cocoa, tea] = [
    row("00001", "Café", "1"),
    row("00002", "Cocoa", "0"),
    row("00003", "Té", "2"),
  ];
  const rows = mergeDocumentRows([coffee, tea], [{ ...coffee, system: "-1" }, cocoa, tea]);
  assert.deepEqual(
    rows.map(({ code, system, candidates }) => [code, system, candidates]),
    [
      ["00001", "", ["1", "-1"]],
      ["00002", "0", []],
      ["00003", "2", []],
    ],
  );
});

function scannedItem(id, fields = {}) {
  return {
    id,
    code: "000123",
    name: "Arroz",
    category: "Documento",
    system: "",
    physical: "",
    raw: "000123 Arroz",
    candidates: [],
    ...fields,
  };
}

test("rereading a readable page keeps negative counts and edits on their original rows", () => {
  const first = scannedItem("first", { sourcePage: 0, physical: "-3", system: "10" });
  const second = scannedItem("second", {
    sourcePage: 1,
    physical: "-8",
    system: "7",
    category: "Despensa",
  });
  const recovered = mergeRecountReread(
    [first, second],
    [
      { index: 0, items: [] },
      {
        index: 1,
        items: [
          scannedItem("fresh", { system: "11", notes: "2 + 1" }),
          scannedItem("new", { code: "000124", name: "Café", raw: "000124 Café", system: "0" }),
        ],
      },
    ],
  );
  assert.deepEqual(recovered.items, [
    first,
    { ...second, notes: "2 + 1", stockPreview: undefined, suggestedPhysical: undefined },
    scannedItem("new", {
      code: "000124",
      name: "Café",
      raw: "000124 Café",
      system: "0",
      sourcePage: 1,
    }),
  ]);
  assert.equal(recovered.ambiguous, 0);
});

test("rereading legacy photos keeps an ambiguous duplicate with its saved count", () => {
  const first = scannedItem("first", { physical: "-3" });
  const second = scannedItem("second", { physical: "2" });
  const repeated = scannedItem("fresh", { system: "11" });
  for (const pages of [
    [
      { index: 0, items: [] },
      { index: 1, items: [repeated] },
    ],
    [{ index: 0, items: [repeated] }],
  ]) {
    assert.deepEqual(mergeRecountReread([first, second], pages), {
      items: [first, second],
      ambiguous: 1,
    });
  }
});

test("a full reread fills an empty system quantity in a uniquely matched older record", () => {
  const saved = scannedItem("previous", { physical: "-4,5" });
  const result = mergeRecountReread(
    [saved],
    [{ index: 0, items: [scannedItem("fresh", { system: "0" })] }],
  );
  assert.deepEqual(
    result.items.map(({ id, system, physical, sourcePage }) => [id, system, physical, sourcePage]),
    [["previous", "0", "-4,5", 0]],
  );
  assert.equal(result.ambiguous, 0);
});

test("a blank catalog barcode never replaces the description read from the sheet", () => {
  const item = {
    id: "row",
    code: "",
    name: "[Durex Extra Seguro 3Und",
    category: "Documento",
    system: "10",
    physical: "",
    raw: "[Durex Extra Seguro 3Und",
    candidates: [],
  };
  const unrelated = { barcode: "", name: "Tapita Futbolera", category: "otros" };
  assert.deepEqual(reconcileRecountCatalog([item], [unrelated]), [item]);
  const [matched] = reconcileRecountCatalog(
    [item],
    [unrelated, { barcode: "7501159033442", name: "Durex Extra Seguro 3Und" }],
  );
  assert.equal(matched.name, "Durex Extra Seguro 3Und");
  assert.equal(matched.code, "7501159033442");
  assert.equal(matched.system, "10");
});
test("an unrelated catalog name cannot overwrite a clearly different OCR description", () => {
  const item = {
    id: "row",
    code: "12345678",
    name: "Durex Extra Seguro 3Und",
    category: "Documento",
    system: "10",
    physical: "",
    raw: "Durex Extra Seguro 3Und",
    candidates: [],
  };
  const [result] = reconcileRecountCatalog(
    [item],
    [{ barcode: item.code, name: "Tapita Futbolera" }],
  );
  assert.equal(result.name, item.name);
  assert.equal(result.code, "");
});

test("OCR combines two header lines and separates physical stock, system stock and price", () => {
  const [row] = readDocumentRows([
    word("Código", 0, 10),
    word("Descripción", 240, 10),
    word("Cant.", 560, 10),
    word("Cant.", 750, 10),
    word("Disponible", 560, 31),
    word("Física", 750, 31),
    word("Precio", 930, 31),
    word("001234567", 0, 70),
    word("Bebida", 240, 70),
    word("500", 320, 70),
    word("19", 575, 70),
    word("0", 760, 70),
    word("22.50", 930, 70),
  ]);
  assert.equal(row.code, "001234567");
  assert.equal(row.system, "19");
  assert.equal(row.suggestedPhysical, "0");
  assert.equal(row.physical, "");
});

test("compound article header, circled stock and printed pack sizes remain separate", () => {
  const rows = readDocumentRows([
    word("Código", 0, 0), word("de", 68, 0), word("búsqueda", 96, 0),
    word("de", 190, 0), word("Artículo", 217, 0), word("Descripción", 350, 0),
    word("Cantidad", 690, 0), word("Disponible", 790, 0),
    word("7404001753669", 0, 40), word("Vive Original x 3 unidades", 350, 40), word("(12)", 690, 40),
    word("022000005120", 0, 80), word("Five Cobalt 40.5 gramos", 350, 80), word("12", 690, 80),
    word("022000005144", 0, 120), word("Five Rain 40.5 gramos", 350, 120), word("3", 690, 120),
  ]);
  assert.deepEqual(rows.map(r => [r.code, r.name, r.system]), [
    ["7404001753669", "Vive Original x 3 unidades", "12"],
    ["022000005120", "Five Cobalt 40.5 gramos", "12"],
    ["022000005144", "Five Rain 40.5 gramos", "3"],
  ]);
  const extras = [{...rows[0], system:"3"}, {...rows[1], code:"123456789", name:"Ajeno"}];
  const checked = reconcileDocumentVision(rows, rows.map(r => r.raw).join("\n"), extras);
  assert.equal(checked.length, 3);
  assert.equal(checked[0].system, "");
  const reconciled = reconcileRecountCatalog(rows, [{barcode:"999999999999", name:rows[1].name}]);
  assert.equal(reconciled[1].code, rows[1].code);
});

test("a third document reading does not silently resolve a stock disagreement", () => {
  const item = (id, system) => ({
    id, code: "00050", name: "Producto de prueba", category: "Documento",
    system, physical: "", raw: "", candidates: [],
  });
  const rows = reconcileDocumentVision([item("local", "10")], "", [item("gemini", "11")], [item("llama", "10")]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].system, "");
  assert.deepEqual([...rows[0].candidates].sort(), ["10", "11"]);
});

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";

// Exercise the production sync without IndexedDB, credentials or live prices.
const source = await readFile(
  new URL("../../src/lib/vigia/workspace-prices.ts", import.meta.url),
  "utf8",
);
const mockDb = `
let db, history;
export function useTestDb(next, log) { db = next; history = log; }
const getDb = () => db;
const addHistory = async (entry) => history.push(entry);
`;
const code = stripTypeScriptTypes(
  source.replace('import { addHistory, getDb } from "./db";', mockDb),
);
const { applyWorkspacePriceIncreases, useTestDb, workspacePriceAfterIncrease } = await import(
  `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`
);

const row = (id, barcode, priceC) => ({ id, barcode, name: id, priceC });
const change = (before, after) => ({ precio_antes: before, precio_despues: after });
function setup(catalog, products) {
  const history = [];
  const writes = [];
  const table = (records, key) => ({
    toArray: async () => records,
    update: async (id, values) => {
      writes.push(id);
      Object.assign(records.find((record) => record[key] === id), values);
    },
  });
  useTestDb(
    {
      catalog: table(catalog, "barcode"),
      products: table(products, "id"),
      history: {},
      transaction: async (...args) => args.at(-1)(),
    },
    history,
  );
  return { history, writes };
}

test("sube solo los registros elegibles aunque otro lote ya cueste más", async () => {
  const catalog = [row("a", "00123", 10)];
  const products = [row("alto", "123", 20), row("bajo", "0123", 12)];
  const { history, writes } = setup(catalog, products);
  const increases = new Map([["123", change(10, 15)]]);

  assert.deepEqual(await applyWorkspacePriceIncreases(increases), new Map([["123", 15]]));
  assert.deepEqual(catalog.map((p) => p.priceC), [15]);
  assert.equal(catalog[0].workspacePrice, true);
  assert.deepEqual(products.map((p) => p.priceC), [20, 15]);
  assert.deepEqual(history.map((entry) => entry.productId), ["bajo"]);
  assert.deepEqual(await applyWorkspacePriceIncreases(increases), new Map());
  assert.deepEqual(writes, ["00123", "bajo"]);
});

test("conserva el catálogo más alto y no aplica rebajas ni montos inválidos", async () => {
  const catalog = [row("a", "123", 20), row("b", "567", 25), row("c", "789", 12)];
  const products = [row("bajo", "123", 10), row("sin-precio", "123", undefined)];
  const { writes } = setup(catalog, products);
  const increases = new Map([
    ["123", change(10, 15)],
    ["567", change(25, 20)],
    ["789", change(12, NaN)],
    ["404", change(10, 15)],
  ]);

  assert.deepEqual(await applyWorkspacePriceIncreases(increases), new Map([["123", 15]]));
  assert.deepEqual(catalog.map((p) => p.priceC), [20, 25, 12]);
  assert.deepEqual(products.map((p) => p.priceC), [15, 15]);
  assert.deepEqual(writes, ["bajo", "sin-precio"]);
});

test("el escaneo y las etiquetas normales conservan un precio visible más alto", () => {
  assert.equal(workspacePriceAfterIncrease(20, 15), 20);
  assert.equal(workspacePriceAfterIncrease(12, 15), 15);
  assert.equal(workspacePriceAfterIncrease(undefined, 15), 15);
  assert.equal(workspacePriceAfterIncrease(NaN, 15), 15);
});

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
const { applyWorkspacePriceChanges, useTestDb } = await import(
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
      Object.assign(
        records.find((record) => record[key] === id),
        values,
      );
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

test("aplica el precio vigente a todos los registros del mismo código", async () => {
  const catalog = [row("a", "00123", 10)];
  const products = [row("alto", "123", 20), row("bajo", "0123", 12)];
  const { history, writes } = setup(catalog, products);
  const changes = new Map([["123", change(10, 15)]]);

  assert.deepEqual(await applyWorkspacePriceChanges(changes), new Map([["123", 15]]));
  assert.deepEqual(
    catalog.map((p) => p.priceC),
    [15],
  );
  assert.equal(catalog[0].workspacePrice, true);
  assert.deepEqual(
    products.map((p) => p.priceC),
    [15, 15],
  );
  assert.deepEqual(
    history.map((entry) => entry.productId),
    ["alto", "bajo"],
  );
  assert.deepEqual(await applyWorkspacePriceChanges(changes), new Map());
  assert.deepEqual(writes, ["00123", "alto", "bajo"]);
});

test("aplica rebajas y omite los montos inválidos y los códigos desconocidos", async () => {
  const catalog = [row("a", "123", 20), row("b", "567", 25), row("c", "789", 12)];
  const products = [row("bajo", "123", 10), row("sin-precio", "123", undefined)];
  const { writes } = setup(catalog, products);
  const changes = new Map([
    ["123", change(10, 15)],
    ["567", change(25, 20)],
    ["789", change(12, NaN)],
    ["404", change(10, 15)],
  ]);

  assert.deepEqual(
    await applyWorkspacePriceChanges(changes),
    new Map([
      ["123", 15],
      ["567", 20],
    ]),
  );
  assert.deepEqual(
    catalog.map((p) => p.priceC),
    [15, 20, 12],
  );
  assert.deepEqual(
    products.map((p) => p.priceC),
    [15, 15],
  );
  assert.deepEqual(writes, ["123", "bajo", "sin-precio", "567"]);
});

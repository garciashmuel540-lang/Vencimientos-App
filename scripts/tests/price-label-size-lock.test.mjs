import assert from "node:assert/strict";
import test from "node:test";
import {
  defaultShelfSize, fitShelfSheet, readPrintSizeLock, resolvePrintSize,
} from "../../src/lib/vigia/shelf-size.ts";

test("restaura 6,2 × 2,6 cm y no cambia el tamaño ni el tipo", () => {
  const lock = readPrintSizeLock(JSON.stringify({ kind: "shelf", size: { width: 62, height: 26 } }));
  for (const count of [1, 2, 50]) {
    assert.deepEqual(resolvePrintSize(lock, true, true, defaultShelfSize, count),
      { large: false, size: { width: 62, height: 26 } });
  }
  assert.deepEqual(resolvePrintSize(null, false, false, defaultShelfSize, 1),
    { large: false, size: defaultShelfSize });
});

test("bloquear modo automático congela las medidas exactas aunque cambien las copias", () => {
  const shown = fitShelfSheet(7);
  assert.notDeepEqual(shown, fitShelfSheet(40));
  assert.equal(Number.isInteger(shown.width), false);
  const lock = readPrintSizeLock(JSON.stringify({ kind: "shelf", size: shown }));
  assert.deepEqual(resolvePrintSize(lock, false, true, defaultShelfSize, 40).size, shown);
  assert.deepEqual(resolvePrintSize(null, false, true, defaultShelfSize, 40).size, fitShelfSheet(40));
});

test("restaura cartel grande e ignora configuraciones dañadas", () => {
  const sign = readPrintSizeLock('{"kind":"sign"}');
  assert.equal(resolvePrintSize(sign, false, true, defaultShelfSize, 5).large, true);
  for (const value of [null, "{", "3", '{"kind":"shelf","size":{"width":900,"height":24}}',
    '{"kind":"shelf","size":{"width":"62","height":26}}']) assert.equal(readPrintSizeLock(value), null);
});

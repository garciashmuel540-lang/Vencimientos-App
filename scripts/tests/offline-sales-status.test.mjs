import assert from "node:assert/strict";
import test from "node:test";
import { offlineSalesStatus, offlineSalesTitle } from "../../src/lib/vigia/offline-sales-status.ts";

test("la luz del Facturador offline solo está verde con el registro y la copia local listos", () => {
  assert.equal(offlineSalesTitle, "Facturador offline");
  assert.equal(offlineSalesStatus({ storageReady: false, offlineReady: true }).state, "checking");
  assert.equal(offlineSalesStatus({ storageReady: true }).state, "checking");
  assert.equal(offlineSalesStatus({ storageReady: true, offlineReady: true }).state, "ready");
});

test("la luz es roja si falla la copia offline, la lectura o el guardado", () => {
  assert.equal(offlineSalesStatus({ storageReady: true, offlineReady: false }).state, "problem");
  assert.equal(offlineSalesStatus({ storageReady: false, offlineReady: true, storageError: true }).state, "problem");
  assert.equal(offlineSalesStatus({ storageReady: true, offlineReady: true, saveError: true }).state, "problem");
});

import assert from "node:assert/strict";
import test from "node:test";
import { makePriceLabel } from "../../src/lib/vigia/shelf-price.ts";

const product = {
  barcode: "123456789012", name: "6PK de prueba", found: true, brand: "Prueba", presentation: "6PK",
  price: 263, priceC: 280, promotion: { priceNow: 255 },
};

test("la etiqueta de góndola usa solo el precio al consumidor, no la promoción", () => {
  const label = makePriceLabel(product);
  assert.equal(label.amount, 280);
  assert.equal(label.barcode, product.barcode);
  assert.ok(!("promotion" in label));
});

test("no imprime el precio antes de IVA ni una promoción si falta el precio al consumidor", () => {
  assert.equal(makePriceLabel({ ...product, priceC: undefined }), null);
  assert.equal(makePriceLabel({ ...product, priceC: Infinity }), null);
  assert.equal(makePriceLabel({ ...product, found: false }), null);
});

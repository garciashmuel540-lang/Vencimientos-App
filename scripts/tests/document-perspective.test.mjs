import assert from "node:assert/strict";
import test from "node:test";
import { documentCorners } from "../../src/lib/vigia/document-perspective.ts";

test("detecta los cuatro bordes de una hoja en perspectiva y conserva una foto sin bordes", () => {
  const width = 180,
    height = 144,
    data = new Uint8ClampedArray(width * height * 4);
  for (let y = 18; y < 130; y++) {
    const inset = Math.floor((y - 18) * 0.13);
    for (let x = 20 + inset; x < 162 - inset; x++)
      data.fill(235, (y * width + x) * 4, (y * width + x) * 4 + 4);
  }
  const corners = documentCorners({ width, height, data });
  assert.ok(corners);
  assert.ok(corners[0].x < corners[3].x - 10 && corners[1].x > corners[2].x + 10);
  data.fill(235);
  assert.equal(documentCorners({ width, height, data }), null);
});

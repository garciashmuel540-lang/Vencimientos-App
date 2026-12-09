import assert from "node:assert/strict";
import test from "node:test";
import { readLaColoniaPhoto } from "../../src/lib/vigia/la-colonia-photo.ts";

test("acepta la foto de la botella por el EAN exacto, incluso con cero inicial", async (t) => {
  const photo = "https://lacolonia.vteximg.com.br/arquivos/ids/239044/641194001017-1.jpg";
  t.mock.method(globalThis, "fetch", async (url) => {
    assert.equal(url.searchParams.get("fq"), "alternateIds_Ean:641194001017");
    return Response.json([
      {
        productName: "Victoria Clásica Lata",
        items: [{ ean: "641194000010", images: [{ imageUrl: photo }] }],
      },
      {
        productName: "Victoria Clásica Botella 350 ml",
        items: [
          { ean: "0641194001017", images: [{ imageUrl: "https://otro-catalogo.example/pack.jpg" }, { imageUrl: photo }] },
        ],
      },
    ]);
  });
  assert.deepEqual(await readLaColoniaPhoto("0641194001017"), {
    name: "Victoria Clásica Botella 350 ml", image: photo,
  });
});

test("no asocia la foto de una presentación con otro código", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json([
    { productName: "Victoria Clásica Lata", items: [{ ean: "641194000010", images: [
      { imageUrl: "https://lacolonia.vteximg.com.br/arquivos/ids/1/lata.jpg" },
    ] }] },
  ]));
  assert.equal(await readLaColoniaPhoto("641194001017"), null);
});

import { mkdir, copyFile, readdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
const require = createRequire(import.meta.url);
const target = "public/ocr";
await mkdir(target, { recursive: true });
const core = dirname(require.resolve("tesseract.js-core/package.json"));
for (const file of await readdir(core))
  if (/\.wasm(?:\.js)?$/.test(file)) await copyFile(join(core, file), join(target, file));
await copyFile(
  join(dirname(require.resolve("tesseract.js/package.json")), "dist/worker.min.js"),
  join(target, "worker.min.js"),
);
await copyFile(
  join(
    dirname(require.resolve("@tesseract.js-data/spa/package.json")),
    "4.0.0_best_int/spa.traineddata.gz",
  ),
  join(target, "spa.traineddata.gz"),
);
console.log("OCR assets ready");

// Serve the browser inference runtime from Vigía along with its matching WASM.
const runtime = dirname(require.resolve("onnxruntime-web/ort-wasm-simd-threaded.wasm"));
for (const name of ["ort.wasm.min.mjs", "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"])
  await copyFile(join(runtime, name), join(target, name));
await copyFile(join(dirname(require.resolve("paddleocr")), "index.mjs"), join(target, "paddleocr.mjs"));

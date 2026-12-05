import * as ort from "./ocr/ort.wasm.min.mjs";
import { PaddleOcrService } from "./ocr/paddleocr.mjs";

ort.env.logLevel = "error";
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = new URL("./ocr/", self.location.href).href;
let model;

async function asset(name) {
  const response = await fetch("/models/ppocrv5-latin/" + name);
  if (!response.ok) throw new Error("No se pudo cargar el modelo de lectura.");
  return response;
}

async function loadModel() {
  const [detection, recognition, dictionary] = await Promise.all([
    asset("detection.onnx").then((r) => r.arrayBuffer()),
    asset("recognition.onnx").then((r) => r.arrayBuffer()),
    asset("characters.json").then((r) => r.json()),
  ]);
  return PaddleOcrService.createInstance({
    ort,
    modelPreset: "PP-OCRv5_mobile",
    detection: { modelBuffer: detection, maxSideLength: 1280 },
    recognition: { modelBuffer: recognition, charactersDictionary: dictionary, useSpaceChar: true },
  });
}

self.onmessage = async ({ data }) => {
  try {
    model ??= loadModel();
    const results = await (
      await model
    ).recognize({ width: data.width, height: data.height, data: new Uint8Array(data.buffer) });
    const words = [];
    for (const { text, confidence, box } of results) {
      // Paddle returns one polygon per text run. Keep tokens inside that run
      // so inventory headers and codes keep their position on the page.
      for (const token of text.matchAll(/\S+/gu)) {
        words.push({
          text: token[0],
          confidence: confidence * 100,
          bbox: {
            x0: box.x + (box.width * token.index) / text.length,
            x1: box.x + (box.width * (token.index + token[0].length)) / text.length,
            y0: box.y,
            y1: box.y + box.height,
          },
        });
      }
    }
    self.postMessage({ words, text: results.map((r) => r.text).join("\n") });
  } catch (err) {
    self.postMessage({ error: String(err) });
  }
};

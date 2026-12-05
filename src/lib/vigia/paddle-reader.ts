import type { OCRWord } from "./recounts";

export type PageReading = { text: string; words: OCRWord[] };

// One worker per batch keeps the models warm between pages, and releases WASM
// memory when the user cancels or finishes the last page.
export function readPaddlePage(worker: Worker, image: ImageData, signal?: AbortSignal) {
  return new Promise<PageReading>((resolve, reject) => {
    const finish = () => {
      clearTimeout(timeout);
      worker.onmessage = null;
      worker.onerror = null;
      signal?.removeEventListener("abort", cancel);
    };
    const fail = (reason: unknown) => {
      finish();
      reject(reason);
    };
    const cancel = () => fail(new DOMException("Lectura cancelada", "AbortError"));
    const timeout = setTimeout(() => fail(new Error("El motor local tardó demasiado.")), 90_000);
    worker.onerror = () => fail(new Error("No se pudo iniciar PaddleOCR."));
    worker.onmessage = ({ data }) => {
      if (data.error) return fail(new Error(data.error));
      finish();
      resolve(data);
    };
    if (signal?.aborted) return cancel();
    signal?.addEventListener("abort", cancel, { once: true });
    worker.postMessage({ width: image.width, height: image.height, buffer: image.data.buffer }, [
      image.data.buffer,
    ]);
  });
}

import { readPaddlePage, type PageReading } from "./paddle-reader";
import { flattenDocument } from "./document-perspective";
import { createWorker, PSM, type Worker } from "tesseract.js";
import { circledStockCell } from "./recount-circles";
import { straightenInventoryPage } from "./recount-deskew";
import { detectInventoryGrid, sampleInventoryCell } from "./recount-grid";
import {
  readPrintNumber,
  printNumberExamples,
  wholeStockShape,
  type StockGlyph,
} from "./recount-glyphs";
import {
  mergeDocumentRows,
  reconcileDocumentVision,
  quantity,
  readDocumentTable,
  type OCRWord,
  type RecountCell,
  type RecountItem,
} from "./recounts";

import type { RecountVisionRead } from "./recount-vision";

export type ScannedPage = {
  text: string;
  items: RecountItem[];
  failed?: boolean;
  onlineProviders?: RecountVisionRead["provider"][];
};

function strongAgreement(readings: { value: string; confidence: number }[]) {
  const strong = readings.filter(({ confidence }) => confidence >= 85);
  return strong.length >= 2 && strong.every(({ value }) => value === strong[0].value);
}

function printedAmount(text: string) {
  if (!/^\s*[-−–]?\s*\d{1,7}(?:[.,]\d{1,6})?\s*$/.test(text)) return null;
  const value = quantity(text);
  return value === null ? null : String(value);
}

async function readGrid(
  worker: Worker,
  image: ImageData,
  words: OCRWord[],
  onProgress: (message: string) => void,
  signal?: AbortSignal,
) {
  const grid = detectInventoryGrid(image, words);
  if (!grid) return undefined;
  const items: RecountItem[] = [];
  const rowIndices: number[] = [];
  const shapes: StockGlyph[][] = [];
  const stockParts: [StockGlyph, StockGlyph][][] = [];
  const observed: { value: string; confidence: number }[][] = [];
  const rows = grid.rules.length - 1;
  await worker.setParameters({
    tessedit_pageseg_mode: PSM.SINGLE_LINE,
    tessedit_char_whitelist: "",
  });
  for (let row = 0; row < rows; row++) {
    signal?.throwIfAborted();
    onProgress(`Leyendo productos ${row + 1} de ${rows}…`);
    const cell = sampleInventoryCell(image, grid, row, "identity");
    const { data } = await worker.recognize(cell);
    cell.width = cell.height = 0;
    const raw = data.text.trim().replace(/\s+/g, " ");
    const match = raw.match(/^\W*((?:\d[\d ]{4,18}\d|[A-Z]{2,}\d{3,}))(?:\s+|[^\w]+)\s*(.*)$/i);
    const code = match?.[1].replace(/\s/g, "") ?? "";
    if (!code && !/\p{L}{2}/u.test(raw)) continue;
    if (/^(total|subtotal|pagina|impreso)\b/i.test(raw)) continue;
    rowIndices.push(row);
    items.push({
      id: crypto.randomUUID(),
      code,
      name: match ? match[2].trim() || "Descripción pendiente" : raw,
      category: "Documento",
      system: "",
      physical: "",
      raw,
      candidates: [],
    });
  }
  await worker.setParameters({ tessedit_char_whitelist: "0123456789.,-" });
  for (let index = 0; index < items.length; index++) {
    const row = rowIndices[index];
    signal?.throwIfAborted();
    onProgress(`Leyendo cantidades ${row + 1} de ${rows}…`);
    const readings: { value: string; confidence: number }[] = [];
    for (const [inkThreshold, wide] of [
      [7, false],
      [13, false],
      [10, true],
      [16, true],
    ] as const) {
      const cell = sampleInventoryCell(image, grid, row, "stock", inkThreshold, wide);
      if (grid.stockRight && (inkThreshold === 10 || inkThreshold === 7)) {
        shapes[index] ??= [];
        for (const threshold of [85, 128, 175, 210]) {
          const shape = wholeStockShape(cell, threshold);
          if (shape) shapes[index].push(shape);
          const left = wholeStockShape(cell, threshold, "left"),
            right = wholeStockShape(cell, threshold, "right");
          if (left && right) {
            (stockParts[index] ??= []).push([left, right]);
          }
        }
      }
      const { data } = await worker.recognize(cell);
      cell.width = cell.height = 0;
      const value = printedAmount(data.text);
      if (value !== null) readings.push({ value, confidence: data.confidence });
      if (strongAgreement(readings)) break;
    }
    if (grid.stockRight && !strongAgreement(readings)) {
      for (const mode of [PSM.SINGLE_WORD, PSM.SINGLE_CHAR]) {
        await worker.setParameters({ tessedit_pageseg_mode: mode });
        const cell = sampleInventoryCell(image, grid, row, "stock", 13, true);
        const { data } = await worker.recognize(cell);
        cell.width = cell.height = 0;
        const value = printedAmount(data.text);
        if (value !== null) readings.push({ value, confidence: data.confidence });
        if (strongAgreement(readings)) break;
      }
      await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE });
    }
    observed[index] = readings;
    const ranked = [...readings].sort((a, b) => b.confidence - a.confidence);
    const best = ranked[0];
    items[index].candidates = [
      ...new Set(ranked.filter((r) => r.confidence >= 30).map((r) => r.value)),
    ];
    const agreed = ranked.filter((r) => r.value === best?.value && r.confidence >= 65).length >= 2;
    const conflicting = ranked.some((r) => r.value !== best?.value && r.confidence >= 80);
    if (best && !conflicting && (agreed || best.confidence >= 92)) items[index].system = best.value;
    if (!items[index].system) {
      const preview = sampleInventoryCell(image, grid, row, "stock", 14, true);
      items[index].stockPreview = preview.toDataURL("image/jpeg", 0.78);
      preview.width = preview.height = 0;
    }
  }
  if (grid.stockRight) {
    const examples = [
      ...printNumberExamples(),
      ...items.flatMap((item, index) =>
        item.system && shapes[index]
          ? shapes[index].map((shape) => ({ value: item.system, shape }))
          : [],
      ),
    ];
    for (let i = 0; i < items.length; i++) {
      if (items[i].system || !shapes[i]) continue;
      const results = shapes[i].map((shape) => readPrintNumber(shape, examples));
      const supported = results.filter(
        (r) => r.score < 0.33 && observed[i].some((o) => o.value === r.value && o.confidence >= 12),
      );
      const strongMatch = results.filter(
        (r) => r.score < 0.18 && r.margin > 0.035 && items.some((item) => item.system === r.value),
      );
      const combined =
        supported.length >= 3 ? supported : strongMatch.length >= 2 ? strongMatch : [];
      if (combined.length && combined.every((r) => r.value === combined[0].value)) {
        items[i].system = combined[0].value;
        items[i].stockPreview = undefined;
      }
    }
    const digitExamples = examples.filter((e) => /^\d$/.test(e.value));
    for (let i = 0; i < items.length; i++)
      if (/^\d$/.test(items[i].system))
        for (const shape of shapes[i] ?? []) digitExamples.push({ value: items[i].system, shape });
    for (let i = 0; i < items.length; i++) {
      if (items[i].system || !stockParts[i]) continue;
      const votes = stockParts[i].map((pair) =>
        pair.map((part) => readPrintNumber(part, digitExamples)),
      );
      const coherent = votes.filter((pair) =>
        pair.every((r) => r.score < 0.23 && r.margin >= 0.04),
      );
      const values = coherent.map((pair) => pair.map((r) => r.value).join(""));
      if (values.length >= 3 && values.every((v) => v === values[0])) {
        items[i].system = values[0];
        items[i].stockPreview = undefined;
      } else {
        const repeats = stockParts[i].flatMap(([left, right], index) => {
          const [first, second] = votes[index];
          const distance =
            left.mask.reduce((total, bit, pos) => total + Number(bit !== right.mask[pos]), 0) /
            left.mask.length;
          return distance < 0.16 &&
            first.score < 0.22 &&
            first.margin > 0.04 &&
            (second.value === first.value || second.margin < 0.035) &&
            observed[i].some((o) => o.value === first.value)
            ? [first.value.repeat(2)]
            : [];
        });
        if (repeats.length >= 3 && repeats.every((value) => value === repeats[0])) {
          items[i].system = repeats[0];
          items[i].stockPreview = undefined;
        }
      }
    }
  }
  return items;
}

async function checkCircledStock(
  worker: Worker,
  image: ImageData,
  words: OCRWord[],
  signal?: AbortSignal,
) {
  const verified = new Map<string, string>();
  const grid = detectInventoryGrid(image, words);
  if (!grid || grid.stockRight) return verified;
  await worker.setParameters({
    tessedit_pageseg_mode: PSM.SINGLE_WORD,
    tessedit_char_whitelist: "0123456789.,-",
  });
  for (let row = 0; row < grid.rules.length - 1; row++) {
    signal?.throwIfAborted();
    const upper = grid.rules[row],
      lower = grid.rules[row + 1];
    const codes = words.filter(({ text, bbox }) => {
      const x = (bbox.x0 + bbox.x1) / 2,
        y = (bbox.y0 + bbox.y1) / 2;
      return (
        /^[|]*(?:\d{5,18}|[a-z]{2,12}\d{3,12})[|]*$/i.test(text) &&
        x < grid.description.x &&
        y > upper.y + (x - grid.rail) * upper.slope &&
        y < lower.y + (x - grid.rail) * lower.slope
      );
    });
    if (codes.length !== 1) continue;
    const cell = circledStockCell(image, grid, row);
    if (!cell) continue;
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_WORD });
    const { data } = await worker.recognize(cell);
    const code = codes[0].text.replace(/\|/g, "").toUpperCase();
    const value = printedAmount(data.text);
    let confirmed = value !== null && data.confidence >= 82;
    if (!confirmed) {
      // Re-read a compact, higher-contrast crop with line segmentation. Agreement
      // across both crops is necessary for the less confident circled numerals.
      const small = document.createElement("canvas");
      small.width = Math.ceil(cell.width / 2);
      small.height = Math.ceil(cell.height / 2);
      const ctx = small.getContext("2d")!;
      ctx.filter = "contrast(180%)";
      ctx.drawImage(cell, 0, 0, small.width, small.height);
      await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE });
      const { data: retry } = await worker.recognize(small);
      confirmed =
        value !== null &&
        printedAmount(retry.text) === value &&
        Math.max(data.confidence, retry.confidence) >= 60 &&
        Math.min(data.confidence, retry.confidence) >= 30;
    }
    verified.set(code, !verified.has(code) && confirmed && value !== null ? value : "");
    cell.width = cell.height = 0;
  }
  return verified;
}

async function readPageWords(worker: Worker, canvas: HTMLCanvasElement, mode: PSM) {
  await worker.setParameters({
    tessedit_pageseg_mode: mode,
    tessedit_char_whitelist: "",
    preserve_interword_spaces: "1",
  });
  const { data } = await worker.recognize(canvas, {}, { text: true, blocks: true });
  const words: OCRWord[] =
    data.blocks?.flatMap((block) =>
      block.paragraphs.flatMap((paragraph) =>
        paragraph.lines.flatMap((line) =>
          line.words.map(({ text, bbox, confidence }) => ({ text, bbox, confidence })),
        ),
      ),
    ) ?? [];
  return { text: data.text, words };
}

async function readPrintedCells(
  worker: Worker,
  page: HTMLCanvasElement,
  cells: RecountCell[],
  signal?: AbortSignal,
) {
  if (!cells.length) return;
  await worker.setParameters({
    tessedit_pageseg_mode: PSM.SINGLE_LINE,
    tessedit_char_whitelist: "0123456789.,-",
  });
  const crop = document.createElement("canvas");
  const source = page.getContext("2d", { willReadFrequently: true });
  if (!source) return;
  try {
    for (const { item, field, box } of cells) {
      signal?.throwIfAborted();
      const before = item[field];
      if (field === "system" && before?.startsWith("-")) continue;
      const x = Math.max(0, Math.floor(box.x0));
      const y = Math.max(0, Math.floor(box.y0));
      const width = Math.min(page.width, Math.ceil(box.x1)) - x;
      const height = Math.min(page.height, Math.ceil(box.y1)) - y;
      if (width <= 0 || height <= 0) continue;
      const pixels = source.getImageData(x, y, width, height).data;
      const inkTop = new Int32Array(width).fill(height);
      const inkBottom = new Int32Array(width).fill(-1);
      let left = width;
      let right = -1;
      let top = height;
      let bottom = -1;
      for (let row = 0; row < height; row++) {
        for (let col = 0; col < width; col++) {
          const pixel = (row * width + col) * 4;
          if (Math.min(pixels[pixel], pixels[pixel + 1], pixels[pixel + 2]) >= 155) continue;
          left = Math.min(left, col);
          right = Math.max(right, col);
          top = Math.min(top, row);
          bottom = Math.max(bottom, row);
          inkTop[col] = Math.min(inkTop[col], row);
          inkBottom[col] = row;
        }
      }
      if (right <= left || bottom <= top) continue;
      const inkHeight = bottom - top + 1;
      let firstEnd = left;
      while (firstEnd < right && inkBottom[firstEnd + 1] >= 0) firstEnd++;
      const firstTop = Math.min(...inkTop.subarray(left, firstEnd + 1));
      const firstBottom = Math.max(...inkBottom.subarray(left, firstEnd + 1));
      // A floating minus sometimes disappears in OCR. Prefer a short stroke centered before the digits.
      const minus =
        firstEnd < right - 2 &&
        firstEnd - left >= inkHeight * 0.2 &&
        firstBottom - firstTop <= inkHeight * 0.3 &&
        firstTop > top + inkHeight * 0.25 &&
        firstBottom < top + inkHeight * 0.78;
      if (field === "system" && before && !minus) continue;
      const cropLeft = Math.max(0, left - 12);
      const cropWidth = Math.min(width, right + 16) - cropLeft;
      crop.width = cropWidth * 2 + 24;
      crop.height = height * 2 + 24;
      const ctx = crop.getContext("2d");
      if (!ctx) break;
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, crop.width, crop.height);
      ctx.drawImage(page, x + cropLeft, y, cropWidth, height, 12, 12, cropWidth * 2, height * 2);
      if (field === "system") item.stockPreview = crop.toDataURL("image/jpeg", 0.76);
      const { data } = await worker.recognize(crop);
      let detected = printedAmount(data.text);
      let confidence = data.confidence;
      if (minus && confidence < 72) {
        const stop = (firstEnd - cropLeft + 1) * 2 + 12;
        ctx.fillRect(0, 0, stop, crop.height);
        const { data: retry } = await worker.recognize(crop);
        const number = printedAmount(retry.text);
        if (number !== null && retry.confidence > confidence) {
          detected = number;
          confidence = retry.confidence;
        }
      }
      const value =
        detected && minus && !detected.startsWith("-") && detected !== "0"
          ? `-${detected}`
          : detected;
      const confirmed = confidence >= 72 || (minus && confidence >= 40 && before === detected);
      if (field === "system") {
        if (value !== null && confidence >= 45)
          item.candidates = [...new Set([...item.candidates, value])];
        if (value !== null && confirmed) {
          const sameDigits = !before || value === before || value.slice(1) === before;
          item.system = sameDigits ? value : "";
          if (sameDigits) item.stockPreview = undefined;
        } else if (before && minus) item.system = "";
      } else {
        const compatible =
          !before || value === before || (value?.startsWith("-") && value.slice(1) === before);
        item.suggestedPhysical = compatible && value !== null && confirmed ? value : undefined;
      }
    }
  } finally {
    crop.width = crop.height = 0;
  }
}

const needsDetail = (items: RecountItem[]) =>
  !items.length ||
  items.some((row) => quantity(row.system) === null || row.name === "Descripción pendiente");

export async function readRecountPhotos(
  images: string[],
  onProgress: (message: string) => void,
  onPage: (page: ScannedPage, index: number) => Promise<void>,
  signal?: AbortSignal,
  readVision?: (image: string) => Promise<RecountVisionRead[] | null>,
) {
  const base = new URL("/ocr/", window.location.origin).href;
  let localWorker: Worker | undefined;
  let paddle: globalThis.Worker | undefined;
  let paddleUnavailable = false;
  async function detailWorker() {
    return localWorker ??= await createWorker("spa", 1, {
      workerPath: base + "worker.min.js", corePath: base, langPath: base,
    });
  }
  try {
    for (let i = 0; i < images.length; i++) {
      signal?.throwIfAborted();
      const photo = images[i];
      onProgress(`Leyendo página ${i + 1} de ${images.length}…`);
      let visionPromise: ReturnType<NonNullable<typeof readVision>> | undefined;
      let circles = new Map<string, string>();
      let local: ScannedPage = { items: [], text: "", failed: true };
      const canvas = document.createElement("canvas");
      try {
        const bitmap = await createImageBitmap(await (await fetch(photo, { signal })).blob());
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        try {
          if (!ctx) throw new Error("No se pudo preparar la imagen para leerla.");
          ctx.drawImage(bitmap, 0, 0);
        } finally {
          bitmap.close();
        }
        const flat = flattenDocument(canvas);
        if (flat) {
          onProgress("Enderezando la perspectiva de la hoja…");
          canvas.width = flat.width;
          canvas.height = flat.height;
          ctx!.drawImage(flat, 0, 0);
          flat.width = flat.height = 0;
        }
        visionPromise = readVision?.(flat ? canvas.toDataURL("image/jpeg", .9) : photo).catch(() => null);
        straightenInventoryPage(canvas);
        let page: PageReading | undefined;
        if (!paddleUnavailable) {
          try {
            onProgress(`PaddleOCR · Leyendo página ${i + 1} de ${images.length}…`);
            paddle ??= new globalThis.Worker("/recount-paddle-worker.js", {type: "module"});
            page = await readPaddlePage(paddle, ctx.getImageData(0, 0, canvas.width, canvas.height), signal);
          } catch {
            signal?.throwIfAborted();
            paddle?.terminate();
            paddleUnavailable = true;
          }
        }
        if (!page?.words.length) {
          onProgress("Leyendo la hoja con el motor local de respaldo…");
          page = await readPageWords(await detailWorker(), canvas, PSM.SPARSE_TEXT);
        }
        signal?.throwIfAborted();
        const table = readDocumentTable(page.words);
        local = { text: page.text, items: table.items };
        const uncertain = table.cells.filter(({item, field}) => !item[field]);
        if (uncertain.length) await readPrintedCells(await detailWorker(), canvas, uncertain, signal);
        const vision = await visionPromise;
        signal?.throwIfAborted();
        if (
          !vision?.length ||
          vision.some(({ rows }) => rows.some((item) => !item.system || item.name === "Descripción pendiente"))
        ) {
          if (needsDetail(local.items)) {
            const grid = await readGrid(
              await detailWorker(),
              ctx.getImageData(0, 0, canvas.width, canvas.height),
              page.words,
              onProgress,
              signal,
            );
            if (grid?.length) local.items = mergeDocumentRows(local.items, grid);
          }
          if (needsDetail(local.items)) {
            signal?.throwIfAborted();
            onProgress("Revisando columnas y cantidades pendientes…");
            const alternate = await readPageWords(await detailWorker(), canvas, PSM.SINGLE_BLOCK);
            const table = readDocumentTable(alternate.words);
            await readPrintedCells(await detailWorker(), canvas, table.cells, signal);
            local.items = mergeDocumentRows(local.items, table.items);
            if (!local.text.trim()) local.text = alternate.text;
          }
        }
        const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const grid = detectInventoryGrid(image, page.words);
        if (grid && !grid.stockRight) circles = await checkCircledStock(
          await detailWorker(),
          image,
          page.words,
          signal,
        );
      } catch {
        signal?.throwIfAborted();
      } finally {
        canvas.width = canvas.height = 0;
      }
      const vision = await (visionPromise ?? readVision?.(photo).catch(() => null));
      signal?.throwIfAborted();
      const items = vision?.length
        ? reconcileDocumentVision(
            local.items,
            local.text,
            ...vision.map(({ rows }) => rows.map((row) => ({ ...row, id: crypto.randomUUID() }))),
          )
        : local.items;
      for (const item of items) {
        const amount = circles.get(item.code);
        if (
          amount === undefined ||
          (vision?.length && !item.system && item.candidates.length > 1) ||
          items.some((other) => other !== item && other.code === item.code)
        )
          continue;
        item.system = item.system.startsWith("-") && !amount.startsWith("-") ? "" : amount;
        item.candidates = item.system ? [item.system] : [];
      }
      if (vision?.length) {
        const visionText = items
          .map((row) => [row.raw, row.notes].filter(Boolean).join(" · Nota: "))
          .join("\n");
        await onPage({ items, text: local.text.trim() || visionText,
          onlineProviders: vision.map(({ provider }) => provider) }, i);
      } else {
        await onPage(local, i);
      }
    }
  } finally {
    paddle?.terminate();
    await localWorker?.terminate();
  }
}

export async function prepareRecountPhoto(file: Blob): Promise<string> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error("Usá una foto JPG, PNG o WebP.");
  if (file.size > 25 * 1024 * 1024)
    throw new Error("La foto supera 25 MB. Elegí una imagen más pequeña.");
  const image = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  try {
    const ratio = Math.min(1, 2200 / Math.max(image.width, image.height));
    canvas.width = Math.round(image.width * ratio);
    canvas.height = Math.round(image.height * ratio);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("No se pudo preparar la fotografía.");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    let photo = canvas.toDataURL("image/jpeg", 0.9);
    if (photo.length > 2_600_000) photo = canvas.toDataURL("image/jpeg", 0.76);
    return photo;
  } finally {
    image.close();
    canvas.width = canvas.height = 0;
  }
}

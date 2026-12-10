export interface RecountItem {
  id: string;
  code: string;
  name: string;
  category: string;
  system: string;
  physical: string;
  raw: string;
  candidates: string[];
  stockPreview?: string;
  notes?: string;
  suggestedPhysical?: string;
  sourcePage?: number;
}
export interface Recount {
  id: string;
  userId: string;
  title: string;
  date: string;
  updatedAt: string;
  reviewed: boolean;
  items: RecountItem[];
  images: string[];
  rawText: string;
}
export type OCRWord = {
  text: string;
  confidence?: number;
  bbox: { x0: number; x1: number; y0: number; y1: number };
};
export function quantity(raw: string): number | null {
  let text = raw.trim().replace(/\s/g, "").replace(/^[−–]/, "-");
  if (!text) return null;
  if (text.includes(",") && text.includes(".")) {
    text =
      text.lastIndexOf(",") > text.lastIndexOf(".")
        ? text.replace(/\./g, "").replace(",", ".")
        : text.replace(/,/g, "");
  } else if (text.includes(",")) text = text.replace(",", ".");
  if (!/^-?\d+(?:\.\d+)?$/.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}
export function compareRecount(item: Pick<RecountItem, "system" | "physical">) {
  const system = quantity(item.system),
    physical = quantity(item.physical);
  if (system === null || physical === null)
    return { status: "pending" as const, difference: null, label: "Pendiente" };
  const difference = Math.round((physical - system) * 1e6) / 1e6 || 0;
  return {
    status:
      difference === 0 ? ("ok" as const) : difference > 0 ? ("sobra" as const) : ("falta" as const),
    difference,
    label:
      difference === 0
        ? "Correcto"
        : `${difference > 0 ? "Sobra" : "Falta"} ${Math.abs(difference).toLocaleString("es-NI", { maximumFractionDigits: 6 })}`,
  };
}
const normal = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
type Column = { start: number; end: number };
const label = (word: OCRWord) => normal(word.text).replace(/[^a-z]/g, "");
const stockLabels = /^(sistema|existencias?|stock|saldo|disponibles?|teorica|teorico)$/;
const physicalLabels = /^(fisica|fisico|conteo|contado|recuento)$/;
const amountPrefix = /^(cant|cantidad|cantidades|qty)$/;
const otherLabels =
  /^(precio|costo|importe|faltantes?|sobrantes?|diferencia|observaciones|notas|unidad|total)$/;

function columns(words: OCRWord[], height: number) {
  const code = words.find((w) => /^(codigo|barcode|sku|item)$/.test(label(w)));
  // “Artículo” can belong to “Código de búsqueda de Artículo”.
  const name = words.find((w) => label(w) === "descripcion") ??
    words.find((w) => /^(producto|articulo|nombre)$/.test(label(w)));
  const stock = words.find((w) => stockLabels.test(label(w)));
  const physical = words.find((w) => physicalLabels.test(label(w)));
  if (!name || (!code && !stock && !physical)) return null;
  const startOf = (w: OCRWord) => {
    const index = words.indexOf(w);
    const previous = words[index - 1];
    return previous && amountPrefix.test(label(previous)) ? previous.bbox.x0 : w.bbox.x0;
  };
  const trailing = words.filter((w) => otherLabels.test(label(w)));
  const starts = [code, name, stock, physical, ...trailing]
    .filter((w): w is OCRWord => Boolean(w))
    .map(startOf);
  const tolerance = Math.max(4, height * 0.7);
  function bounds(w: OCRWord | undefined, amount = false): Column | null {
    if (!w) return null;
    const start = startOf(w);
    const next = Math.min(...starts.filter((position) => position > start));
    const edge = amount ? w.bbox.x1 + height * 2.5 : Infinity;
    return { start: start - tolerance, end: Number.isFinite(next) ? next - tolerance : edge };
  }
  return {
    code: bounds(code),
    name: bounds(name),
    stock: bounds(stock, true),
    physical: bounds(physical, true),
  };
}

const within = (word: OCRWord, column: Column) =>
  word.bbox.x0 >= column.start && word.bbox.x0 < column.end;
const codeText = (text: string) => text.replace(/[|\s]/g, "");
const validCode = (text: string, labeled = false) =>
  /^(?:[A-Z]{2,}\d{3,}|\d{5,18})$/i.test(text) || (labeled && /^\d{1,4}$/.test(text));

function rowNumbers(words: OCRWord[]) {
  const tokens: { word: OCRWord; value: string; confidence: number }[] = [];
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const next = words[i + 1];
    if (
      /^[-−–]$/.test(word.text) &&
      next &&
      next.bbox.x0 - word.bbox.x1 <= (next.bbox.y1 - next.bbox.y0) * 1.4
    ) {
      const value = quantity(word.text + next.text);
      if (value !== null) {
        tokens.push({
          word,
          value: String(value),
          confidence: Math.min(word.confidence ?? 100, next.confidence ?? 100),
        });
        i++;
        continue;
      }
    }
    // Treat a pair of ink circles/parentheses as markup only inside a quantity column.
    const circled = /^\((\d+)\)$/.exec(word.text);
    const value = quantity(circled?.[1] ?? word.text);
    if (value !== null)
      tokens.push({ word, value: String(value), confidence: word.confidence ?? 100 });
  }
  return tokens;
}

export type RecountCell = {
  item: RecountItem;
  field: "system" | "suggestedPhysical";
  box: OCRWord["bbox"];
};

export function readDocumentTable(
  words: OCRWord[],
  catalog: { barcode: string; name: string; category?: string }[] = [],
): { items: RecountItem[]; cells: RecountCell[] } {
  const lines: { words: OCRWord[]; y: number; height: number }[] = [];
  for (const word of [...words].sort((a, b) => a.bbox.y0 - b.bbox.y0)) {
    if (!word.text.trim()) continue;
    const y = (word.bbox.y0 + word.bbox.y1) / 2;
    const height = word.bbox.y1 - word.bbox.y0;
    const line = lines
      .slice(-3)
      .find((l) => Math.abs(l.y - y) < Math.max(4, Math.min(l.height, height) * 0.6));
    if (line) line.words.push(word);
    else lines.push({ words: [word], y, height });
  }

  const byCode = new Map(catalog.filter((p) => p.barcode.trim()).map((p) => [p.barcode, p]));
  let layout: ReturnType<typeof columns> = null;
  const result: RecountItem[] = [];
  const cells: RecountCell[] = [];
  lines.sort((a, b) => a.y - b.y);
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const ws = line.words.sort((a, b) => a.bbox.x0 - b.bbox.x0);
    const raw = ws.map((w) => w.text).join(" ");
    if (/^(total|subtotal|pagina|fecha|impreso|usuario|tienda|reporte)\b/i.test(normal(raw)))
      continue;
    let header = columns(ws, line.height);
    const next = lines[index + 1];
    // PDF and photo OCR can split “Cantidad disponible” and “Cantidad física”
    // across two lines. Combine only a neighboring line made of header labels.
    if (next && next.y - line.y <= Math.max(next.height, line.height) * 1.8 &&
        ws.some((word) => /^(descripcion|producto|articulo|nombre)$/.test(label(word))) &&
        next.words.every((word) => {
          const text = label(word);
          return amountPrefix.test(text) || stockLabels.test(text) ||
            physicalLabels.test(text) || otherLabels.test(text);
        }) &&
        next.words.some((word) => stockLabels.test(label(word)) || physicalLabels.test(label(word)))) {
      const combined = [...ws, ...next.words].sort((a, b) => a.bbox.x0 - b.bbox.x0);
      const joined = columns(combined, line.height);
      if (joined) {
        header = joined;
        index++;
      }
    }
    if (header) {
      layout = header;
      continue;
    }
    const codeColumn = layout?.code;
    const codeIndex = ws.findIndex(
      (w) =>
        (!layout || (codeColumn && within(w, codeColumn))) &&
        validCode(codeText(w.text), Boolean(codeColumn)),
    );
    const code = codeIndex < 0 ? "" : codeText(ws[codeIndex].text);
    if (!code && !layout?.name) continue;
    const after = ws.slice(codeIndex + 1);
    const nameColumn = layout?.name;
    let nameEnd = after.length;
    while (
      nameEnd > 0 &&
      (quantity(after[nameEnd - 1].text) !== null || /^[-−–]$/.test(after[nameEnd - 1].text))
    )
      nameEnd--;
    const nameWords =
      nameColumn && Number.isFinite(nameColumn.end)
        ? ws.filter((w) => within(w, nameColumn))
        : after.slice(0, nameEnd);
    const name = nameWords
      .map((w) => w.text)
      .join(" ")
      .trim();
    const match = byCode.get(code);
    const numbers = rowNumbers(after);
    const aligned = (column: Column | null | undefined) =>
      column ? numbers.filter((entry) => within(entry.word, column)) : [];
    const stock = aligned(layout?.stock);
    const count = aligned(layout?.physical);
    if (!code && (!/\p{L}{2}/u.test(name) || (!stock.length && !count.length))) continue;
    const candidates = layout?.stock ? stock : rowNumbers(after.slice(nameEnd));
    const item: RecountItem = {
      id: crypto.randomUUID(),
      code,
      name: match?.name ?? (name || "Descripción pendiente"),
      category: match?.category ?? "Documento",
      system: stock.length === 1 && stock[0].confidence >= 60 ? stock[0].value : "",
      physical: "",
      raw,
      candidates: [...new Set(candidates.map(({ value }) => value))],
      suggestedPhysical:
        count.length === 1 && count[0].confidence >= 60 ? count[0].value : undefined,
    };
    result.push(item);
    if (layout) {
      const padding = line.height * 0.25;
      const y0 = Math.min(...ws.map((word) => word.bbox.y0)) - padding;
      const y1 = Math.max(...ws.map((word) => word.bbox.y1)) + padding;
      if (layout.stock)
        cells.push({
          item,
          field: "system",
          box: { x0: layout.stock.start, x1: layout.stock.end, y0, y1 },
        });
      if (layout.physical)
        cells.push({
          item,
          field: "suggestedPhysical",
          box: { x0: layout.physical.start, x1: layout.physical.end, y0, y1 },
        });
    }
  }
  return { items: result, cells };
}

export function readDocumentRows(
  words: OCRWord[],
  catalog?: Parameters<typeof readDocumentTable>[1],
) {
  return readDocumentTable(words, catalog).items;
}

const pendingName = "Descripción pendiente";
const productName = (item: RecountItem) =>
  item.name === pendingName
    ? ""
    : normal(item.name)
        .replace(/[^a-z0-9]+/g, " ")
        .trim();
const productCode = (item: RecountItem) => codeText(item.code).toUpperCase();

export function mergeRecountReread(
  previous: RecountItem[],
  pages: { index: number; items: RecountItem[] }[],
) {
  const recovered = pages.flatMap(({ index, items }) =>
    items.map((item) => ({ ...item, sourcePage: index })),
  );
  const keyed = (item: RecountItem) => ({
    item,
    code: productCode(item),
    name: productName(item),
    raw: normal(item.raw.trim()).replace(/\s+/g, " "),
  });
  const oldRows = previous.map(keyed);
  const newRows = recovered.map(keyed);
  const updates = new Map<string, RecountItem>();
  const additions: RecountItem[] = [];
  const incomplete = pages.some(({ items }) => !items.length);
  let ambiguous = 0;

  for (const row of newRows) {
    const candidates = oldRows.filter(
      (old) => old.item.sourcePage === undefined || old.item.sourcePage === row.item.sourcePage,
    );
    const best = uniqueMatch(candidates, (old) => {
      const match = rereadMatch(old, row);
      if (!match) return 0;
      if (old.item.sourcePage !== undefined) return match + 4;
      // An unread page can contain the original of a legacy row with no source page.
      return incomplete ? 0 : match;
    });
    if (
      best &&
      uniqueMatch(newRows, (fresh) =>
        best.item.sourcePage === undefined || best.item.sourcePage === fresh.item.sourcePage
          ? rereadMatch(best, fresh)
          : 0,
      ) === row
    ) {
      const previousItem = best.item;
      updates.set(previousItem.id, {
        ...previousItem,
        code: previousItem.code.trim() ? previousItem.code : row.item.code,
        name: best.name ? previousItem.name : row.item.name,
        system: previousItem.system.trim() ? previousItem.system : row.item.system,
        raw: row.item.raw || previousItem.raw,
        notes: row.item.notes ?? previousItem.notes,
        stockPreview: row.item.stockPreview ?? previousItem.stockPreview,
        candidates: [...new Set([...previousItem.candidates, ...row.item.candidates])],
        suggestedPhysical: row.item.suggestedPhysical ?? previousItem.suggestedPhysical,
        sourcePage: row.item.sourcePage,
      });
    } else if (
      candidates.some((old) => rereadMatch(old, row) > 0 || (row.name && old.name === row.name))
    ) {
      ambiguous++;
    } else {
      additions.push(row.item);
    }
  }

  return {
    items: [...previous.map((item) => updates.get(item.id) ?? item), ...additions],
    ambiguous,
  };
}

function uniqueMatch<T>(rows: T[], score: (row: T) => number) {
  let best: T | undefined;
  let maximum = 0;
  for (const row of rows) {
    const rank = score(row);
    if (rank === 0 || rank < maximum) continue;
    best = rank > maximum ? row : undefined;
    maximum = rank;
  }
  return best;
}

function rereadMatch(
  a: { code: string; name: string; raw: string },
  b: { code: string; name: string; raw: string },
) {
  if (a.code && b.code && a.code !== b.code) return 0;
  if (a.raw && a.raw === b.raw) return 4;
  const sameName = a.name !== "" && a.name === b.name;
  if (a.code && a.code === b.code) return sameName ? 3 : 2;
  return sameName ? 1 : 0;
}

/** Keep the document order and only combine rows that can be identified on both reads. */
export function mergeDocumentRows(
  primary: RecountItem[],
  extra: RecountItem[],
  preserveStockDisagreements = false,
): RecountItem[] {
  if (!primary.length) return extra;
  if (!extra.length) return primary;
  const items = [...primary];
  const inserted = new Map<number, RecountItem[]>();
  let before = primary.length;
  for (const row of [...extra].reverse()) {
    const code = productCode(row);
    const name = productName(row);
    const codesMatch = code ? primary.filter((item) => productCode(item) === code) : [];
    const namesMatch = name ? primary.filter((item) => productName(item) === name) : [];
    const uniqueExtraCode = code && extra.filter((item) => productCode(item) === code).length === 1;
    const uniqueExtraName = name && extra.filter((item) => productName(item) === name).length === 1;
    const exactName = namesMatch.length === 1 ? namesMatch[0] : undefined;
    const matching =
      codesMatch.length === 1 && uniqueExtraCode
        ? codesMatch[0]
        : uniqueExtraName &&
            exactName &&
            (!code || !exactName.code || productCode(exactName) === code)
          ? exactName
          : undefined;
    if (!matching) {
      if (
        codesMatch.length ||
        namesMatch.length ||
        !name ||
        (!code && quantity(row.system) === null)
      )
        continue;
      const batch = inserted.get(before) ?? [];
      batch.unshift(row);
      inserted.set(before, batch);
      continue;
    }
    before = primary.indexOf(matching);
    const first = items[before];
    const originalStock = quantity(first.system);
    const observedStock = quantity(row.system);
    const conflict =
      originalStock !== null && observedStock !== null && originalStock !== observedStock;
    const pendingDisagreement = preserveStockDisagreements &&
      ((originalStock === null && first.candidates.length > 1) ||
        (observedStock === null && row.candidates.length > 1));
    const suggestedCounts = [
      ...new Set(
        [first.suggestedPhysical, row.suggestedPhysical].filter((value) => value !== undefined),
      ),
    ];
    items[before] = {
      ...first,
      code: first.code || row.code,
      name: productName(first) ? first.name : row.name || pendingName,
      system: conflict || pendingDisagreement ? "" : first.system || row.system,
      notes: first.notes ?? row.notes,
      stockPreview: first.stockPreview ?? row.stockPreview,
      candidates: [
        ...new Set([
          ...first.candidates,
          ...row.candidates,
          ...(conflict || pendingDisagreement
            ? [originalStock, observedStock].filter((value) => value !== null).map(String)
            : []),
        ]),
      ],
      suggestedPhysical: suggestedCounts.length === 1 ? suggestedCounts[0] : undefined,
    };
  }
  return [
    ...items.flatMap((item, index) => [...(inserted.get(index) ?? []), item]),
    ...(inserted.get(items.length) ?? []),
  ];
}

/** Cross-check each model against the original OCR and retain conflicting quantities for review. */
export function reconcileDocumentVision(local: RecountItem[], text: string, ...reads: RecountItem[][]) {
  const codes = new Set(local.map(productCode).filter(Boolean));
  const names = new Set(local.map(productName).filter(Boolean));
  const printedCodes = new Set(text.toUpperCase().match(/[A-Z0-9]+/g) ?? []);
  const printed = normal(text).replace(/[^a-z0-9]+/g, " ");
  return reads.reduce((combined, vision, index) => {
    if (codes.size < 3) {
      return index === 0 ? mergeDocumentRows(vision, local, true) : mergeDocumentRows(combined, vision, true);
    }
    const supported = vision.filter((row) => {
      const code = productCode(row);
      const name = productName(row);
      return codes.has(code) || names.has(name) || printedCodes.has(code) ||
        (name.length >= 8 && (" " + printed + " ").includes(" " + name + " "));
    });
    return mergeDocumentRows(combined, supported, true);
  }, local);
}

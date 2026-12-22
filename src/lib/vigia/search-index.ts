/** In-memory search index. Built once per data snapshot, never persisted. */
export const normalizeSearch = (value: string) =>
  value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

type Searchable = { barcode: string; name: string; brand: string };

export function productSearchTerms(query: string) {
  const term = normalizeSearch(query).trim().replace(/\s+/g, " ");
  const code = term.replace(/\s/g, "");
  return { term, code, suffix: /^\d{4}$/.test(code) };
}

type ProductSearchTerms = ReturnType<typeof productSearchTerms>;

function matchesTerms(query: ProductSearchTerms, barcode: string, name: string, brand: string, partial: boolean) {
  if (!query.term) return true;
  if (query.suffix) return barcode.endsWith(query.code);
  return barcode === query.code || name.includes(query.term) || brand.includes(query.term) ||
    (partial && barcode.includes(query.code));
}

export function matchesProductSearch(query: ProductSearchTerms, barcode: string, name: string, brand = "", partial = false) {
  return matchesTerms(query, normalizeSearch(barcode).replace(/\s/g, ""),
    normalizeSearch(name).replace(/\s+/g, " "), normalizeSearch(brand).replace(/\s+/g, " "), partial);
}

export function createSearchIndex<T extends Searchable>(entries: readonly T[]) {
  const rows = new Array<{
    entry: T;
    name: string;
    brand: string;
    barcode: string;
    text: string;
  }>(entries.length);
  const codes = new Map<string, number[]>();

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const name = normalizeSearch(entry.name ?? "").replace(/\s+/g, " ");
    const brand = normalizeSearch(entry.brand ?? "").replace(/\s+/g, " ");
    const barcode = normalizeSearch(entry.barcode ?? "").replace(/\s+/g, "");
    rows[i] = { entry, name, brand, barcode, text: name + " " + brand };
    const list = codes.get(barcode);
    if (list) list.push(i);
    else codes.set(barcode, [i]);
  }

  return {
    search(keywords: string[], limit = 15): T[] {
      const words = [...new Set(keywords.map((word) => normalizeSearch(word).trim()))]
        .filter((word) => word.length >= 3);
      if (!words.length) return [];
      const scores = new Map<number, number>();
      for (const word of words) {
        const exact = codes.get(word);
        if (exact) {
          for (let j = 0; j < exact.length; j++) {
            const id = exact[j];
            scores.set(id, (scores.get(id) ?? 0) + 100 + word.length);
          }
        }
        for (let i = 0; i < rows.length; i++) {
          if (rows[i].barcode === word) continue;
          if (rows[i].text.includes(word)) {
            scores.set(i, (scores.get(i) ?? 0) + word.length);
          }
        }
      }
      return [...scores].sort((a, b) => b[1] - a[1] || a[0] - b[0])
        .slice(0, limit).map(([id]) => rows[id].entry);
    },
    findProducts(query: string, limit = Infinity, partial = false): T[] {
      const terms = productSearchTerms(query);
      if (!terms.term) return [];
      const exact = codes.get(terms.code);
      if (exact && exact.length && !terms.suffix && !partial) {
        const out: T[] = [];
        for (let j = 0; j < exact.length && out.length < limit; j++) {
          out.push(rows[exact[j]].entry);
        }
        return out;
      }
      const out: T[] = [];
      for (let i = 0; i < rows.length && out.length < limit; i++) {
        const row = rows[i];
        if (matchesTerms(terms, row.barcode, row.name, row.brand, partial)) {
          out.push(row.entry);
        }
      }
      return out;
    },
    find(query: string, limit = Infinity, partialBarcode = false): T[] {
      const q = normalizeSearch(query).trim();
      if (!q) return [];
      const out: T[] = [];
      for (let i = 0; i < rows.length && out.length < limit; i++) {
        const row = rows[i];
        if (row.name.includes(q) || row.brand.includes(q) ||
          (partialBarcode ? row.barcode.includes(q) : row.barcode === q)) {
          out.push(row.entry);
        }
      }
      return out;
    },
  };
}

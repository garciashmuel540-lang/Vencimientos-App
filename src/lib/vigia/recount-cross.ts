import { compareRecount, quantity, type RecountItem } from "./recounts";

type Item = Pick<RecountItem, "code" | "name" | "system" | "physical">;

type CrossLine = {
  code: string;
  name: string;
  unitsPerPack: number;
  difference: number;
};

export type RecountCross = {
  surplus: CrossLine;
  shortage: CrossLine;
  offered: number;
  needed: number;
};

// Match a packaging conversion, not a similar name. Keep flavor, container and size.
function presentation(name: string) {
  let normalized = name.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "")
    .replace(/×/g, "x").replace(/(\d)\s*ml(?=\b|x\d)/g, "$1 ml ")
    .replace(/(\d)x(?=\d)/g, "$1 x ").replace(/[^a-z0-9]+/g, " ").trim();
  const pack = /\b(?:(?:paquetes?|packs?|pk|cajas?)\s*(?:de\s+|x\s*)?(\d{1,2})|(\d{1,2})\s*(?:paquetes?|packs?|pk|unidades?|uds?|un|latas?|botellas?)\b|x\s*(\d{1,2})(?:\s*(?:unidades?|uds?|un)\b)?|(\d{1,2})\s*x\s*(?=\d{2,4} ml\b))\b/g;
  const matches = Array.from(normalized.matchAll(pack));
  if (matches.length > 1) return null;
  const match = matches[0];
  const count = match ? Number(match[1] ?? match[2] ?? match[3] ?? match[4]) : 1;
  if (count < (match ? 2 : 1) || count > 99) return null;
  normalized = normalized.replace(pack, (marker) =>
    /\blatas?\b/.test(marker) ? " lata " : /\bbotellas?\b/.test(marker) ? " botella " : " ")
    .replace(/\b(?:cervezas?|unidad|und)\b/g, " ")
    .replace(/\blatas\b/g, "lata").replace(/\bbotellas\b/g, "botella")
    .replace(/\b(lata|botella)\s+(?:de\s+)?(?=\d)/g, "$1 ")
    .replace(/\s+/g, " ").trim();
  // A package without a clear count or an unlabeled size is not a safe equivalent.
  if (/\b(?:paquetes?|packs?|pk|cajas?|sixpack|six pack)\b/.test(normalized)) return null;
  if (!/\b\d{2,4} ml\b|\b(?:250|269|330|350|355|375|410|473|500|600|650|710|750|1000)\b/.test(normalized))
    return null;
  const key = normalized.replace(/\b(\d{2,4}) ml\b/g, "$1");
  if (!/[a-z]{2}/.test(key)) return null;
  return { key, count };
}

export function recountCrosses(items: readonly Item[]): RecountCross[] {
  const groups = new Map<string, CrossLine[]>();
  const seen = new Map<string, number>();
  for (const item of items) {
    const code = item.code.trim().replace(/\s+/g, "").toLowerCase();
    if (code) seen.set(code, (seen.get(code) ?? 0) + 1);
    if (!code) continue;
    const pack = presentation(item.name);
    const system = quantity(item.system);
    const physical = quantity(item.physical);
    const { difference } = compareRecount(item);
    if (!pack || system === null || physical === null || system < 0 || physical < 0 ||
        !Number.isSafeInteger(system) || !Number.isSafeInteger(physical) || difference === null ||
        !Number.isSafeInteger(difference * pack.count)) continue;
    const group = groups.get(pack.key) ?? [];
    group.push({ code, name: item.name, unitsPerPack: pack.count, difference });
    groups.set(pack.key, group);
  }
  const crosses: RecountCross[] = [];
  for (const group of groups.values()) {
    // Do not reuse a single SKU across ambiguous matches.
    if (group.length !== 2 || !group.every(row => seen.get(row.code) === 1)) continue;
    const [first, second] = group;
    if (first.unitsPerPack === second.unitsPerPack ||
        (first.unitsPerPack !== 1 && second.unitsPerPack !== 1)) continue;
    const surplus = group.find(row => row.difference > 0);
    const shortage = group.find(row => row.difference < 0);
    if (!surplus || !shortage) continue;
    crosses.push({
      surplus, shortage,
      offered: surplus.difference * surplus.unitsPerPack,
      needed: -shortage.difference * shortage.unitsPerPack,
    });
  }
  return crosses;
}

export function describeRecountCross({ offered, needed }: RecountCross) {
  const units = (n: number) => n === 1 ? "1 unidad" : n.toLocaleString("es-NI") + " unidades";
  if (offered === needed) return "Cruce completo · " + units(needed) + " coinciden por equivalencia.";
  const used = Math.min(offered, needed);
  const remaining = needed - offered;
  const pending = remaining > 0
    ? (remaining === 1 ? "falta " : "faltan ") + units(remaining)
    : (remaining === -1 ? "sobra " : "sobran ") + units(-remaining);
  return "Cruce parcial · " + used.toLocaleString("es-NI") + " de " +
    units(needed) + "; " + pending + " después del cruce.";
}

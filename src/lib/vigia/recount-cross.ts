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
  verifySize?: true;
};

// Confirmed for the A74 catalog: this promotion contains six of this exact loose SKU.
const frostPack = "641194010125";
const frostUnit = "641194101120";

export function recountCrossCode(value: string) {
  return value.trim().replace(/\s+/g, "").toLowerCase().replace(/^0(?=641194(?:010125|101120)$)/, "");
}

// Match a packaging conversion, not a similar name. Keep flavor, container and size.
function presentation(name: string, code: string) {
  let normalized = name.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "")
    .replace(/×/g, "x").replace(/(\d)\s*ml(?=\b|x\d)/g, "$1 ml ")
    .replace(/(\d)x(?=\d)/g, "$1 x ").replace(/[^a-z0-9]+/g, " ").trim();
  normalized = normalized.replace(/\bvictoria clasic\b/g, "victoria clasica");
  if (code === frostPack && /^(?:cerveza )?victoria frost lata 6 x 5(?: (?:350|354|355) ml)?$/.test(normalized))
    return { key: null, family: "victoria frost lata", count: 6 };
  if (/\b\d{1,2}\s*x\s*\d{1,2}\b/.test(normalized)) return null;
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
  const volume = /\b\d{2,4} ml\b|\b(?:250|269|330|350|355|375|410|473|500|600|650|710|750|1000)\b/;
  const sized = volume.test(normalized);
  if (!sized && (count === 1 || !/\b(?:lata|botella)\b/.test(normalized))) return null;
  const key = sized ? normalized.replace(/\b(\d{2,4}) ml\b/g, "$1") : null;
  const family = normalized.replace(volume, " ").replace(/\s+/g, " ").trim();
  if (!/[a-z]{2}/.test(family)) return null;
  return { key, family, count };
}

export function recountCrosses(items: readonly Item[]): RecountCross[] {
  const groups = new Map<string, CrossLine[]>();
  const families = new Map<string, (CrossLine & { key: string | null })[]>();
  const seen = new Map<string, number>();
  const confirmedFrost: CrossLine[] = [];
  for (const item of items) {
    const code = recountCrossCode(item.code);
    if (code) seen.set(code, (seen.get(code) ?? 0) + 1);
    if (!code) continue;
    const pack = presentation(item.name, code);
    const system = quantity(item.system);
    const physical = quantity(item.physical);
    const { difference } = compareRecount(item);
    if (!pack || system === null || physical === null || system < 0 || physical < 0 ||
        !Number.isSafeInteger(system) || !Number.isSafeInteger(physical) || difference === null ||
        !Number.isSafeInteger(difference * pack.count)) continue;
    const row = { code, name: item.name, unitsPerPack: pack.count, difference };
    if (code === frostPack) {
      confirmedFrost.push(row);
      continue;
    }
    if (code === frostUnit && pack.count === 1 && pack.family === "victoria frost lata" &&
        /^victoria frost lata (?:350|354|355)$/.test(pack.key ?? "")) confirmedFrost.push(row);
    if (pack.key) {
      const group = groups.get(pack.key) ?? [];
      group.push(row);
      groups.set(pack.key, group);
    }
    if (difference && /\b(?:lata|botella)\b/.test(pack.family)) {
      const family = families.get(pack.family) ?? [];
      family.push({ ...row, key: pack.key });
      families.set(pack.family, family);
    }
  }
  const crosses: RecountCross[] = [];
  const used = new Set<string>();
  for (const group of [confirmedFrost, ...groups.values()]) {
    // Do not reuse a single SKU across ambiguous matches.
    if (group.length !== 2 || !group.every(row => seen.get(row.code) === 1 && !used.has(row.code))) continue;
    const [first, second] = group;
    if (first.unitsPerPack === second.unitsPerPack ||
        (first.unitsPerPack !== 1 && second.unitsPerPack !== 1)) continue;
    const surplus = group.find(row => row.difference > 0);
    const shortage = group.find(row => row.difference < 0);
    if (!surplus || !shortage) continue;
    used.add(surplus.code);
    used.add(shortage.code);
    crosses.push({
      surplus, shortage,
      offered: surplus.difference * surplus.unitsPerPack,
      needed: -shortage.difference * shortage.unitsPerPack,
    });
  }
  for (const family of families.values()) {
    if (family.length !== 2 || !family.every(row => seen.get(row.code) === 1 && !used.has(row.code))) continue;
    const unit = family.find(row => row.unitsPerPack === 1 && row.key !== null);
    const pack = family.find(row => row.unitsPerPack > 1 && row.key === null);
    if (!unit || !pack || Math.sign(unit.difference) === Math.sign(pack.difference)) continue;
    const [surplus, shortage] = unit.difference > 0 ? [unit, pack] : [pack, unit];
    crosses.push({
      surplus, shortage, verifySize: true,
      offered: surplus.difference * surplus.unitsPerPack,
      needed: -shortage.difference * shortage.unitsPerPack,
    });
  }
  return crosses;
}

export function recountCrossUnit(cross: RecountCross, amount: number) {
  const unit = cross.surplus.unitsPerPack === 1 ? cross.surplus : cross.shortage;
  if (/\blatas?\b/i.test(unit.name)) return amount === 1 ? "lata" : "latas";
  if (/\bbotellas?\b/i.test(unit.name)) return amount === 1 ? "botella" : "botellas";
  return amount === 1 ? "unidad" : "unidades";
}

export function formatRecountCross(cross: RecountCross) {
  const { offered, needed, surplus, shortage, verifySize } = cross;
  const number = (n: number) => n.toLocaleString("es-NI");
  const row = ({ name, difference, unitsPerPack }: CrossLine) => {
    const count = Math.abs(difference);
    const verb = difference > 0 ? (count === 1 ? "sobra" : "sobran") : (count === 1 ? "falta" : "faltan");
    const pack = unitsPerPack === 1 ? "" : ` ${count === 1 ? "paquete" : "paquetes"} x${unitsPerPack}`;
    return `${name.replace(/\s*\(unidad\)\s*$/i, "").trim()} ${verb} ${number(count)}${pack}`;
  };
  const balance = offered - needed;
  const remaining = Math.abs(balance);
  const result = balance === 0 ? "Completo" : `${balance < 0
    ? (remaining === 1 ? "Falta" : "Faltan")
    : (remaining === 1 ? "Sobra" : "Sobran")} ${number(remaining)} ${recountCrossUnit(cross, remaining)}`;
  return { detail: `${row(surplus)} → ${row(shortage)}`, result: verifySize ? "Por verificar*" : result };
}

export function describeRecountCross(cross: RecountCross) {
  const { detail, result } = formatRecountCross(cross);
  return `Cruce: ${detail} | ${result}`;
}

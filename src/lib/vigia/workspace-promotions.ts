import { getDb } from "./db";
import type { Promotion } from "./types";
import { readWorkspacePromotionsPage, workspacePriceBarcode } from "./workspace-prices";
import { workspacePriceSession } from "./workspace-session";

export const WORKSPACE_PROMOTIONS_INTERVAL = 60_000;

type Offer = {
  cod: string;
  desc: string;
  cat?: string;
  desde: string;
  hasta: string;
  precio: number;
  oferta?: number;
  precio_unid_promo?: number;
  lleva?: number;
};

type Snapshot = {
  token: string;
  fetchedAt: number;
  offers: Map<string, Offer[]>;
  expired: Map<string, string[]>;
};

let snapshot: Snapshot | undefined;
let pending: { token: string; request: Promise<boolean> } | undefined;
let lastAttempt: { token: string; at: number } | undefined;

const managua = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "America/Managua",
  dateStyle: "short",
  timeStyle: "medium",
});

// IndexedDB clones Maps. Keep only the latest response, scoped to the same
// Workspace session without storing its credential in the promotion cache.
const promoKey = "workspace-promos-v1";
async function fingerprint(token: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest)).join("-");
}

async function cacheOffers({ token, offers, fetchedAt }: Snapshot) {
  const session = await fingerprint(token);
  if (workspacePriceSession() === token)
    await getDb().kv.put({ key: promoKey, value: { session, offers, fetchedAt } });
}

async function restoreOffers(token: string) {
  if (snapshot?.token === token) return;
  try {
    const session = await fingerprint(token);
    const data = (await getDb().kv.get(promoKey))?.value as
      Pick<Snapshot, "offers" | "fetchedAt"> & { session: string } | undefined;
    if (data?.session === session && data.offers instanceof Map && workspacePriceSession() === token &&
        snapshot?.token !== token) {
      snapshot = { token, offers: data.offers, fetchedAt: data.fetchedAt, expired: new Map() };
    }
  } catch { /* The imported local catalog remains available. */ }
}

export function refreshWorkspacePromotions(force = false): Promise<boolean> {
  const token = workspacePriceSession();
  if (!token) {
    snapshot = undefined;
    return Promise.resolve(false);
  }
  if (typeof navigator !== "undefined" && navigator.onLine === false)
    return restoreOffers(token).then(() => false);
  if (pending?.token === token) return pending.request;
  if (!force && lastAttempt?.token === token && Date.now() - lastAttempt.at < WORKSPACE_PROMOTIONS_INTERVAL) {
    return Promise.resolve(snapshot?.token === token && snapshot.fetchedAt >= lastAttempt.at);
  }

  lastAttempt = { token, at: Date.now() };
  const request = (async () => {
    try {
      const data = (await readWorkspacePromotionsPage(token)) as {
        ofertas?: Offer[];
        qd?: Offer[];
        vencidas?: { cod: string; hasta: string }[];
      } | null;
      if (
        workspacePriceSession() !== token ||
        !Array.isArray(data?.ofertas) ||
        !Array.isArray(data.qd)
      )
        return false;
      const offers = new Map<string, Offer[]>();
      for (const offer of [...data.ofertas, ...data.qd]) {
        if (
          typeof offer?.cod !== "string" ||
          !offer.cod.trim() ||
          typeof offer.desde !== "string" ||
          typeof offer.hasta !== "string" ||
          !Number.isFinite(offer.precio)
        )
          continue;
        const code = workspacePriceBarcode(offer.cod);
        const group = offers.get(code) ?? [];
        const { cod, desc, cat, desde, hasta, precio, oferta, precio_unid_promo, lleva } = offer;
        group.push({ cod, desc, cat, desde, hasta, precio, oferta, precio_unid_promo, lleva });
        offers.set(code, group);
      }
      const expired = new Map<string, string[]>();
      if (Array.isArray(data.vencidas)) {
        for (const row of data.vencidas) {
          if (typeof row?.cod !== "string" || !row.cod.trim() || typeof row.hasta !== "string")
            continue;
          const code = workspacePriceBarcode(row.cod);
          const dates = expired.get(code) ?? [];
          dates.push(row.hasta);
          expired.set(code, dates);
        }
      }
      snapshot = { token, fetchedAt: Date.now(), offers, expired };
      void cacheOffers(snapshot).catch(() => undefined);
      return true;
    } catch {
      // A temporary network error does not replace the last successful response.
      await restoreOffers(token);
      return false;
    } finally {
      if (pending?.token === token) pending = undefined;
    }
  })();
  pending = { token, request };
  return request;
}

export function workspacePromotionsCheckedAt() {
  const current = snapshot;
  return current && current.token === workspacePriceSession() ? current.fetchedAt : undefined;
}

type TaxCatalogEntry = { barcode: string; price?: number; priceC?: number };
let taxCatalog: Promise<Map<string, TaxCatalogEntry>> | undefined;
const taxKey = "workspace-promo-tax-v1";
let cachedFactors: Promise<Map<string, number>> | undefined;

async function readTaxFactors() {
  try {
    const data = (await getDb().kv.get(taxKey))?.value;
    if (data instanceof Map) return data as Map<string, number>;
  } catch { /* No verified tax catalog on this device. */ }
  return new Map<string, number>();
}

async function cacheTaxFactors(catalog: Map<string, TaxCatalogEntry>) {
  const factors = new Map<string, number>();
  for (const [code, entry] of catalog) {
    const factor = taxFactor(entry);
    if (factor !== undefined) factors.set(code, factor);
  }
  cachedFactors = Promise.resolve(factors);
  await getDb().kv.put({ key: taxKey, value: factors });
}

function getTaxCatalog() {
  taxCatalog ??= fetch("/catalogo-precios.json")
    .then(async (response) => {
      if (!response.ok) throw new Error("Catálogo no disponible");
      const { items } = (await response.json()) as { items: TaxCatalogEntry[] };
      const catalog = new Map(items.map((item) => [workspacePriceBarcode(item.barcode), item]));
      // Local priceC may have been overwritten by Workspace. Preserve the
      // verified tax factors separately so offline scans never guess the tax.
      void cacheTaxFactors(catalog).catch(() => undefined);
      return catalog;
    })
    .catch(() => {
      taxCatalog = undefined;
      return new Map<string, TaxCatalogEntry>();
    });
  return taxCatalog;
}

function taxFactor(entry?: TaxCatalogEntry) {
  const net = entry?.price;
  const retail = entry?.priceC;
  if (typeof net !== "number" || net <= 0 || typeof retail !== "number") return undefined;
  return [1, 1.15].find((factor) => Math.abs(net * factor - retail) <= 0.011);
}

function parseTimestamp(value: string) {
  const time = value.trim().replace(" ", "T");
  if (/^\d{4}-\d{2}-\d{2}$/.test(time)) return Date.parse(`${time}T00:00:00-06:00`);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?$/.test(time)) return NaN;
  return Date.parse(/(?:Z|[+-]\d{2}:\d{2})$/.test(time) ? time : `${time}-06:00`);
}

function activeOffer(offer: Offer, now: number) {
  return parseTimestamp(offer.desde) <= now && now < parseTimestamp(offer.hasta);
}

export async function readExpiringWorkspacePromotions(days: number) {
  const verified = await refreshWorkspacePromotions(true);
  const current = snapshot;
  if (!current || current.token !== workspacePriceSession()) return null;
  const now = Date.now();
  const lastDate = managua.format(now + days * 86_400_000).slice(0, 10);
  const rows = [...current.offers.values()].flat()
    .filter((offer) => activeOffer(offer, now) &&
      managua.format(parseTimestamp(offer.hasta)).slice(0, 10) <= lastDate)
    .sort((a, b) => parseTimestamp(a.hasta) - parseTimestamp(b.hasta))
    .map((offer) => ({
      barcode: offer.cod.trim(), name: offer.desc, start: parseTimestamp(offer.desde),
      end: parseTimestamp(offer.hasta), minimum: offer.lleva,
    }));
  return { rows, verified, at: current.fetchedAt };
}

export function getRecentlyExpiredWorkspacePromotion(barcode: string, date = new Date()) {
  const current = snapshot;
  if (!current || current.token !== workspacePriceSession()) return null;

  const now = date.getTime();
  const code = workspacePriceBarcode(barcode);
  const offers = current.offers.get(code) ?? [];
  if (offers.some((offer) => activeOffer(offer, now))) return null;

  let latest = -Infinity;
  for (const value of [
    ...(current.expired.get(code) ?? []),
    ...offers.map((offer) => offer.hasta),
  ]) {
    const end = parseTimestamp(value);
    if (end <= now && end > latest) latest = end;
  }
  if (!Number.isFinite(latest)) return null;

  const daysAgo = (Date.parse(managua.format(date).slice(0, 10))
    - Date.parse(managua.format(latest).slice(0, 10))) / 86_400_000;
  if (daysAgo === 0) return "Promo vencida hoy";
  if (daysAgo === 1) return "Promo vencida ayer";
  if (daysAgo === 2 || daysAgo === 3) return `Promo vencida hace ${daysAgo} días`;
  return null;
}

// undefined means Workspace has yet to deliver its first usable snapshot.
export async function getWorkspacePromotion(
  barcode: string,
): Promise<Promotion | null | undefined> {
  await refreshWorkspacePromotions();
  const current = snapshot;
  if (!current || current.token !== workspacePriceSession()) return undefined;

  const code = workspacePriceBarcode(barcode);
  const now = Date.now();
  const candidates = current.offers.get(code)?.filter((offer) => activeOffer(offer, now));
  if (!candidates?.length) return null;

  // A historical catalog stock count does not establish current availability.
  const db = getDb();
  const aliases = /^\d+$/.test(code)
    ? [
        ...new Set([
          barcode,
          code,
          ...Array.from({ length: Math.max(0, 14 - code.length) }, (_, i) =>
            code.padStart(code.length + i + 1, "0"),
          ),
        ]),
      ]
    : [barcode];
  const lots = await db.products.where("barcode").anyOf(aliases).toArray();
  const quantity = lots.length ? lots.reduce((total, lot) => total + lot.quantity, 0) : undefined;
  if (quantity !== undefined && quantity <= 0) return null;
  if (quantity === undefined) {
    // Consuming the last lot removes it from inventory and leaves this history entry.
    const soldOut = await db.history
      .where("action")
      .equals("consumed")
      .filter(
        (entry) =>
          aliases.includes(entry.barcode) && entry.snapshot === "Se agotó / se vendió el lote",
      )
      .first();
    if (soldOut) return null;
  }

  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  const baseline = (await (offline ? taxCatalog : getTaxCatalog()))?.get(code);
  const localEntries = baseline ? [] : await db.catalog.bulkGet(aliases);
  const local = localEntries.find((entry) => entry && !entry.workspacePrice);
  const factor = taxFactor(baseline) ?? taxFactor(local) ??
    (await (cachedFactors ??= readTaxFactors())).get(code);
  if ((factor !== 1 && factor !== 1.15) || current.token !== workspacePriceSession()) return null;

  const ordered = [...candidates].sort((a, b) => {
    // An unconditional shelf offer takes precedence over a quantity threshold.
    return Number((a.lleva ?? 1) > 1) - Number((b.lleva ?? 1) > 1)
      || parseTimestamp(b.desde) - parseTimestamp(a.desde);
  });
  for (const offer of ordered) {
    const minimum = offer.lleva ?? 1;
    const net = minimum > 1
      ? offer.precio_unid_promo ?? offer.oferta
      : offer.oferta ?? offer.precio_unid_promo;
    if (
      !Number.isInteger(minimum) ||
      minimum < 1 ||
      (quantity !== undefined && quantity < minimum) ||
      typeof net !== "number" ||
      !Number.isFinite(net) ||
      net < 0 ||
      net >= offer.precio
    )
      continue;
    const total = Math.round(net * minimum * factor * 100) / 100;
    const rounded = Math.round(total);
    // Workspace displays the checkout total, snapping amounts within five cents of a whole córdoba.
    const quantityOffer = minimum > 1
      ? { minimum, total: Math.abs(total - rounded) < 0.05 ? rounded : total }
      : undefined;
    return {
      id: `workspace:${code}:${offer.desde}:${minimum}`,
      barcode,
      name: offer.desc || barcode,
      dynamic: minimum > 1 ? `Por unidad al llevar ${minimum}` : "Oferta de Workspace",
      priceBefore: Math.round(offer.precio * factor * 100) / 100,
      priceNow: Math.round(net * factor * 100) / 100,
      quantityOffer,
      expiresAt: parseTimestamp(offer.hasta),
      subcategory: offer.cat,
      startDate: managua.format(parseTimestamp(offer.desde)).slice(0, 10),
      // Workspace uses dates from 2030 onward as an open-ended promotion.
      endDate: offer.hasta.trim().slice(0, 4) < "2030"
        ? managua.format(parseTimestamp(offer.hasta)).slice(0, 10)
        : undefined,
      sourceFile: "Workspace",
      importedAt: new Date(current.fetchedAt).toISOString(),
    };
  }
  return null;
}

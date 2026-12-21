import { saleLineTotal, type SalePromotion } from "./sale-promotions.ts";
import { getDb } from "./db";
import { supabase } from "@/lib/supabase";

export type SaleLine = {
  id: string;
  barcode: string;
  name: string;
  quantity: number;
  unitCents: number;
  promo?: SalePromotion;
  manualPrice?: boolean;
};

export type SalePayment = "Efectivo" | "Tarjeta" | "Transferencia" | "Otro";
export type CashCurrency = "NIO" | "USD";

type CashTender = { currency: CashCurrency; receivedCents: number };
export type SaleCash = CashTender & { equivalentCents: number; changeCents: number; rate?: number };

export const saleRateKey = "vigia-facturador-tasa-usd";
const defaultRate = 3662;

export function parseCashCents(value: string) {
  const text = value.trim().replace(",", ".");
  if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(text)) return undefined;
  const [whole, fraction = ""] = text.split(".");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(cents) ? cents : undefined;
}

export function readSaleRate() {
  try {
    const rate = Number(localStorage.getItem(saleRateKey));
    if (Number.isSafeInteger(rate) && rate > 0) return rate;
  } catch {
    /* Use the standard rate when storage is unavailable. */
  }
  return defaultRate;
}

export async function updateSaleRate(owner: string, rate: number) {
  safeOwner(owner);
  if (!Number.isSafeInteger(rate) || rate <= 0)
    throw new Error("Ingresá una tasa mayor que cero con hasta dos decimales.");
  if (!supabase || !navigator.onLine)
    throw new Error("Conectate a internet para verificar tu permiso de administrador.");
  const { data, error } = await supabase.auth.getUser();
  if (error || data.user?.id !== owner || data.user.app_metadata?.vigia_role !== "admin")
    throw new Error("Solo un administrador puede cambiar la tasa.");
  safeOwner(owner);
  localStorage.setItem(saleRateKey, String(rate));
}

export function calculateSaleCash(
  tender: CashTender,
  totalCents: number,
  rate: number,
): SaleCash | undefined {
  const { currency, receivedCents } = tender;
  if (
    (currency !== "NIO" && currency !== "USD") ||
    !Number.isSafeInteger(receivedCents) ||
    receivedCents < 0
  )
    return undefined;
  const equivalentCents =
    currency === "USD"
      ? Number((BigInt(receivedCents) * BigInt(rate) + 50n) / 100n)
      : receivedCents;
  if (!Number.isSafeInteger(equivalentCents)) return undefined;
  return {
    currency,
    receivedCents,
    equivalentCents,
    changeCents: equivalentCents - totalCents,
    ...(currency === "USD" && { rate }),
  };
}

export type OfflineSale = {
  id: string;
  owner: string;
  createdAt: string;
  state: "draft" | "pending" | "posted" | "void";
  lines: SaleLine[];
  payment?: SalePayment;
  cash?: SaleCash;
  postedAt?: string;
  reference?: string;
  revision?: string;
  checkout?: { id: string; createdAt: string; cash: SaleCash };
  batchId?: string;
  rmhHoldId?: string;
  rmhError?: string;
  storeCode?: string;
};

const ownerKey = "vigia-facturador-owner";

export function rememberSalesOwner(id: string | null) {
  try {
    if (id) localStorage.setItem(ownerKey, id);
    else localStorage.removeItem(ownerKey);
  } catch {
    /* Local storage may be unavailable. */
  }
}

export function rememberedSalesOwner() {
  try {
    return localStorage.getItem(ownerKey);
  } catch {
    return null;
  }
}

export function saleTotal(lines: readonly SaleLine[]) {
  return lines.reduce((total, line) => total + saleLineTotal(line), 0);
}

export function validSaleLine(line: SaleLine) {
  return Boolean(
    (!line.promo || (
      Number.isSafeInteger(line.promo.minimum) && line.promo.minimum >= 1 && line.promo.minimum <= 9999 &&
      Number.isSafeInteger(line.promo.totalCents) && line.promo.totalCents > 0 &&
      line.promo.totalCents < line.unitCents * line.promo.minimum &&
      (line.promo.expiresAt === undefined || Number.isFinite(line.promo.expiresAt))
    )) &&
    line.name.trim() &&
    line.name.length <= 240 &&
    line.barcode.length <= 64 &&
    Number.isSafeInteger(line.quantity) &&
    line.quantity > 0 &&
    line.quantity <= 9999 &&
    Number.isSafeInteger(line.unitCents) &&
    line.unitCents >= 0 &&
    line.unitCents <= 999_999_999,
  );
}

const draftKey = (owner: string) => `draft:${owner}`;
const safeOwner = (owner: string) => {
  if (!owner || rememberedSalesOwner() !== owner)
    throw new Error("La sesión del facturador cambió.");
};

export async function readSaleDraft(owner: string) {
  const draft = await getDb().sales.get(draftKey(owner));
  if (draft && (draft.owner !== owner || draft.state !== "draft" ||
      draft.lines.length > 150 || draft.lines.some(line => !validSaleLine(line))))
    throw new Error("No se pudo verificar la venta en curso.");
  return draft;
}

// Only the draft lives on the device. Freeze its checkout ID before the
// network request so reopening after a lost response cannot double-charge.
export async function persistSaleDraft(
  owner: string, previous: OfflineSale | undefined, lines: SaleLine[], checkout?: OfflineSale["checkout"],
) {
  safeOwner(owner);
  if (lines.length > 150 || lines.some(line => !validSaleLine(line)) || !Number.isSafeInteger(saleTotal(lines)))
    throw new Error("Revisá las cantidades y precios de la venta.");
  const db = getDb();
  return db.transaction("rw", db.sales, async () => {
    const current = await readSaleDraft(owner);
    safeOwner(owner);
    if (current?.id !== previous?.id || current?.revision !== previous?.revision)
      throw new Error("La venta cambió en otra ventana. Volvé a abrir el facturador.");
    const id = draftKey(owner);
    if (!lines.length) {
      await db.sales.delete(id);
      return undefined;
    }
    const draft: OfflineSale = { id, owner, state: "draft", lines, checkout,
      revision: crypto.randomUUID(), createdAt: current?.createdAt ?? new Date().toISOString() };
    await db.sales.put(draft);
    return draft;
  });
}

export async function saveOfflineSale(
  owner: string,
  tender: CashTender,
  expectedTotal: number,
  expectedRate: number,
) {
  safeOwner(owner);
  const db = getDb();
  return db.transaction("rw", db.sales, async () => {
    safeOwner(owner);
    const draft = await db.sales.get(draftKey(owner));
    if (!draft?.lines.length) return null;
    if (draft.lines.some((line) => !validSaleLine(line)))
      throw new Error("Revisá los productos antes de guardar.");
    const total = saleTotal(draft.lines);
    const rate = readSaleRate();
    if (total !== expectedTotal || (tender.currency === "USD" && rate !== expectedRate))
      throw new Error("Cambió la venta o la tasa. Revisá el vuelto antes de guardar.");
    const cash = calculateSaleCash(tender, total, rate);
    if (!cash || cash.changeCents < 0) throw new Error("Revisá el efectivo recibido.");
    const sale: OfflineSale = {
      ...draft,
      id: crypto.randomUUID(),
      state: "pending",
      payment: "Efectivo",
      cash,
      createdAt: new Date().toISOString(),
    };
    await db.sales.add(sale);
    await db.sales.delete(draft.id);
    return sale;
  });
}

export async function markOfflineSalePosted(owner: string, id: string, reference: string) {
  safeOwner(owner);
  const db = getDb();
  return db.transaction("rw", db.sales, async () => {
    safeOwner(owner);
    const sale = await db.sales.get(id);
    if (sale?.owner !== owner || sale.state !== "pending") return false;
    await db.sales.update(id, {
      state: "posted",
      postedAt: new Date().toISOString(),
      reference: reference.trim().slice(0, 80),
    });
    return true;
  });
}

function csvField(value: string | number) {
  let text = String(value);
  if (typeof value === "string" && /^[\s\uFEFF]*[=+\-@\t\r]/.test(text)) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
}

const saleTime = new Intl.DateTimeFormat("es-NI", {
  timeZone: "America/Managua",
  dateStyle: "short",
  timeStyle: "short",
});
export const formatSaleDate = (time: string) => saleTime.format(new Date(time));
export const formatSaleMoney = (cents: number) =>
  `C$ ${(cents / 100).toLocaleString("es-NI", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const formatCashReceived = (currency: CashCurrency, cents: number) =>
  currency === "NIO" ? formatSaleMoney(cents) : `US$ ${(cents / 100).toFixed(2)}`;

export function offlineSalesCsv(sales: readonly OfflineSale[]) {
  const rows: (string | number)[][] = [
    [
      "Venta",
      "Fecha y hora (Managua)",
      "Producto",
      "Código",
      "Cantidad",
      "Precio unitario (C$)",
      "Subtotal (C$)",
      "Pago",
      "Estado",
      "Referencia del sistema central",
      "Moneda del efectivo",
      "Efectivo recibido",
      "Tasa USD (C$)",
      "Vuelto (C$)",
      "Promoción",
      "Ahorro (C$)",
    ],
  ];
  for (const sale of sales) {
    if (sale.state === "draft") continue;
    for (const line of sale.lines) {
      rows.push([
        sale.id,
        formatSaleDate(sale.createdAt),
        line.name,
        line.barcode,
        line.quantity,
        (line.unitCents / 100).toFixed(2),
        (saleLineTotal(line) / 100).toFixed(2),
        sale.payment ?? "",
        sale.state === "posted" ? "Ingresada" : sale.state === "void" ? "Anulada" : "Pendiente",
        sale.reference ?? "",
        sale.cash?.currency ?? "",
        sale.cash ? (sale.cash.receivedCents / 100).toFixed(2) : "",
        sale.cash?.rate ? (sale.cash.rate / 100).toFixed(2) : "",
        sale.cash ? (sale.cash.changeCents / 100).toFixed(2) : "",
        line.promo && !line.promo.review && line.quantity >= line.promo.minimum
          ? `${line.promo.minimum} x ${formatSaleMoney(line.promo.totalCents)}` : "",
        ((line.unitCents * line.quantity - saleLineTotal(line)) / 100).toFixed(2),
      ]);
    }
  }
  return "\ufeff" + rows.map((row) => row.map(csvField).join(";")).join("\r\n");
}

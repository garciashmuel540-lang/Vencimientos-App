import { getDb } from "./db";

export type SaleLine = {
  id: string;
  barcode: string;
  name: string;
  quantity: number;
  unitCents: number;
};

export const salePayments = ["Efectivo", "Tarjeta", "Transferencia", "Otro"] as const;
export type SalePayment = (typeof salePayments)[number];

export type OfflineSale = {
  id: string;
  owner: string;
  createdAt: string;
  state: "draft" | "pending" | "posted";
  lines: SaleLine[];
  payment?: SalePayment;
  postedAt?: string;
  reference?: string;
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
  return lines.reduce((total, line) => total + line.unitCents * line.quantity, 0);
}

export function validSaleLine(line: SaleLine) {
  return Boolean(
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

export async function editSaleDraft(owner: string, change: (lines: SaleLine[]) => SaleLine[]) {
  safeOwner(owner);
  const db = getDb();
  await db.transaction("rw", db.sales, async () => {
    safeOwner(owner);
    const id = draftKey(owner);
    const current = await db.sales.get(id);
    const lines = change(current?.lines ?? []);
    if (
      lines.length > 150 ||
      lines.some((line) => !validSaleLine(line)) ||
      !Number.isSafeInteger(saleTotal(lines))
    ) {
      throw new Error("Revisá las cantidades y precios de la venta.");
    }
    await db.sales.put({
      id,
      owner,
      state: "draft",
      createdAt: current?.createdAt ?? new Date().toISOString(),
      lines,
    });
  });
}

export async function saveOfflineSale(owner: string, payment: SalePayment) {
  safeOwner(owner);
  if (!salePayments.includes(payment)) throw new Error("Elegí la forma de pago.");
  const db = getDb();
  return db.transaction("rw", db.sales, async () => {
    safeOwner(owner);
    const draft = await db.sales.get(draftKey(owner));
    if (!draft?.lines.length) return null;
    if (draft.lines.some((line) => !validSaleLine(line)))
      throw new Error("Revisá los productos antes de guardar.");
    const sale: OfflineSale = {
      ...draft,
      id: crypto.randomUUID(),
      state: "pending",
      payment,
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
        ((line.unitCents * line.quantity) / 100).toFixed(2),
        sale.payment ?? "",
        sale.state === "posted" ? "Ingresada" : "Pendiente",
        sale.reference ?? "",
      ]);
    }
  }
  return "\ufeff" + rows.map((row) => row.map(csvField).join(";")).join("\r\n");
}

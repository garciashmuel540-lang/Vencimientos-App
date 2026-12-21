/**
 * Fase 1 — Adaptador RMH (TransactionHold) y cola de lotes para ventas sin conexión.
 *
 * Mantiene el mismo ciclo confiable del APK AMPM:
 *   pending -> batchId asignado -> envío como una sola venta en espera (TransactionHold)
 *   -> posted (guardando rmhHoldId) o rmhError (reintentable sin duplicar).
 *
 * Cuando android-vigia exponga window.VigiaRmhBridge (Fase 2), este módulo se conecta
 * automáticamente al SQL Server de RMH por Wi-Fi de tienda sin cambiar la UI.
 */
import { getDb } from "./db";
import { saleLineTotal } from "./sale-promotions.ts";
import { rememberedSalesOwner, saleTotal, type OfflineSale } from "./offline-sales";

export interface RmhStoreInfo {
  id: number;
  storeCode: string;
  name: string;
  city?: string;
}

export interface RmhHoldLine {
  barcode: string;
  name: string;
  quantity: number;
  unitCents: number;
  lineTotalCents: number;
}

export interface RmhHoldPayload {
  batchId: string;
  comment: string;
  saleCount: number;
  saleIds: string[];
  storeCode?: string;
  totalCents: number;
  createdAt: string;
  lines: RmhHoldLine[];
}

export interface RmhHoldResult {
  holdId: string | number;
  storeCode?: string;
}

/**
 * Contrato que implementará el puente nativo de android-vigia (Fase 2)
 * o un proxy HTTP local en la red de la tienda.
 */
export interface VigiaRmhBridge {
  detectStore(): Promise<RmhStoreInfo | null>;
  createTransactionHold(payload: RmhHoldPayload): Promise<RmhHoldResult>;
}

declare global {
  interface Window {
    VigiaRmhBridge?: VigiaRmhBridge;
  }
}

export function getRmhBridge(): VigiaRmhBridge | null {
  if (typeof window === "undefined") return null;
  const bridge = window.VigiaRmhBridge;
  if (!bridge || typeof bridge.createTransactionHold !== "function") return null;
  return bridge;
}

export function isRmhBridgeAvailable(): boolean {
  return getRmhBridge() !== null;
}

const safeOwner = (owner: string) => {
  if (!owner || rememberedSalesOwner() !== owner) {
    throw new Error("La sesión del facturador cambió.");
  }
};

/**
 * Construye el payload consolidado de TransactionHold agrupando líneas
 * que comparten código de barras y precio unitario efectivo.
 */
export function buildRmhHoldPayload(
  batchId: string,
  sales: readonly OfflineSale[],
  storeCode?: string,
): RmhHoldPayload {
  const merged = new Map<string, RmhHoldLine>();
  let totalCents = 0;

  for (const sale of sales) {
    totalCents += saleTotal(sale.lines);
    for (const line of sale.lines) {
      const lineTotal = saleLineTotal(line);
      const effectiveUnit =
        line.quantity > 0 ? Math.round(lineTotal / line.quantity) : line.unitCents;
      const key = `${line.barcode}|${effectiveUnit}`;
      const prev = merged.get(key);
      if (prev) {
        prev.quantity += line.quantity;
        prev.lineTotalCents += lineTotal;
      } else {
        merged.set(key, {
          barcode: line.barcode,
          name: line.name,
          quantity: line.quantity,
          unitCents: effectiveUnit,
          lineTotalCents: lineTotal,
        });
      }
    }
  }

  const shortBatch = batchId.slice(0, 8).toUpperCase();
  return {
    batchId,
    comment: `VIGIA-OFFLINE ${shortBatch} (${sales.length} ${sales.length === 1 ? "venta" : "ventas"})`,
    saleCount: sales.length,
    saleIds: sales.map((s) => s.id),
    ...(storeCode ? { storeCode } : {}),
    totalCents,
    createdAt: new Date().toISOString(),
    lines: Array.from(merged.values()),
  };
}

/**
 * Obtiene todas las ventas pendientes del usuario actual ordenadas cronológicamente.
 */
export async function listPendingOfflineSales(owner: string): Promise<OfflineSale[]> {
  safeOwner(owner);
  const rows = await getDb().sales.where("owner").equals(owner).toArray();
  return rows
    .filter((s) => s.state === "pending")
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/**
 * Asigna un lote (batchId) atómicamente a las ventas pendientes antes de enviarlas
 * para impedir envíos duplicados si se pierde la red a mitad de camino.
 */
export async function assignSalesBatch(
  owner: string,
  saleIds: readonly string[],
  existingBatchId?: string,
): Promise<{ batchId: string; sales: OfflineSale[] }> {
  safeOwner(owner);
  const uniqueIds = Array.from(new Set(saleIds.filter(Boolean)));
  if (uniqueIds.length === 0) {
    throw new Error("No hay ventas pendientes seleccionadas.");
  }

  const batchId = existingBatchId || crypto.randomUUID();
  const db = getDb();

  return db.transaction("rw", db.sales, async () => {
    safeOwner(owner);
    const sales: OfflineSale[] = [];
    for (const id of uniqueIds) {
      const sale = await db.sales.get(id);
      if (!sale || sale.owner !== owner || sale.state !== "pending") continue;
      if (sale.batchId && sale.batchId !== batchId && !sale.rmhError) {
        continue;
      }
      const next: OfflineSale = { ...sale, batchId, rmhError: undefined };
      await db.sales.put(next);
      sales.push(next);
    }
    if (sales.length === 0) {
      throw new Error("Las ventas seleccionadas ya fueron enviadas o están en proceso.");
    }
    return { batchId, sales };
  });
}

/**
 * Marca todas las ventas de un lote como subidas a RMH con el ID de venta en espera (holdId).
 */
export async function markBatchPosted(
  owner: string,
  batchId: string,
  holdId: string | number,
  storeCode?: string,
): Promise<number> {
  safeOwner(owner);
  const db = getDb();
  const nowIso = new Date().toISOString();
  const cleanHoldId = String(holdId).trim();

  return db.transaction("rw", db.sales, async () => {
    safeOwner(owner);
    const rows = await db.sales.where("owner").equals(owner).toArray();
    const targets = rows.filter((s) => s.state === "pending" && s.batchId === batchId);
    for (const sale of targets) {
      await db.sales.update(sale.id, {
        state: "posted",
        postedAt: nowIso,
        rmhHoldId: cleanHoldId,
        reference: `HOLD-${cleanHoldId}`.slice(0, 80),
        rmhError: undefined,
        ...(storeCode ? { storeCode } : {}),
      });
    }
    return targets.length;
  });
}

/**
 * Registra el error de envío en un lote para permitir reintentar sin duplicar.
 */
export async function markBatchError(
  owner: string,
  batchId: string,
  error: unknown,
): Promise<number> {
  safeOwner(owner);
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "No se pudo conectar con RMH.";
  const db = getDb();

  return db.transaction("rw", db.sales, async () => {
    safeOwner(owner);
    const rows = await db.sales.where("owner").equals(owner).toArray();
    const targets = rows.filter((s) => s.state === "pending" && s.batchId === batchId);
    for (const sale of targets) {
      await db.sales.update(sale.id, {
        rmhError: message.slice(0, 240),
      });
    }
    return targets.length;
  });
}

/**
 * Anula una venta pendiente solo si no pertenece a un lote actualmente en envío.
 */
export async function voidPendingOfflineSale(owner: string, id: string): Promise<boolean> {
  safeOwner(owner);
  const db = getDb();

  return db.transaction("rw", db.sales, async () => {
    safeOwner(owner);
    const sale = await db.sales.get(id);
    if (!sale || sale.owner !== owner || sale.state !== "pending") return false;
    if (sale.batchId && !sale.rmhError) {
      throw new Error("Esta venta está en proceso de envío y no puede anularse todavía.");
    }
    await db.sales.update(id, {
      state: "void",
      rmhError: undefined,
    });
    return true;
  });
}

/**
 * Envía un lote de ventas pendientes como una sola venta en espera (TransactionHold) en RMH.
 * Requiere que el puente nativo (android-vigia / Fase 2) esté disponible.
 */
export async function submitPendingSalesBatch(
  owner: string,
  saleIds: readonly string[],
  options?: { storeCode?: string; retryBatchId?: string },
): Promise<{ batchId: string; holdId: string; postedCount: number; payload: RmhHoldPayload }> {
  const bridge = getRmhBridge();
  if (!bridge) {
    throw new Error(
      "El puente RMH por Wi-Fi aún no está activo en este dispositivo (Fase 2 en android-vigia).",
    );
  }

  const { batchId, sales } = await assignSalesBatch(owner, saleIds, options?.retryBatchId);
  const payload = buildRmhHoldPayload(batchId, sales, options?.storeCode);

  try {
    const result = await bridge.createTransactionHold(payload);
    const holdId = String(result.holdId).trim();
    if (!holdId) {
      throw new Error("RMH no devolvió el ID de la venta en espera (holdId).");
    }
    const postedCount = await markBatchPosted(
      owner,
      batchId,
      holdId,
      result.storeCode ?? options?.storeCode,
    );
    return { batchId, holdId, postedCount, payload };
  } catch (err) {
    await markBatchError(owner, batchId, err);
    throw err;
  }
}

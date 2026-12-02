import { addHistory, getDb } from "./db";

const api = "https://ezjofbioyuodoblrujmm.supabase.co/rest/v1";
// Publishable anonymous key used by the Workspace web client.
const publicKey =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImV6am9mYmlveXVvZG9ibHJ1am1tIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODAyMjI3MDQsImV4cCI6MjA5NTc5ODcwNH0.J67fPh1B6MSFQOx6WWMhIscbaRKMIbSltaFPT_OhOXE";
const sessionKey = "vigia-workspace-price-session";
const headers = { apikey: publicKey, Authorization: `Bearer ${publicKey}` };

export function workspacePriceSession() {
  return sessionStorage.getItem(sessionKey);
}

export function disconnectWorkspacePrices() {
  sessionStorage.removeItem(sessionKey);
}

export async function connectWorkspacePrices(username: string, password: string) {
  const response = await fetch(`${api}/rpc/app_login`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ p_username: username.trim(), p_password: password }),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error("No se pudo conectar con Workspace.");
  const session = await response.json();
  if (!session.ok || typeof session.token !== "string" || !session.token) {
    throw new Error("Usuario o contraseña de Workspace incorrectos.");
  }
  sessionStorage.setItem(sessionKey, session.token);
}

type Change = {
  fecha: string;
  cod: string;
  precio_antes: number;
  precio_despues: number;
};

export type WorkspacePriceRecord = Change & {
  descripcion: string | null;
  proveedor: string | null;
};

export const workspacePriceBarcode = (barcode: string) =>
  barcode.replace(/\s/g, "").replace(/^0+(?=\d)/, "");

export async function readWorkspacePriceHistory() {
  const token = workspacePriceSession();
  if (!token) throw new Error("Conectá tu cuenta de Workspace.");
  const since = new Date(Date.now() - 6 * 86400000).toLocaleDateString("sv-SE", {
    timeZone: "America/Managua",
  });
  const query = new URLSearchParams({
    select: "fecha,cod,precio_antes,precio_despues,descripcion,proveedor",
    fecha: `gte.${since}`,
    order: "fecha.desc,cod.asc,precio_despues.asc,precio_antes.asc,proveedor.asc,descripcion.asc",
  });

  const records: WorkspacePriceRecord[] = [];
  for (let offset = 0; ; offset += 500) {
    query.set("offset", String(offset));
    query.set("limit", "500");
    const response = await fetch(`${api}/precio_cambios?${query}`, {
      headers: { ...headers, "x-sesion": token },
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
    if ([401, 403].includes(response.status)) {
      disconnectWorkspacePrices();
      throw new Error("La sesión de Workspace venció. Volvé a conectarte.");
    }
    if (!response.ok) throw new Error("No se pudo leer el historial de Workspace.");
    const page: WorkspacePriceRecord[] = await response.json();
    records.push(...page);
    if (page.length < 500) return records;
  }
}

export async function readWorkspacePriceChanges() {
  const changes = new Map<string, Change>();
  for (const row of await readWorkspacePriceHistory()) {
    if (typeof row.cod !== "string" || !/^\d+$/.test(row.cod.trim())) continue;
    const key = workspacePriceBarcode(row.cod);
    const previous = changes.get(key);
    if (
      previous &&
      previous.fecha === row.fecha &&
      (previous.precio_despues !== row.precio_despues || previous.precio_antes !== row.precio_antes)
    ) {
      // El historial no indica el orden de dos cambios del mismo día.
      changes.set(key, { ...row, precio_despues: NaN });
    } else if (!previous) changes.set(key, row);
  }
  return changes;
}

// Workspace can fill a missing price or raise a lower one, but cannot
// overwrite a higher price already held by this record or displayed in the UI.
export function workspacePriceAfterIncrease(current: number | undefined, target: number) {
  return typeof current === "number" && Number.isFinite(current)
    ? Math.max(current, target)
    : target;
}

export async function applyWorkspacePriceIncreases(changes: Map<string, Change>) {
  const db = getDb();
  return db.transaction("rw", db.catalog, db.products, db.history, async () => {
    const updated = new Map<string, number>();
    const increases = new Map(
      [...changes].filter(
        ([, change]) =>
          Number.isFinite(change.precio_despues) &&
          Number.isFinite(change.precio_antes) &&
          change.precio_despues > change.precio_antes &&
          change.precio_despues > 0,
      ),
    );
    const catalog = (await db.catalog.toArray()).filter((entry) =>
      increases.has(workspacePriceBarcode(entry.barcode)),
    );
    const products = (await db.products.toArray()).filter((product) =>
      increases.has(workspacePriceBarcode(product.barcode)),
    );
    for (const [key, change] of increases) {
      const entries = catalog.filter((entry) => workspacePriceBarcode(entry.barcode) === key);
      const lots = products.filter((lot) => workspacePriceBarcode(lot.barcode) === key);
      if (!entries.length && !lots.length) continue;

      const priceC = change.precio_despues;
      let changed = false;
      for (const entry of entries) {
        if (workspacePriceAfterIncrease(entry.priceC, priceC) === entry.priceC) continue;
        await db.catalog.update(entry.barcode, { priceC, workspacePrice: true });
        changed = true;
      }
      for (const lot of lots) {
        if (workspacePriceAfterIncrease(lot.priceC, priceC) === lot.priceC) continue;
        await db.products.update(lot.id, { priceC });
        await addHistory({
          productId: lot.id,
          action: "price_changed",
          name: lot.name,
          barcode: lot.barcode,
          snapshot: `Precio al consumidor: C$ ${lot.priceC ?? "—"} → C$ ${priceC}`,
        });
        changed = true;
      }
      if (changed) updated.set(key, priceC);
    }
    return updated;
  });
}

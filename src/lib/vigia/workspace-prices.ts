import { supabase } from "@/lib/supabase";
import { workspaceRecordId } from "./workspace-notices";
import { addHistory, getDb } from "./db";
import {
  disconnectWorkspaceExpiryAgent,
  disconnectWorkspacePrices,
  saveWorkspacePriceSession,
  workspacePriceSession,
  WorkspaceAgentSessionExpired,
} from "./workspace-session";

const origin = "https://ezjofbioyuodoblrujmm.supabase.co";
const api = `${origin}/rest/v1`;
// Publishable anonymous key used by the Workspace web client.
const publicKey =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImV6am9mYmlveXVvZG9ibHJ1am1tIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODAyMjI3MDQsImV4cCI6MjA5NTc5ODcwNH0.J67fPh1B6MSFQOx6WWMhIscbaRKMIbSltaFPT_OhOXE";
const headers = { apikey: publicKey, Authorization: `Bearer ${publicKey}` };

export async function authenticateWorkspace(username: string, password: string) {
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
  return {
    token: session.token as string,
    workspaceUserId: workspaceRecordId(session.user?.id),
    username: typeof session.user?.username === "string" ? session.user.username : "",
    role: typeof session.user?.rol === "string" ? session.user.rol : "",
    zoneId: workspaceRecordId(session.user?.zona_id),
  };
}

export async function connectWorkspacePrices(
  username: string,
  password: string,
  rememberOnDevice = false,
) {
  const before = (await supabase?.auth.getSession().catch(() => null))?.data.session?.user.id;
  const session = await authenticateWorkspace(username, password);
  const owner = (await supabase?.auth.getUser().catch(() => null))?.data.user?.id;
  if (owner !== before) {
    throw new Error("No pude confirmar la sesión de Vigía. Volvé a conectar Workspace.");
  }
  const account = owner ? {
    owner, workspaceUserId: session.workspaceUserId ?? undefined, username: session.username,
    workspaceRole: session.role, zoneId: session.zoneId ?? undefined,
  } : undefined;
  if (!saveWorkspacePriceSession(session.token, rememberOnDevice, account)) {
    throw new Error("El navegador no permite guardar la sesión de Workspace.");
  }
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

// Refresh only while a price screen is visible; do not run any background jobs.
export function watchWorkspacePrices(refresh: () => void) {
  let lastAttempt = -Infinity;
  const check = () => {
    if (document.visibilityState !== "visible" || Date.now() - lastAttempt < 10_000) return;
    lastAttempt = Date.now();
    refresh();
  };
  check();
  const timer = window.setInterval(check, 120_000);
  window.addEventListener("focus", check);
  window.addEventListener("online", check);
  document.addEventListener("visibilitychange", check);
  return () => {
    window.clearInterval(timer);
    window.removeEventListener("focus", check);
    window.removeEventListener("online", check);
    document.removeEventListener("visibilitychange", check);
  };
}

export function workspacePriceDate(time = Date.now()) {
  return new Date(time).toLocaleDateString("sv-SE", { timeZone: "America/Managua" });
}

export async function readWorkspacePriceHistory() {
  const token = workspacePriceSession();
  if (!token) throw new Error("Conectá tu cuenta de Workspace.");
  const since = workspacePriceDate(Date.now() - 6 * 86400000);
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
    if (workspacePriceSession() !== token) throw new Error("Volvé a conectar Workspace.");
    if ([401, 403].includes(response.status)) {
      disconnectWorkspacePrices(token);
      throw new Error("La sesión de Workspace venció. Volvé a conectarte.");
    }
    if (!response.ok) throw new Error("No se pudo leer el historial de Workspace.");
    const page: WorkspacePriceRecord[] = await response.json();
    if (workspacePriceSession() !== token) throw new Error("Volvé a conectar Workspace.");
    if (!Array.isArray(page)) throw new Error("Workspace no devolvió un historial de precios válido.");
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

export async function applyWorkspacePriceChanges(
  changes: Map<string, Change>,
  sessionIsCurrent?: () => boolean,
) {
  const db = getDb();
  return db.transaction("rw", db.catalog, db.products, db.history, async () => {
    const ensureCurrentSession = () => {
      if (sessionIsCurrent && !sessionIsCurrent()) throw new Error("Volvé a conectar Workspace.");
    };
    ensureCurrentSession();
    const updated = new Map<string, number>();
    const validChanges = new Map(
      [...changes].filter(
        ([, change]) =>
          Number.isFinite(change.precio_despues) &&
          Number.isFinite(change.precio_antes) &&
          change.precio_despues !== change.precio_antes &&
          change.precio_despues > 0,
      ),
    );
    const catalog = (await db.catalog.toArray()).filter((entry) =>
      validChanges.has(workspacePriceBarcode(entry.barcode)),
    );
    const products = (await db.products.toArray()).filter((product) =>
      validChanges.has(workspacePriceBarcode(product.barcode)),
    );
    for (const [key, change] of validChanges) {
      const entries = catalog.filter((entry) => workspacePriceBarcode(entry.barcode) === key);
      const lots = products.filter((lot) => workspacePriceBarcode(lot.barcode) === key);
      if (!entries.length && !lots.length) continue;

      const priceC = change.precio_despues;
      let changed = false;
      for (const entry of entries) {
        if (entry.priceC === priceC && entry.workspacePrice) continue;
        if (entry.priceC !== priceC) changed = true;
        await db.catalog.update(entry.barcode, { priceC, workspacePrice: true });
      }
      for (const lot of lots) {
        if (lot.priceC === priceC) continue;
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
    ensureCurrentSession();
    return updated;
  });
}

async function readWorkspaceRpc(
  token: string,
  action: "pagina_datos_ver" | "quejas_listar",
  data: Record<string, string | number>,
): Promise<unknown> {
  if (workspacePriceSession() !== token) throw new Error("Volvé a conectar Workspace.");
  const response = await fetch(`${api}/rpc/${action}`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json", "x-sesion": token },
    body: JSON.stringify(data),
    cache: "no-store",
    signal: AbortSignal.timeout(5000),
  });
  if ([401, 403].includes(response.status)) disconnectWorkspacePrices(token);
  if (!response.ok) throw new Error("No se pudo completar la consulta a Workspace.");
  return response.json();
}

export function readWorkspacePromotionsPage(token: string) {
  return readWorkspaceRpc(token, "pagina_datos_ver", { p_pagina: "promociones" });
}

export async function readWorkspaceChecklistDay(
  token: string,
  store: string,
  date: string,
  signal?: AbortSignal,
): Promise<unknown> {
  if (!token || workspacePriceSession() !== token) throw new Error("Volvé a conectar Workspace.");
  const timeout = AbortSignal.timeout(12_000);
  const response = await fetch(`${origin}/functions/v1/arranque-api`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-sesion": token },
    body: JSON.stringify({ action: "chk_dia", dia: date, tiendas: [store] }),
    cache: "no-store",
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (response.status === 401) disconnectWorkspacePrices(token);
  if (!response.ok) throw new Error("No se pudo leer el Semáforo negro de Workspace.");
  return response.json();
}

export async function readWorkspaceComplaintCounts(token: string, store: string) {
  const response = (await readWorkspaceRpc(token, "quejas_listar", { p_dias: 60 })) as {
    quejas?: { tienda?: string; abierta?: boolean }[];
  } | null;
  if (!Array.isArray(response?.quejas)) throw new Error("Workspace no devolvió las quejas.");
  const rows = response.quejas.filter((row) => row.tienda?.toUpperCase() === store);
  return { total: rows.length, open: rows.filter((row) => row.abierta === true).length };
}

export async function requestWorkspaceTable<T>(
  table: string,
  query: URLSearchParams,
  token: string,
  rows?: unknown[],
  mode: "administrator" | "agent" = "administrator",
): Promise<T> {
  if (mode === "administrator" && workspacePriceSession() !== token)
    throw new Error("Volvé a conectar Workspace.");
  const response = await fetch(`${api}/${table}?${query}`, {
    method: rows ? "POST" : "GET",
    headers: {
      ...headers,
      "x-sesion": token,
      ...(rows && { "Content-Type": "application/json", Prefer: "return=minimal" }),
    },
    body: rows ? JSON.stringify(rows) : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(25_000),
  });
  if ([401, 403].includes(response.status)) {
    if (mode === "agent" && response.status === 401) {
      disconnectWorkspaceExpiryAgent(token);
      throw new WorkspaceAgentSessionExpired();
    }
    if (mode === "administrator" && response.status === 401) disconnectWorkspacePrices(token);
    throw new Error(
      mode === "agent"
        ? "Workspace rechazó la sesión del agente. Volvé a iniciar sesión."
        : "Workspace rechazó el acceso. Revisá la sesión y el permiso de gerente.",
    );
  }
  if (!response.ok)
    throw new Error(
      rows
        ? "Workspace rechazó el lote. Revisá los datos antes de reintentar."
        : "No se pudieron consultar los datos de Workspace.",
    );
  return rows ? (undefined as T) : response.json();
}

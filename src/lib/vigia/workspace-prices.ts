import { workspaceAccessFor, workspaceReadAllowed } from "./workspace-access";
import { supabase } from "@/lib/supabase";
import { workspaceRecordId } from "./workspace-notices";
import { addHistory, getDb } from "./db";
import {
  disconnectWorkspaceExpiryAgent,
  disconnectWorkspacePrices,
  saveWorkspacePriceSession,
  workspacePriceSession,
  workspaceStoreAccount,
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
  const before = (await supabase?.auth.getUser().catch(() => null))?.data.user;
  if (!before) throw new Error("Iniciá sesión en Vigía antes de conectar Workspace.");
  if (before.app_metadata?.vigia_role !== "admin" && !/^PM[0-9]{1,4}$/i.test(username.trim()))
    throw new Error("Usá el usuario del Workspace de colaboradores, no el de administración.");
  const session = await authenticateWorkspace(username, password);
  const current = (await supabase?.auth.getUser().catch(() => null))?.data.user;
  if (current?.id !== before.id || current.app_metadata?.vigia_role !== before.app_metadata?.vigia_role)
    throw new Error("La sesión de Vigía cambió. Volvé a conectar Workspace.");
  const access = workspaceAccessFor(current.app_metadata?.vigia_role === "admin", session.role, session.username);
  if (!access) throw new Error("El perfil de Workspace no corresponde a tu rol en Vigía.");
  const assigned = current.app_metadata?.rmh_store;
  const storeNumber = typeof assigned === "string" ? /^(?:AMPM|PM|A)?([0-9]{1,4})$/i.exec(assigned.trim())?.[1] : undefined;
  if (access === "employee" && storeNumber && session.username.trim().toUpperCase() !== "PM" + storeNumber)
    throw new Error("El usuario de colaboradores no es de tu tienda asignada.");
  const account = { owner: current.id, access, workspaceUserId: session.workspaceUserId ?? undefined,
    username: session.username, workspaceRole: session.role, zoneId: session.zoneId ?? undefined };
  if (!saveWorkspacePriceSession(session.token, rememberOnDevice, account)) {
    throw new Error("El navegador no permite guardar la sesión de Workspace.");
  }
}

async function currentWorkspaceAccount(token: string) {
  const { data } = (await supabase?.auth.getSession()) ?? {};
  const user = data?.session?.user;
  const account = user ? workspaceStoreAccount(user.id) : null;
  const permission = user?.app_metadata?.vigia_role === "admin" ? "administrator" : "employee";
  if (!account || account.token !== token || account.access !== permission)
    throw new Error("Esta consulta no está habilitada para tu cuenta de Vigía.");
  return { account, permission } as const;
}

export async function authorizeWorkspaceRead(
  token: string, table: string, select: string | null = null, writes = false,
) {
  const {account,permission} = await currentWorkspaceAccount(token);
  if (!workspaceReadAllowed(permission, table, select, writes))
    throw new Error("Esta consulta no está habilitada para tu cuenta de Vigía.");
  return account;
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

export type ConsumerPriceCheck = { amount: number; source: "catalog" | "workspace"; at: number; name?: string };

export async function checkConsumerPrice(barcode: string): Promise<ConsumerPriceCheck | null> {
  const key = workspacePriceBarcode(barcode);
  if (!/^\d{1,14}$/.test(key)) return null;
  const token = workspacePriceSession();
  const liveOrigin = import.meta.env?.VITE_RMH_LAN_ORIGIN;
  if (liveOrigin) {
    try {
      const { data } = (await supabase?.auth.getSession()) ?? {};
      const session = data?.session;
      const store = session?.user.app_metadata.rmh_store;
      if (session && typeof store === "string" && session.user.app_metadata.rmh_live_read === true) {
        const url = new URL("/products", liveOrigin);
        if (url.protocol !== "https:") return null;
        const response = await fetch(url, {
          method: "POST", cache: "no-store", redirect: "error", credentials: "omit",
          headers: { Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ mode: "barcode", query: barcode }),
          signal: AbortSignal.timeout(5000),
        });
        if (response.ok) {
          const data = await response.json();
          const current = (await supabase?.auth.getSession())?.data.session;
          const product = Array.isArray(data?.products) && data.products.find(
            (row: { barcode?: string }) => row?.barcode === barcode,
          );
          if (current?.user.id === session.user.id && data.store === store &&
              Number.isFinite(product?.price) && product.price >= 0) {
            return { amount: product.price, source: "catalog", at: Date.now(),
              name: typeof product.name === "string" ? product.name : undefined };
          }
        }
      }
    } catch { /* The catalog connector is only accessible on the store network. */ }
  }
  if (!token || workspacePriceSession() !== token) return null;
  const aliases = Array.from({ length: 15 - key.length }, (_, i) => key.padStart(key.length + i, "0"));
  const query = new URLSearchParams({
    select: "fecha,cod,precio_despues,descripcion",
    cod: `in.(${aliases.join(",")})`,
    fecha: `lte.${workspacePriceDate()}`,
    order: "fecha.desc",
    limit: "100",
  });
  const rows = await requestWorkspaceTable<WorkspacePriceRecord[]>("precio_cambios", query, token).catch(() => null);
  if (workspacePriceSession() !== token || !Array.isArray(rows) || !rows.length) return null;
  const matching = rows.filter((row) => typeof row?.cod === "string" && workspacePriceBarcode(row.cod) === key);
  const newest = matching[0];
  if (!newest || !Number.isFinite(newest.precio_despues) || newest.precio_despues <= 0 ||
      (rows.length === 100 && newest.fecha === rows.at(-1)?.fecha) ||
      matching.some((row) => row.fecha === newest.fecha && row.precio_despues !== newest.precio_despues)) {
    return null;
  }
  return { amount: newest.precio_despues, source: "workspace", at: Date.now(),
    name: typeof newest.descripcion === "string" ? newest.descripcion : undefined };
}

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

  await authorizeWorkspaceRead(token, "precio_cambios", query.get("select"));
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
  const amounts = new Map<string, number>();
  for (const [code, change] of changes) {
    if (Number.isFinite(change.precio_antes) && Number.isFinite(change.precio_despues) &&
        change.precio_despues > 0 && change.precio_despues !== change.precio_antes) {
      amounts.set(code, change.precio_despues);
    }
  }
  return applyConsumerPrices(amounts, sessionIsCurrent);
}

export async function applyConsumerPrices(
  amounts: Map<string, number>,
  sessionIsCurrent?: () => boolean,
) {
  if (!amounts.size) return new Map<string, number>();
  const db = getDb();
  return db.transaction("rw", db.catalog, db.products, db.history, async () => {
    const ensureCurrentSession = () => {
      if (sessionIsCurrent && !sessionIsCurrent()) throw new Error("Volvé a conectar Workspace.");
    };
    ensureCurrentSession();
    const updated = new Map<string, number>();
    const byBarcode = <T extends { barcode: string }>(rows: T[]) => {
      const groups = new Map<string, T[]>();
      for (const row of rows) {
        const key = workspacePriceBarcode(row.barcode);
        if (!amounts.has(key)) continue;
        const group = groups.get(key) ?? [];
        group.push(row);
        groups.set(key, group);
      }
      return groups;
    };
    const catalog = byBarcode(await db.catalog.toArray());
    const products = byBarcode(await db.products.toArray());
    for (const [key, priceC] of amounts) {
      let changed = false;
      for (const entry of catalog.get(key) ?? []) {
        if (entry.priceC === priceC && entry.workspacePrice) continue;
        if (entry.priceC !== priceC) changed = true;
        await db.catalog.update(entry.barcode, { priceC, workspacePrice: true });
      }
      for (const lot of products.get(key) ?? []) {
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

function promotionPayload(data: unknown, username: string) {
  const storeNumber = /^PM(\d{1,4})$/i.exec(username.trim())?.[1];
  const storeCode = (value: unknown) => typeof value === "string" ?
    /^(?:(?:AMPM|PM|A)[\s-]*)?(\d{1,4})$/i.exec(value.trim())?.[1] : undefined;
  if (!storeNumber || !data || typeof data !== "object") return null;
  const payload = data as Record<string,unknown>;
  if (!Array.isArray(payload.ofertas) || !Array.isArray(payload.qd)) return null;
  const permitted = (row: Record<string,unknown>) => {
    const restriction = row.tiendas ?? row.tienda ?? row.codigo_tienda ?? row.store_code;
    if (restriction == null || restriction === "") return true; // Catalogue-wide offer.
    const list = Array.isArray(restriction) ? restriction : [restriction];
    return list.some((entry) => storeCode(entry) === storeNumber);
  };
  const project = (rows: unknown[], expired = false) => rows.flatMap((row) => {
    if (!row || typeof row !== "object") return [];
    const r = row as Record<string,unknown>;
    if (!permitted(r) || typeof r.cod !== "string" || typeof r.hasta !== "string") return [];
    if (expired) return [{cod:r.cod,hasta:r.hasta}];
    if (typeof r.desde !== "string" || typeof r.precio !== "number") return [];
    return [{
      cod:r.cod, hasta:r.hasta, desde:r.desde, precio:r.precio,
      desc:typeof r.desc === "string" ? r.desc.slice(0,240) : "",
      ...(typeof r.cat === "string" && {cat:r.cat.slice(0,100)}),
      ...(typeof r.oferta === "number" && {oferta:r.oferta}),
      ...(typeof r.precio_unid_promo === "number" && {precio_unid_promo:r.precio_unid_promo}),
      ...(typeof r.lleva === "number" && {lleva:r.lleva}),
    }];
  });
  return {ofertas:project(payload.ofertas),qd:project(payload.qd),
    vencidas:project(Array.isArray(payload.vencidas) ? payload.vencidas : [],true)};
}

async function readWorkspaceRpc(
  token: string,
  action: "pagina_datos_ver" | "quejas_listar",
  data: Record<string, string | number>,
): Promise<unknown> {
  const { account, permission } = await currentWorkspaceAccount(token);
  if (permission === "employee" &&
      (action !== "pagina_datos_ver" || data.p_pagina !== "promociones" || Object.keys(data).length !== 1))
    throw new Error("Esta consulta no está habilitada para tu cuenta de Vigía.");
  const response = await fetch(`${api}/rpc/${action}`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json", "x-sesion": token },
    body: JSON.stringify(data),
    cache: "no-store",
    signal: AbortSignal.timeout(5000),
  });
  if (response.status === 401 || (response.status === 403 && permission !== "employee")) disconnectWorkspacePrices(token);
  if (!response.ok || workspacePriceSession() !== token) throw new Error("No se pudo completar la consulta a Workspace.");
  const result: unknown = await response.json();
  if (workspacePriceSession() !== token) throw new Error("La sesión de Workspace cambió.");
  return permission === "employee" ? promotionPayload(result,account.username ?? "") : result;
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
  await authorizeWorkspaceRead(token, "checklist");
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
  if (mode === "administrator") await authorizeWorkspaceRead(token, table, query.get("select"), Boolean(rows));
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

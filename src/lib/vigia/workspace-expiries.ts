import { format, getISOWeek, getISOWeekYear } from "date-fns";
import { parseDate } from "./dates";
import type { Product } from "./types";
import {
  authenticateWorkspace,
  requestWorkspaceTable,
  workspacePriceBarcode,
} from "./workspace-prices";
import { workspacePriceSession } from "./workspace-session";

export type WorkspaceAgent = { id: string; nombre: string; turno: string | null };
type Store = { id: string; nombre: string };
type CatalogRow = { id: string; codigo: string };
type ExpiryRecord = {
  producto_id: string;
  fecha_vencimiento: string;
  tipo: "vencido" | "proximo";
};
type UploadRow = ExpiryRecord & {
  tienda_id: string;
  agente_id: string;
  semana: string;
  cantidad: number;
  agregado_por_gerente?: true;
};

const adminStoreCode = "AMPM74";

export type WorkspaceExpiryAgentSession = {
  token: string;
  storeCode: string;
};

export async function connectExpiryAgent(username: string, password: string) {
  const login = await authenticateWorkspace(username, password);
  if (login.role !== "turno_pm") {
    throw new Error("Usá la cuenta de turno PM que abre el Semáforo de Agentes.");
  }
  // The Workspace agent view derives the store from the authenticated account.
  const storeCode = login.username
    .trim()
    .toUpperCase()
    .replace(/^PM(?=\d)/, "AMPM");
  if (!/^AMPM\d+$/.test(storeCode)) {
    throw new Error("Workspace no identificó la tienda de esta cuenta de agente.");
  }
  return { token: login.token, storeCode };
}

function session() {
  const token = workspacePriceSession();
  if (!token) throw new Error("Conectá tu cuenta de Workspace.");
  return token;
}

async function getDestination(token: string, agentSession?: WorkspaceExpiryAgentSession) {
  const storeCode = agentSession?.storeCode ?? adminStoreCode;
  const mode = agentSession ? "agent" : "administrator";
  const stores = await requestWorkspaceTable<Store[]>(
    "tiendas",
    new URLSearchParams({
      select: "id,nombre",
      codigo: `ilike.${storeCode}`,
    }),
    token,
    undefined,
    mode,
  );
  if (stores.length !== 1) throw new Error(`No pudimos localizar la tienda ${storeCode}.`);
  const store = stores[0];
  const agents = await requestWorkspaceTable<WorkspaceAgent[]>(
    "semaforo_agentes",
    new URLSearchParams({
      select: "id,nombre,turno",
      tienda_id: `eq.${store.id}`,
      activo: "eq.true",
      order: "nombre.asc",
    }),
    token,
    undefined,
    mode,
  );
  return { store, agents, storeCode };
}

export function listExpiryDestination(agentSession?: WorkspaceExpiryAgentSession) {
  return getDestination(agentSession?.token ?? session(), agentSession);
}

function lookupCodes(code: string) {
  if (!/^\d+$/.test(code)) return [code];
  const normalized = workspacePriceBarcode(code);
  return Array.from({ length: Math.max(1, 14 - normalized.length + 1) }, (_, index) =>
    normalized.padStart(normalized.length + index, "0"),
  );
}

async function resolveCatalog(codes: string[], token: string, mode: "agent" | "administrator") {
  const variants = [...new Set(codes.flatMap(lookupCodes))];
  const resolved = new Map<string, CatalogRow>();
  for (let i = 0; i < variants.length; i += 80) {
    const products = await requestWorkspaceTable<CatalogRow[]>(
      "semaforo_productos",
      new URLSearchParams({
        select: "id,codigo",
        codigo: `in.(${variants.slice(i, i + 80).join(",")})`,
        ...(mode === "agent" && { activo: "eq.true" }),
      }),
      token,
      undefined,
      mode,
    );
    for (const product of products) resolved.set(product.codigo, product);
  }
  return (code: string) => {
    const exact = resolved.get(code);
    if (exact) return exact;
    const matching = lookupCodes(code).flatMap((key) => resolved.get(key) ?? []);
    return matching.length === 1 ? matching[0] : undefined;
  };
}

const recordKey = (row: ExpiryRecord) => `${row.producto_id}:${row.fecha_vencimiento}:${row.tipo}`;

async function submit(
  products: Product[],
  agentId: string,
  token: string,
  agentSession?: WorkspaceExpiryAgentSession,
) {
  const mode = agentSession ? "agent" : "administrator";
  const { store, agents, storeCode } = await getDestination(token, agentSession);
  if (!agents.some((agent) => agent.id === agentId))
    throw new Error(`Elegí un agente activo de ${storeCode}.`);

  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "America/Managua" });
  const localDate = parseDate(today)!;
  const year = localDate.getFullYear();
  const week = `${getISOWeekYear(localDate)}-W${String(getISOWeek(localDate)).padStart(2, "0")}`;
  const issues: string[] = [];
  const valid = products.flatMap((product) => {
    const code = product.barcode.replace(/\s/g, "");
    const date = parseDate(product.expiresAt);
    const expiry = date ? format(date, "yyyy-MM-dd") : "";
    const days = (Date.parse(expiry) - Date.parse(today)) / 86_400_000;
    if (
      !/^[A-Za-z0-9]{1,30}$/.test(code) ||
      !date ||
      date.getFullYear() < year - 1 ||
      days > 365 ||
      !Number.isInteger(product.quantity) ||
      product.quantity < 1 ||
      product.quantity > 200
    ) {
      issues.push(`${product.name}: revisá código, fecha o cantidad.`);
      return [];
    }
    return [{ product, code, expiry }];
  });
  if (!valid.length) return { sent: 0, existing: 0, issues };

  const resolve = await resolveCatalog(
    valid.map(({ code }) => code),
    token,
    mode,
  );
  const grouped = new Map<string, { row: UploadRow; name: string; count: number }>();
  for (const { product, code, expiry } of valid) {
    const match = resolve(code);
    if (!match) {
      issues.push(`${product.name} (${code}): código sin coincidencia única en Workspace.`);
      continue;
    }
    const row: UploadRow = {
      producto_id: match.id,
      fecha_vencimiento: expiry,
      tipo: expiry < today ? "vencido" : "proximo",
      tienda_id: store.id,
      agente_id: agentId,
      semana: week,
      cantidad: product.quantity,
      ...(!agentSession && { agregado_por_gerente: true as const }),
    };
    const key = recordKey(row);
    const group = grouped.get(key);
    if (group) {
      group.row.cantidad += row.cantidad;
      group.count++;
    } else grouped.set(key, { row, name: product.name, count: 1 });
  }

  const existing = new Map<string, number>();
  for (let offset = 0; grouped.size > 0; offset += 500) {
    const page = await requestWorkspaceTable<(ExpiryRecord & { cantidad: number })[]>(
      "semaforo_registros_productos",
      new URLSearchParams({
        select: "producto_id,fecha_vencimiento,tipo,cantidad",
        tienda_id: `eq.${store.id}`,
        ...(mode === "administrator" && { agente_id: `eq.${agentId}` }),
        semana: `eq.${week}`,
        order: "id.asc",
        offset: String(offset),
        limit: "500",
      }),
      token,
      undefined,
      mode,
    );
    for (const row of page) {
      const key = mode === "agent" ? `${recordKey(row)}:${row.cantidad}` : recordKey(row);
      const amount = Number(row.cantidad);
      existing.set(key, mode === "agent" ? amount : (existing.get(key) ?? 0) + amount);
    }
    if (page.length < 500) break;
  }

  let alreadySent = 0;
  const rows: UploadRow[] = [];
  for (const [key, { row, name, count }] of grouped) {
    const prior = existing.get(mode === "agent" ? `${key}:${row.cantidad}` : key);
    if (prior !== undefined) {
      alreadySent += count;
      if (prior !== row.cantidad)
        issues.push(
          `${name}: ya figura con ${prior} unidades para esa fecha. Revisá la diferencia en Workspace.`,
        );
    } else if (row.cantidad > 200) {
      issues.push(`${name}: la cantidad agrupada supera el máximo de 200 de Workspace.`);
    } else rows.push(row);
  }
  if (rows.length) {
    try {
      await requestWorkspaceTable(
        "semaforo_registros_productos",
        new URLSearchParams(),
        token,
        rows,
        mode,
      );
    } catch (error) {
      if (error instanceof Error && ["TimeoutError", "TypeError"].includes(error.name)) {
        throw new Error(
          "Workspace no confirmó el envío. Si reintentás, Vigía revisará qué quedó registrado.",
        );
      }
      throw error;
    }
  }
  return { sent: rows.length, existing: alreadySent, issues };
}

export function uploadWorkspaceExpiries(
  products: Product[],
  agentId: string,
  agentSession?: WorkspaceExpiryAgentSession,
) {
  const token = agentSession?.token ?? session();
  const run = () => submit(products, agentId, token, agentSession);
  return navigator.locks ? navigator.locks.request("vigia-workspace-expiries", run) : run();
}

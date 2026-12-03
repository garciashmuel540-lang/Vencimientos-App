import { format, getISOWeek, getISOWeekYear, startOfISOWeek } from "date-fns";
import { parseDate } from "../dates";
import {
  readWorkspaceComplaintCounts,
  readWorkspacePriceHistory,
  readWorkspacePromotionsPage,
  requestWorkspaceTable,
} from "../workspace-prices";
import { workspacePriceSession } from "../workspace-session";
import { normalize, relevance } from "./context";

export type WorkspaceTopic =
  | "general"
  | "pizarra"
  | "chat"
  | "precios"
  | "promos"
  | "checklist"
  | "inventario"
  | "semaforo"
  | "food-service"
  | "quejas"
  | "comprobantes"
  | "planimetria";

const topics: [WorkspaceTopic, RegExp][] = [
  ["quejas", /\b(quejas?|reclamos?)\b/],
  ["comprobantes", /\b(comprobantes?|devoluciones?|cxc|pagare)\b/],
  ["planimetria", /\b(planimetria|gondolas?|mapa)\b/],
  ["pizarra", /\b(pizarra|avisos?|comunicados?)\b/],
  ["chat", /\b(chat|mensajes?|conversacion)\b/],
  ["promos", /\b(promos?|promociones?|ofertas?)\b/],
  ["precios", /\b(precios?|subidas?|rebajas?)\b/],
  ["semaforo", /\b(semaforo|agentes|cumplimiento)\b/],
  ["checklist", /\b(checklist|tareas|actividades|pendientes)\b/],
  ["food-service", /\b(food service|hot dog)\b/],
  ["inventario", /\b(inventario|categorias)\b/],
];

export function workspaceChatScope(
  question: string,
  previous?: WorkspaceTopic,
): WorkspaceTopic | null {
  const text = normalize(question);
  const explicitlyWorkspace = /\b(workspace|semaforo|pizarra)\b/.test(text);
  const followUp =
    Boolean(previous) && /^(y\b|tambien\b|mostrame\b|que dice\b|dame mas\b)/.test(text);
  if (!explicitlyWorkspace && !followUp) return null;
  return (
    topics.find(([, pattern]) => pattern.test(text))?.[0] ??
    (followUp && !explicitlyWorkspace ? (previous ?? "general") : "general")
  );
}

function excerpt(value: unknown, max = 220) {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, max) : "";
}

function chooseRows<T>(rows: T[], question: string, fields: (row: T) => string[]) {
  const search = normalize(question)
    .split(/[^a-z0-9]+/)
    .filter(
      (word) =>
        word.length >= 3 &&
        !/^(workspace|estado|muestra|muestrame|ultimos?|hoy|dice|que|del|las|los)$/.test(word),
    );
  return rows
    .map((row) => ({ row, score: relevance(search, ...fields(row)) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 6)
    .map(({ row }) => row);
}

type Store = { id: string; zona_id: string | null; nombre: string; formato_tienda: string | null };
type Offer = { cod?: string; desc?: string; desde?: string; hasta?: string; lleva?: number };

export async function answerWorkspaceChat(topic: WorkspaceTopic, question: string) {
  const activeToken = workspacePriceSession();
  if (!activeToken)
    return "Conectá tu cuenta desde Workspace → Cambios de precio y volvé a preguntarme. Las consultas de Sôm son de solo lectura.";
  const token: string = activeToken;
  const read = <T>(table: string, query: Record<string, string>) =>
    requestWorkspaceTable<T[]>(table, new URLSearchParams(query), token);

  const stores = await read<Store>("tiendas", {
    select: "id,zona_id,nombre,formato_tienda",
    codigo: "ilike.AMPM74",
  });
  if (stores.length !== 1) return "Workspace no devolvió acceso a la tienda AMPM74.";
  const store = stores[0];
  const timestamp = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Managua",
    dateStyle: "short",
    timeStyle: "medium",
  }).format(new Date());
  const today = timestamp.slice(0, 10);
  const date = parseDate(today)!;
  const weekStart = format(startOfISOWeek(date), "yyyy-MM-dd");
  const week = `${getISOWeekYear(date)}-W${String(getISOWeek(date)).padStart(2, "0")}`;
  const storeFilter = `eq.${store.id}`;
  const zoneFilter = store.zona_id ? `eq.${store.zona_id}` : null;

  async function show(section: Exclude<WorkspaceTopic, "general">): Promise<string> {
    switch (section) {
      case "pizarra":
      case "chat": {
        const isChat = section === "chat";
        const field = isChat ? "mensaje" : "texto";
        const table = isChat ? "chat_mensajes" : "pizarra";
        const label = isChat ? "Chat" : "Pizarra";
        type Entry = { texto?: string; mensaje?: string; created_at: string };
        const query = {
          select: `${field},created_at`,
          order: "created_at.desc",
          limit: "30",
          ...(!isChat && { activa: "eq.true" }),
        };
        const [storeRows, zoneRows] = await Promise.all([
          read<Entry>(table, { ...query, tienda_id: storeFilter }),
          zoneFilter ? read<Entry>(table, { ...query, zona_id: zoneFilter }) : Promise.resolve([]),
        ]);
        const entries = new Map(
          [...storeRows, ...zoneRows].map((row) => [`${row.created_at}:${row[field]}`, row]),
        );
        const ordered = [...entries.values()].sort((a, b) =>
          b.created_at.localeCompare(a.created_at),
        );
        const picked = chooseRows(ordered, question, (entry) => [excerpt(entry[field])]);
        return picked.length
          ? `${label} · entradas recientes\n${picked
              .map((row) => `• ${row.created_at.slice(0, 10)} · ${excerpt(row[field])}`)
              .join("\n")}`
          : `${label}: sin entradas visibles.`;
      }
      case "precios": {
        const rows = await readWorkspacePriceHistory();
        const picked = chooseRows(rows, question, (row) => [
          row.descripcion ?? "",
          row.cod,
          row.proveedor ?? "",
        ]);
        return picked.length
          ? `Cambios de precio (últimos 7 días) · ${rows.length} registros\n${picked
              .map(
                (row) =>
                  `• ${excerpt(row.descripcion) || row.cod}: C$ ${row.precio_antes} → C$ ${row.precio_despues} (${row.fecha})`,
              )
              .join("\n")}`
          : "Cambios de precio: sin registros recientes.";
      }
      case "promos": {
        const info = (await readWorkspacePromotionsPage(token)) as {
          ofertas?: Offer[];
          qd?: Offer[];
        } | null;
        if (!Array.isArray(info?.ofertas) || !Array.isArray(info.qd)) throw new Error();
        const now = timestamp.slice(0, 16);
        const active = [...info.ofertas, ...info.qd].filter(
          (row) => row?.desde && row?.hasta && row.desde <= now && row.hasta > now,
        );
        const picked = chooseRows(active, question, (row) => [excerpt(row.desc), excerpt(row.cod)]);
        return picked.length
          ? `Promos vigentes · ${active.length} ofertas o dinámicas por cantidad\n${picked
              .map(
                (row) =>
                  `• ${excerpt(row.desc) || excerpt(row.cod)}${row.lleva ? ` · al llevar ${row.lleva}` : ""} · hasta ${excerpt(row.hasta)}`,
              )
              .join("\n")}`
          : "Promos: sin ofertas vigentes en la consulta.";
      }
      case "checklist": {
        const [activity, exclusions, done] = await Promise.all([
          read<{ id: string; nombre: string }>("actividades", {
            select: "id,nombre",
            activa: "eq.true",
            tipo: "eq.diaria",
            ...(store.zona_id && { or: `(zona_id.is.null,zona_id.eq.${store.zona_id})` }),
          }),
          read<{ actividad_id: string }>("checklist_exclusiones", {
            select: "actividad_id",
            tienda_id: storeFilter,
          }),
          read<{ actividad_id: string }>("checklist_registros", {
            select: "actividad_id",
            tienda_id: storeFilter,
            semana_inicio: `eq.${weekStart}`,
            dia_semana: `eq.${(date.getDay() + 6) % 7}`,
            completado: "eq.true",
          }),
        ]);
        const excluded = new Set(exclusions.map((row) => row.actividad_id));
        const completed = new Set(done.map((row) => row.actividad_id));
        const applicable = activity.filter((row) => !excluded.has(row.id));
        const pending = applicable.filter((row) => !completed.has(row.id));
        const sample = pending
          .slice(0, 6)
          .map((row) => excerpt(row.nombre))
          .join(", ");
        return `Checklist de hoy: ${applicable.length - pending.length}/${applicable.length} actividades completas.${sample ? ` Pendientes: ${sample}.` : ""}`;
      }
      case "inventario": {
        const rows = await read<{ completado: boolean }>("inventario_registros", {
          select: "completado",
          tienda_id: storeFilter,
          semana_inicio: `eq.${weekStart}`,
          limit: "500",
        });
        return `Inventario semanal: ${rows.filter((row) => row.completado).length} de ${rows.length} registros visibles completados.`;
      }
      case "food-service": {
        const rows = await read<{ id: string }>("fs_registros", {
          select: "id",
          tienda_id: storeFilter,
          semana: `eq.${week}`,
          limit: "500",
        });
        return `Food Service: ${rows.length} registros de inventario visibles esta semana.`;
      }
      case "quejas": {
        const counts = await readWorkspaceComplaintCounts(token, "AMPM74");
        return `Quejas de AMPM74 (últimos 60 días): ${counts.open} abiertas, ${counts.total} visibles.`;
      }
      case "comprobantes": {
        const query = {
          select: "id",
          tienda_id: storeFilter,
          created_at: `gte.${weekStart}`,
          limit: "500",
        };
        const [returns, receivables] = await Promise.all([
          read<{ id: string }>("comprobantes_devoluciones", query),
          read<{ id: string }>("comprobantes_cxc", query),
        ]);
        return `Comprobantes de esta semana: ${returns.length} devoluciones y ${receivables.length} cuentas por cobrar visibles.`;
      }
      case "planimetria": {
        const query = {
          formato: `eq.${store.formato_tienda || "planimetria"}`,
          order: "orden.asc",
          limit: "100",
        };
        const [common, specific] = await Promise.all([
          read<{ nombre: string }>("planimetria_areas", {
            ...query,
            select: "nombre",
            es_comun: "eq.true",
          }),
          read<{ nombre: string }>("planimetria_areas", {
            ...query,
            select: "nombre,planimetria_area_tiendas!inner(tienda_id)",
            es_comun: "eq.false",
            "planimetria_area_tiendas.tienda_id": storeFilter,
          }),
        ]);
        const names = [...common, ...specific];
        const picked = chooseRows(names, question, (row) => [excerpt(row.nombre)]);
        return `Planimetría: ${names.length} áreas visibles.${picked.length ? ` ${picked.map((row) => excerpt(row.nombre)).join(", ")}.` : ""}`;
      }
      case "semaforo": {
        const [agents, records] = await Promise.all([
          read<{ id: string }>("semaforo_agentes", {
            select: "id",
            tienda_id: storeFilter,
            activo: "eq.true",
          }),
          read<{ tipo: string }>("semaforo_registros_productos", {
            select: "tipo",
            tienda_id: storeFilter,
            semana: `eq.${week}`,
            limit: "500",
          }),
        ]);
        return `Semáforo: ${agents.length} agentes activos, ${records.filter((row) => row.tipo === "vencido").length} registros de vencidos y ${records.filter((row) => row.tipo === "proximo").length} de próximos a vencer esta semana.`;
      }
    }
  }

  const sections: Exclude<WorkspaceTopic, "general">[] =
    topic === "general"
      ? ["pizarra", "checklist", "inventario", "food-service", "semaforo", "precios", "promos"]
      : [topic];
  const results = await Promise.allSettled(sections.map(show));
  if (workspacePriceSession() !== token)
    return "La sesión de Workspace cambió. Volvé a conectarte para consultar.";
  const bodies = results.map((result, index) =>
    result.status === "fulfilled"
      ? result.value
      : `${sections[index]}: Workspace no devolvió los datos de esta consulta.`,
  );
  return [`Workspace · ${store.nombre} · ${today}`, ...bodies].join("\n\n");
}

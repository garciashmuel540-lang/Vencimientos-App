import { addDays, format, getISOWeek, getISOWeekYear, startOfISOWeek } from "date-fns";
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
  ["semaforo", /\b(semaforos?|agentes|cumplimiento)\b/],
  ["food-service", /\b(food service|hot dog)\b/],
  ["inventario", /\b(inventarios?|categorias)\b/],
  ["checklist", /\b(checklist|tareas|actividades|pendientes)\b/],
];

export function workspaceChatScope(
  question: string,
  previous?: WorkspaceTopic,
): WorkspaceTopic | null {
  const text = normalize(question);
  const explicitlyWorkspace = /\b(workspace|semaforos?|pizarra)\b/.test(text);
  const followUp =
    Boolean(previous) &&
    (/^(y\b|tambien\b|mostrame\b|que dice\b|dame mas\b|mas detalles\b|en detalle\b)/.test(text) ||
      (previous === "semaforo" && /\b(negros?|quienes|en cero|0%)\b/.test(text)) ||
      (previous === "inventario" && /\b(faltan|pendientes|atrasad[oa]s)\b/.test(text)));
  if (!explicitlyWorkspace && !followUp) return null;
  return (
    topics.find(([, pattern]) => pattern.test(text))?.[0] ??
    (followUp && !explicitlyWorkspace ? (previous ?? "general") : "general")
  );
}

function excerpt(value: unknown, max = 220) {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, max) : "";
}

function noticeExcerpt(value: unknown, limit: number) {
  if (typeof value !== "string") return "";
  const text = value
    .replace(/[^\S\r\n]+(?=[•▪]\s)/g, "\n")
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/[^\S\n]+/g, " "))
    .filter(Boolean)
    .join("\n");
  if (text.length <= limit) return text;
  const prefix = text.slice(0, limit);
  const sentence = [...prefix.matchAll(/[.!?](?=\s|$)/g)].at(-1)?.index;
  const cut = sentence !== undefined && sentence >= limit / 2
    ? sentence + 1
    : Math.max(prefix.lastIndexOf(" "), prefix.lastIndexOf("\n"));
  return `${prefix.slice(0, cut > 0 ? cut : limit).trimEnd()}…`;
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

export async function* streamWorkspaceChat(topic: WorkspaceTopic, question: string) {
  const activeToken = workspacePriceSession();
  if (!activeToken) {
    yield "Conectá tu cuenta desde Workspace → Cambios de precio y volvé a preguntarme. Las consultas de Sôm son de solo lectura.";
    return;
  }
  const token: string = activeToken;
  const read = <T>(table: string, query: Record<string, string>) =>
    requestWorkspaceTable<T[]>(table, new URLSearchParams(query), token);

  const stores = await read<Store>("tiendas", {
    select: "id,zona_id,nombre,formato_tienda",
    codigo: "ilike.AMPM74",
  });
  if (stores.length !== 1) {
    yield "Workspace no devolvió acceso a la tienda AMPM74.";
    return;
  }
  const store = stores[0];
  const timestamp = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Managua",
    dateStyle: "short",
    timeStyle: "medium",
  }).format(new Date());
  const today = timestamp.slice(0, 10);
  const date = parseDate(today)!;
  const monday = startOfISOWeek(date);
  const weekStart = format(monday, "yyyy-MM-dd");
  const weekEnd = format(addDays(monday, 6), "yyyy-MM-dd");
  const weekday = Math.min((date.getDay() + 6) % 7, 5);
  const wording = normalize(question);
  const detailed = /\b(detalles?|complet[oa]s?|tod[oa]s?|mas avisos|mas mensajes|dame mas)\b/.test(wording);
  const complete = /\bcomplet[oa]s?\b/.test(wording);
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
        type Entry = { texto?: string; mensaje?: string; created_at: string; nombre?: string };
        const query = {
          select: `${field},created_at${isChat ? ",nombre" : ""}`,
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
        const day = /\bayer\b/.test(wording)
          ? format(addDays(date, -1), "yyyy-MM-dd")
          : /\bhoy\b/.test(wording)
            ? today
            : null;
        const textEntries = ordered.filter(
          (row) =>
            /[\p{L}\p{N}]/u.test(excerpt(row[field])) &&
            (!day ||
              new Date(row.created_at).toLocaleDateString("sv-SE", {
                timeZone: "America/Managua",
              }) === day),
        );
        const picked = (/\b(ultim[oa]s?|recientes?)\b/.test(wording)
          ? textEntries
          : chooseRows(textEntries, question, (entry) => [
              excerpt(entry[field]),
              entry.nombre ?? "",
            ])).slice(0, detailed ? 6 : 2);
        return picked.length
          ? `${label}${day ? ` · ${day}` : ""}\n\n${picked
              .map((row) => {
                const when = new Date(row.created_at).toLocaleString("es-NI", {
                  timeZone: "America/Managua",
                  day: "numeric",
                  month: "short",
                  hour: "2-digit",
                  minute: "2-digit",
                });
                const author = excerpt(row.nombre, 70);
                return `• ${when}${author ? ` · ${author}` : ""}\n${noticeExcerpt(row[field], complete ? Infinity : detailed ? 650 : 180)}`;
              })
              .join("\n\n")}`
          : `${label}: sin mensajes con texto${day ? ` el ${day}` : " en las entradas recientes"}.`;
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
        const [categories, rows] = await Promise.all([
          read<{ id: string; nombre: string; dia_semana: number }>("inventario_categorias", {
            select: "id,nombre,dia_semana",
            activa: "eq.true",
            order: "dia_semana.asc,orden.asc",
          }),
          read<{ categoria_id: string; completado: boolean }>("inventario_registros", {
            select: "categoria_id,completado",
            tienda_id: storeFilter,
            semana_inicio: `eq.${weekStart}`,
            order: "id.asc",
            limit: "500",
          }),
        ]);
        if (!categories.length)
          return "Workspace no devolvió categorías de inventario programadas.";
        const completed = new Map(rows.map((row) => [row.categoria_id, row.completado]));
        const due = categories.filter((category) => category.dia_semana <= weekday);
        const todayCategories = due.filter((category) => category.dia_semana === weekday);
        const todayPending = todayCategories.filter((category) => !completed.get(category.id));
        const overdue = due.filter(
          (category) => category.dia_semana < weekday && !completed.get(category.id),
        );
        const dayNames = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
        const formatList = (items: typeof due) =>
          items.map((item) => excerpt(item.nombre)).join(", ");
        const summary = [
          `Inventario hasta hoy: ${due.length - todayPending.length - overdue.length} de ${due.length} categorías programadas completas.`,
          todayCategories.length
            ? `Hoy te faltan ${todayPending.length} de ${todayCategories.length}${todayPending.length ? `: ${formatList(todayPending)}` : ""}.`
            : "Hoy no hay categorías programadas.",
          overdue.length
            ? `Atrasadas (${overdue.length}): ${overdue.map((row) => `${excerpt(row.nombre)} (${dayNames[row.dia_semana] ?? "día anterior"})`).join(", ")}.`
            : "Sin categorías atrasadas.",
        ];
        if (/\b(semana|semanal|proxim[oa]s?)\b/.test(wording)) {
          const future = categories.filter(
            (row) => row.dia_semana > weekday && !completed.get(row.id),
          );
          if (future.length)
            summary.push(`Programadas para después (${future.length}): ${formatList(future)}.`);
        }
        return summary.join("\n");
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
        const scoped = { tienda_id: storeFilter, semana: `eq.${week}`, limit: "1000" };
        const [agents, records, followUps, shelves, exemptions] = await Promise.all([
          read<{ id: string; nombre: string; turno: string }>("semaforo_agentes", {
            select: "id,nombre,turno",
            tienda_id: storeFilter,
            activo: "eq.true",
            order: "nombre.asc",
          }),
          read<{ tipo: string; agente_id: string }>("semaforo_registros_productos", {
            ...scoped,
            select: "tipo,agente_id",
          }),
          read<{ agente_id: string }>("semaforo_seguimiento", { ...scoped, select: "agente_id" }),
          read<{ agente_id: string; actividad: string }>("semaforo_registros_gondola", {
            ...scoped,
            select: "agente_id,actividad",
          }),
          read<{ agente_id: string }>("semaforo_exenciones", {
            select: "agente_id",
            tienda_id: storeFilter,
            desde: `lte.${weekEnd}`,
            or: `(hasta.is.null,hasta.gte.${weekStart})`,
          }),
        ]);
        const activities = new Map([
          ["productos", "Productos"],
          ["limpieza", "Limpieza"],
          ["preciado", "Preciado"],
          ["rotacion", "Rotación"],
          ["planimetria_promociones", "Planimetría"],
        ]);
        const excluded = new Set(exemptions.map((row) => row.agente_id));
        const done = new Map<string, Set<string>>();
        for (const row of [...records, ...followUps])
          done.set(row.agente_id, new Set(["productos"]));
        for (const row of shelves) {
          const completed = done.get(row.agente_id) ?? new Set();
          completed.add(row.actividad);
          done.set(row.agente_id, completed);
        }
        const status = agents
          .filter((agent) => !excluded.has(agent.id))
          .map((agent) => ({
            ...agent,
            progress: Math.min(done.get(agent.id)?.size ?? 0, 5) * 20,
            pending: [...activities]
              .filter(([key]) => !done.get(agent.id)?.has(key))
              .map(([, label]) => label),
          }));
        const average = status.length
          ? Math.round(status.reduce((sum, agent) => sum + agent.progress, 0) / status.length)
          : agents.length
            ? 100
            : 0;
        const empty = status.filter((agent) => agent.progress === 0);
        const doneCount = status.filter((agent) => agent.progress === 100).length;
        const excludedCount = agents.length - status.length;
        const formatAgent = (agent: (typeof status)[number]) =>
          `• ${excerpt(agent.nombre, 100)}${agent.turno ? ` · Turno ${excerpt(agent.turno)}` : ""}`;
        if (/\b(negros?|sin actividad|en cero|0\s*%)\b|\b0\s*%/.test(wording)) {
          return empty.length
            ? `Sí, hay ${empty.length} de ${status.length} agentes en 0% esta semana:\n${empty.map(formatAgent).join("\n")}${excludedCount ? `\n${excludedCount} agentes marcados «No contar».` : ""}`
            : `No hay agentes en 0% entre los ${status.length} que cuentan esta semana.`;
        }
        const summary = [
          `Semáforo de esta semana: ${average}% de cumplimiento. ${doneCount} al 100%, ${status.length - doneCount - empty.length} en progreso y ${empty.length} en 0%.`,
          `Agentes activos: ${agents.length}${excludedCount ? ` (${excludedCount} marcados «No contar»)` : ""}.`,
          `Productos reportados: ${records.filter((row) => row.tipo === "vencido").length} vencidos y ${records.filter((row) => row.tipo === "proximo").length} próximos a vencer.`,
        ];
        const ordered = status
          .filter((agent) => agent.progress < 100)
          .sort((a, b) => a.progress - b.progress);
        if (ordered.length && topic !== "general" && (detailed || /\b(quienes|agentes|pendientes|falta)\b/.test(wording))) {
          const picked = chooseRows(ordered, question, (agent) => [agent.nombre]);
          summary.push(
            "Pendientes por agente:",
            ...picked.map(
              (agent) =>
                `${formatAgent(agent)} · ${agent.progress}% · Falta: ${agent.pending.join(", ")}`,
            ),
          );
          if (ordered.length > picked.length)
            summary.push(
              `Se muestran ${picked.length} de ${ordered.length} agentes con pendientes.`,
            );
        }
        return summary.join("\n");
      }
    }
  }

  const sections: Exclude<WorkspaceTopic, "general">[] =
    topic === "general"
      ? ["pizarra", "checklist", "inventario", "food-service", "semaforo", "precios", "promos"]
      : [topic];
  yield `Workspace · ${store.nombre} · ${today}\n\n`;
  const results = sections.map((section) =>
    show(section).catch(() => `${section}: Workspace no devolvió los datos de esta consulta.`),
  );
  for (const result of results) {
    const body = await result;
    if (workspacePriceSession() !== token) {
      yield "La sesión de Workspace cambió. Volvé a conectarte para consultar.";
      return;
    }
    yield `${body}\n\n`;
  }
}

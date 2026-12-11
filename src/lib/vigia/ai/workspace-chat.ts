import { addDays, format, getISOWeek, getISOWeekYear, startOfISOWeek } from "date-fns";
import { z } from "zod";
import { parseDate } from "../dates";
import {
  readWorkspaceChecklistDay,
  readWorkspaceComplaintCounts,
  readWorkspacePriceHistory,
  readWorkspacePromotionsPage,
  requestWorkspaceTable,
} from "../workspace-prices";
import { workspaceStoreAccount, workspacePriceSession } from "../workspace-session";
import { answerWorkspaceHotDog, hotDogStoreCode, workspaceHotDogDay, workspaceHotDogReading } from "../workspace-hot-dog";
import { workspaceRecordId, type WorkspaceNotice } from "../workspace-notices";
import { normalize, relevance } from "./context";
import { workspaceEvidence, type WorkspaceCapture, type WorkspaceEvidence } from "./workspace-evidence";
import { workspaceRoutingHints } from "./workspace-routing";
import {
  hotDogBoardTargets, rankWorkspaceBoard, readWorkspaceBoard, workspaceBoardDetail,
  type WorkspaceBoardDetail, type WorkspaceBoardRow,
} from "../workspace-board";

type WorkspaceTopic =
  | "asistencia"
  | "pizarra"
  | "pizarra-hot-dog"
  | "chat"
  | "precios"
  | "promos"
  | "checklist"
  | "inventario"
  | "semaforo"
  | "semaforo-negro"
  | "hot-dog"
  | "food-service"
  | "quejas"
  | "comprobantes"
  | "planimetria";

export type WorkspaceScope = "overview" | "clarify" | WorkspaceTopic[];
type BlackChecklistDay = { date: string } | { message: string };

const checklist = /\bcheck[\s-]*list\b/;
const blackChecklist =
  /\b(?:semaforos?[\s-]+negros?|(?:productos?|articulos?|inventario|existencias?)\s+(?:(?:que\s+)?(?:estan|siguen)\s+)?en negro|inventario negativo)\b/;
const blackFollowUp =
  /^(?:y )?(?:hoy|ayer|anteayer|cual(?:es)?(?: son)?|(?:cuantos|que|cuales) (?:se corrigieron|siguen en negro)|(?:cuantos|que|cuales) (?:son )?(?:los )?nuevos)$/;

const attendanceTopic = /\b(?:asistencia|marcajes?|fichajes?|(?:marc(?:ar|o|aron|ado)|registr(?:ar|o|aron|ado))\s+(?:(?:su|la|una)\s+)?(?:entradas?|salidas?))\b/;
const attendanceFollowUp = /^(?:y |tambien )?(?:(?:a que hora|quienes|ayer|hoy|anteayer|\d{4}-\d{2}-\d{2})(?: (?:marcaron|entraron|salieron))?|(?:cuantas? |quienes |las |los )?(?:entradas?|salidas?)(?: (?:de )?(?:hoy|ayer|anteayer|\d{4}-\d{2}-\d{2}))?|(?:dame |mostrame |muestrame )?(?:nombres|los nombres|las horas|la lista|el detalle|mas detalles|todos los marcajes))$/;

const topics: [WorkspaceTopic, RegExp][] = [
  ["asistencia", attendanceTopic],
  ["quejas", /\b(quejas?|reclamos?)\b/],
  ["comprobantes", /\b(comprobantes?|devoluciones?|cxc|pagare)\b/],
  ["planimetria", /\b(planimetria|gondolas?|mapa)\b/],
  ["pizarra", /\bpizarra\b/],
  ["chat", /\bchat\b/],
  ["promos", /\b(promos?|promocion(?:es)?|ofertas?)\b/],
  ["precios", /\b(precios?|subidas?|rebajas?)\b/],
  ["semaforo", /\bsemaforos?\b/],
  ["semaforo-negro", blackChecklist],
  ["hot-dog", /\bhot[\s-]*dogs?\b/],
  ["food-service", /\bfood[\s-]*service\b/],
  ["inventario", /\binventarios?\b(?!\s+(?:de|del)\s+food service\b)/],
  ["checklist", /\b(check[\s-]*list|tareas)\b/],
];

const titles: Record<WorkspaceTopic, string> = {
  asistencia: "Asistencia",
  pizarra: "Pizarra",
  "pizarra-hot-dog": "Hot Dog · comunicado de Workspace",
  chat: "Chat",
  precios: "Cambios de precio",
  promos: "Promociones",
  checklist: "Checklist",
  inventario: "Inventario",
  semaforo: "Semáforo de agentes",
  "semaforo-negro": "Semáforo negro del Checklist",
  "hot-dog": "Plan Hot Dog",
  "food-service": "Food Service",
  quejas: "Quejas",
  comprobantes: "Comprobantes",
  planimetria: "Planimetría",
};
const overviewTopics: WorkspaceTopic[] = [
  "checklist",
  "semaforo-negro",
  "inventario",
  "semaforo",
  "pizarra",
  "food-service",
  "precios",
  "promos",
];

export function workspaceChatScope(
  question: string,
  previous?: WorkspaceScope,
): WorkspaceScope | null {
  const text = normalize(question)
    .replace(/[¿?¡!.,]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const asksBlackChecklist = blackChecklist.test(text);
  const otherTopics = text.replace(blackChecklist, (name) => " ".repeat(name.length));
  const hotDog = /\bhot[\s-]*dogs?\b/.test(text);
  const fromBoard = /\b(pizarra|comunicad[oa]s?|avisos?)\b/.test(text);
  const promoTarget = /\b(meta|cuota|objetivo|promos?|promocion(?:es)?)\b/.test(text);
  const storePromo = /\b(?:promos?|promocion(?:es)?|ofertas?|descuentos?)\b/.test(text) &&
    /\b(?:tienda\s+)?(?:ampm|pm|a)[\s-]*\d{1,4}\b/.test(text);
  const explicitPlan = /\b(precisio[n]|pronostico|proyeccion|plan hot[\s-]*dog|rmh|grill)\b/.test(text);
  if (hotDog && (fromBoard || (promoTarget && !explicitPlan))) {
    return explicitPlan && /\b(contra|versus|diferencia|compara|tambien)\b/.test(text)
      ? ["pizarra-hot-dog", "hot-dog"] : ["pizarra-hot-dog"];
  }
  if (storePromo && !hotDog) return ["promos"];
  if (Array.isArray(previous) && previous.some(topic => topic === "pizarra" || topic === "pizarra-hot-dog") &&
      /^(?:y )?(?:lee(?:me)? |mostra(?:me)? |desplega(?:me)? |dame |ver )?(?:el )?(?:aviso|comunicado|texto)(?: de la pizarra)?(?: entero| completo| en detalle)$/.test(text))
    return ["pizarra"];
  const hotDogInventory = hotDog && /\binventario\b/.test(text) && !/\b(plan|meta|pronostico|ventas?)\b/.test(text);
  const asksGeneralChecklist =
    /\b(y|tambien|ademas|junto con)\s+(?:el\s+)?check[\s-]*list\b|\bcheck[\s-]*list\s+(general|de actividades)\b/.test(
      text,
    );
  const explicitlyWorkspace =
    asksBlackChecklist || checklist.test(text) || attendanceTopic.test(text) || /\b(workspace|semaforos?|pizarra)\b/.test(text) ||
    (hotDog && /\b(meta|plan|pronostico|ventas?|vendieron|vender|esperan|esperad[ao]s?|grill)\b/.test(text));
  const mentioned = topics
    .flatMap(([topic, pattern]) => {
      if (topic === "checklist" && asksBlackChecklist && !asksGeneralChecklist) return [];
      const index = (topic === "semaforo-negro" ? text : otherTopics).search(pattern);
      return index < 0 ? [] : [{ topic, index }];
    })
    .sort((a, b) => a.index - b.index)
    .map(({ topic }) => topic)
    .filter((topic) => !hotDog || (topic !== "inventario" &&
      (hotDogInventory ? topic !== "hot-dog" : topic !== "food-service")));
  if (hotDogInventory && !mentioned.includes("food-service")) mentioned.push("food-service");
  if (Array.isArray(previous) && previous.length === 1 && previous[0] === "asistencia" &&
      attendanceFollowUp.test(text)) return ["asistencia"];
  if (previous && !explicitlyWorkspace) {
    const topicOnly = text.replace(/^(?:y |tambien |de(?:l)? |la |el |los |las )+/u, "");
    const shortTopic = topics.some(([, pattern]) => pattern.exec(topicOnly)?.[0] === topicOnly);
    if (shortTopic || (mentioned.length && /^(?:y |tambien )?(?:de(?:l)?|sobre)\b/.test(text)))
      return mentioned;
    const paraphrasedFollowUp =
      /^(?:y|tambien) (?:en |sobre |de(?:l)? |que |cuales? |el |la |los |las )*(?:descuentos?|anuncios?|mensajitos?|stock|existencias?|fichajes?|estantes?|recibos?|inconformidades?)(?: hay| de hoy| de ayer| de manana)?$/.test(text) &&
      workspaceRoutingHints(text).length > 0;
    if (!Array.isArray(previous) || previous.length !== 1)
      return paraphrasedFollowUp ? "clarify" : null;
    const [last] = previous;
    if (
      /^(?:y )?(?:mas detalles|en detalle|dame mas|(?:mostrame|muestrame) tod[oa]s|hoy)$/.test(
        text,
      ) ||
      (last === "semaforo" &&
        /^(?:y )?(?:quienes|(?:quienes (?:estan|quedaron) )?(?:negros?|en cero|(?:en )?0\s*%))$/.test(
          text,
        )) ||
      (last === "hot-dog" && (
        /^(?:y )?(?:hoy|manana|ayer|anteayer|ahora|(?:esta|la otra|la proxima|la pasada) semana|el (?:lunes|martes|miercoles|jueves|viernes|sabado|domingo)|(?:cuantos|cuanto) (?:se )?vendieron)(?: entonces)?$/.test(text) ||
        /^(?:y )?cuantos?\b.{0,30}\b(?:esperan|esperados|vender|vendieron)\b/.test(text)
      )) ||
      (last === "semaforo-negro" && blackFollowUp.test(text)) ||
      (last === "inventario" &&
        /^(?:(?:que|cuales) )?(?:estan )?(?:faltan|pendientes|atrasad[oa]s)$/.test(topicOnly))
    )
      return previous;
    return paraphrasedFollowUp ? "clarify" : null;
  }
  if (!explicitlyWorkspace) return null;
  if (mentioned.length) return mentioned;
  if (/\bcategorias\b/.test(text)) return ["inventario"];
  if (/\b(actividades|pendientes?)\b/.test(text)) return ["checklist"];
  if (/\b(agentes|cumplimiento)\b/.test(text)) return ["semaforo"];
  if (/\b(avisos?|comunicados?)\b/.test(text)) return ["pizarra"];
  if (/\b(mensajes?|conversacion)\b/.test(text)) return ["chat"];
  return /\b(resumen|panorama|estado general|novedades|como va|que hay)\b/.test(text)
    ? "overview"
    : "clarify";
}

function literal(value: string) {
  return value
    .replace(/[&<>]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[char]!)
    .replace(/[\\`*_\[\]~|#+.!()\-]/g, "\\$&");
}

const bulletList = (items: string[]) => items.map((item) => `- ${item}`).join("\n");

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
  const cut =
    sentence !== undefined && sentence >= limit / 2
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
const storeCode = "AMPM74";

function promoInstant(value: unknown) {
  if (typeof value !== "string") return NaN;
  const date = value.trim().replace(" ", "T");
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) return Date.parse(`${date}T00:00:00-06:00`);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?$/.test(date)) return NaN;
  return Date.parse(/(?:Z|[+-]\d{2}:\d{2})$/.test(date) ? date : `${date}-06:00`);
}


const managuaDate = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "America/Managua",
  dateStyle: "short",
});

export function workspaceBlackDay(
  question: string,
  previousDay?: string,
  now = new Date(),
): BlackChecklistDay {
  const wording = normalize(question)
    .replace(/[¿?¡!,]/g, "")
    .trim();
  const today = managuaDate.format(now);
  const date = parseDate(today)!;
  const explicitDay = wording.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0];
  if (explicitDay) {
    const parsed = parseDate(explicitDay);
    if (!parsed || format(parsed, "yyyy-MM-dd") !== explicitDay)
      return { message: "Esa fecha no es válida. ¿Qué día querés revisar?" };
    return explicitDay > today
      ? { message: "Todavía no hay medición del Semáforo negro para esa fecha." }
      : { date: explicitDay };
  }
  if (
    /\b(semana|semanal|mes|mensual|lunes|martes|miercoles|jueves|viernes|sabado|domingo)\b/.test(
      wording,
    )
  )
    return {
      message:
        "El Checklist muestra el Semáforo negro por día. ¿Querés ver hoy, ayer o una fecha específica?",
    };
  if (/\bmanana\b/.test(wording) && !/\b(?:de|en|por) la manana\b/.test(wording))
    return { message: "Todavía no hay medición de mañana en el Semáforo negro." };
  if (/\banteayer\b/.test(wording)) return { date: format(addDays(date, -2), "yyyy-MM-dd") };
  if (/\bayer\b/.test(wording)) return { date: format(addDays(date, -1), "yyyy-MM-dd") };
  if (previousDay && blackFollowUp.test(wording) && !/\bhoy\b/.test(wording))
    return { date: previousDay };
  return { date: today };
}

const blackReading = z.object({ n: z.number().int().nonnegative(), h: z.string().trim().min(1) });
const blackChecklistData = z.object({
  inicio: blackReading.nullish(),
  ultimo: blackReading.nullish(),
  cierre: blackReading.nullish(),
  corregidos: z.number().int().nonnegative().nullish(),
  nuevos: z.number().int().nonnegative().nullish(),
  items: z.unknown().optional(),
});
const negativeItem = z.tuple([
  z.union([z.string(), z.number()]),
  z.string(),
  z.number().negative(),
]);
const checklistDay = z.object({
  filas: z.array(z.object({ tienda: z.string(), tarea: z.string(), data: z.unknown().optional() })),
});
const blackHistoryDays = 7;

async function readBlackMeasurement(token: string, day: string, signal?: AbortSignal) {
  const { filas } = checklistDay.parse(
    await readWorkspaceChecklistDay(token, storeCode, day, signal),
  );
  const row = filas.find((entry) => entry.tienda === storeCode && entry.tarea === "semaforo");
  if (row?.data == null) return null;
  const measurement = blackChecklistData.parse(row.data);
  const current = measurement.cierre ?? measurement.ultimo ?? measurement.inicio;
  return current ? { ...measurement, current, day } : null;
}

async function showBlackChecklist(
  token: string,
  day: string,
  today: string,
  wording: string,
  detailed: boolean,
  overview: boolean,
  signal?: AbortSignal,
  onConfirmed?: () => void,
) {
  let measurement = await readBlackMeasurement(token, day, signal);
  const noReading = `Workspace todavía no muestra una medición de RMH para el ${day}.`;
  if (!measurement) {
    if (day !== today) return noReading;
    const date = parseDate(today)!;
    try {
      for (let offset = 1; offset <= blackHistoryDays && !measurement; offset++) {
        const previousDay = format(addDays(date, -offset), "yyyy-MM-dd");
        measurement = await readBlackMeasurement(token, previousDay, signal);
      }
    } catch (error) {
      if (signal?.aborted) throw error;
      return `${noReading} No pude consultar las lecturas anteriores en Workspace.`;
    }
    if (!measurement)
      return `${noReading} No encontré otra lectura en los ${blackHistoryDays} días anteriores.`;
  }

  onConfirmed?.();
  const {
    inicio,
    ultimo,
    cierre,
    corregidos,
    nuevos,
    items,
    current,
    day: measuredDay,
  } = measurement;
  const met = (corregidos ?? 0) > 0 || inicio?.n === 0 || current.n === 0;
  const time = literal(excerpt(current.h, 30));
  const reading = cierre
    ? `cierre de las ${time}`
    : ultimo
      ? `última lectura a las ${time}`
      : `lectura inicial de las ${time}`;
  const total = current.n === 1 ? "1 producto" : `${current.n} productos`;
  const headline = `**${total} en negro** en RMH · ${reading} del ${measuredDay}.`;
  const earlier = measuredDay !== day ? [noReading, "**Última lectura disponible**"] : [];
  const reply = (sections: string[]) => [...earlier, ...sections].join(overview ? " " : "\n\n");
  if (overview) return reply([headline]);
  const wantsCorrections = /\b(corrig\w*|corregidos?|arregl\w*)\b/.test(wording);
  const wantsNew = /\b(nuev[oa]s?|aparecieron)\b/.test(wording);
  const asksWhich =
    /\b(cual(?:es)?|lista|listame|mostrame|muestrame|detalles?|tod[oa]s|que (?:articulos?|productos?))\b/.test(
      wording,
    );
  if (wantsCorrections || wantsNew) {
    const summary = [
      ...(wantsCorrections ? [`**Corregidos: ${corregidos ?? "sin dato"}.**`] : []),
      ...(wantsNew ? [`**Nuevos: ${nuevos ?? "sin dato"}.**`] : []),
      headline,
    ];
    if (
      asksWhich &&
      ((wantsCorrections && (corregidos ?? 0) > 0) || (wantsNew && (nuevos ?? 0) > 0))
    )
      summary.push("Workspace solo muestra el conteo de esos cambios en esta lectura.");
    return reply(summary);
  }
  if (/\bcuant[oa]s?\b/.test(wording) && !asksWhich) return reply([headline]);
  const summary = [
    headline,
    `Inicio: ${inicio?.n ?? "sin dato"} · Corregidos: ${corregidos ?? "sin dato"} · Nuevos: ${nuevos ?? "sin dato"}.`,
  ];
  if (met || (inicio && corregidos === 0))
    summary.push(
      cierre
        ? `**Checklist al cierre:** meta ${met ? "cumplida" : "no cumplida"}.`
        : met
          ? "**Meta alcanzada según la última lectura.** Falta la confirmación del cierre."
          : "**Meta pendiente según la última lectura.** El Checklist confirma al cierre.",
    );
  if (asksWhich && current.n > 0) {
    const remaining = (Array.isArray(items) ? items : [])
      .flatMap((item) => {
        const parsed = negativeItem.safeParse(item);
        return parsed.success ? [parsed.data] : [];
      })
      .sort((a, b) => a[2] - b[2]);
    const shown = remaining.slice(0, detailed ? current.n : Math.min(6, current.n));
    if (shown.length) {
      summary.push(
        "#### Productos que siguen en negro",
        bulletList(
          shown.map(
            ([code, name, quantity]) =>
              `**${literal(excerpt(name) || String(code))}** · Disponible: ${quantity}`,
          ),
        ),
      );
    }
    if (shown.length < current.n)
      summary.push(
        shown.length
          ? `Se muestran ${shown.length} de ${current.n} productos en negro.`
          : "La lectura incluye el total, pero Workspace no devolvió el detalle de productos.",
      );
  }
  return reply(summary);
}

type AttendanceRow = { tipo: string; agente_id?: string; hora_real?: string; turno?: string };
type AttendanceAgent = { id: string; nombre: string };

export function workspaceAttendanceDay(question: string, previous?: string, now = new Date()) {
  const wording = normalize(question).replace(/[¿?¡!.,]/g, "").trim();
  if (previous && attendanceFollowUp.test(wording) &&
      !/\b(?:hoy|ayer|anteayer|\d{4}-\d{2}-\d{2})\b/.test(wording)) return { date: previous };
  const result = workspaceBlackDay(question, undefined, now);
  return "date" in result ? result : {
    message: "Podés consultar los marcajes de hoy, ayer o una fecha pasada en formato AAAA-MM-DD.",
  };
}

const attendanceClock = new Intl.DateTimeFormat("es-NI", {
  timeZone: "America/Managua", hour: "2-digit", minute: "2-digit", hour12: true,
});

function attendanceTime(value?: string) {
  if (!value || !/^\d{4}-\d{2}-\d{2}T/.test(value)) return "";
  const time = new Date(value);
  return Number.isFinite(time.getTime()) ? attendanceClock.format(time) : "";
}

export async function* streamWorkspaceChat(
  scope: WorkspaceScope,
  question: string,
  blackDay = workspaceBlackDay(question),
  signal?: AbortSignal,
  onNotices?: (items: WorkspaceNotice[], token: string) => void,
  vigiaOwner?: string,
  onBoardDetails?: (items: WorkspaceBoardDetail[]) => void,
  onEvidence?: (item: WorkspaceEvidence) => void,
  attendanceDay = workspaceAttendanceDay(question),
) {
  const boundAccount = vigiaOwner ? workspaceStoreAccount(vigiaOwner) : null;
  if (boundAccount?.access === "employee") {
    if (Array.isArray(scope) && scope.includes("promos")) {
      try {
        const store = hotDogStoreCode(boundAccount.username);
        const requestedStore = question.match(/\b(?:ampm|pm|a)[\s-]*\d{1,4}\b/i)?.[0]
          ?? question.match(/\btienda\s+(\d{1,4})\b/i)?.[1];
        if (requestedStore && hotDogStoreCode(/^\d+$/.test(requestedStore) ? "A"+requestedStore : requestedStore) !== store) {
          yield "Solo puedo consultar las promociones del Workspace de tu tienda.";
          return;
        }
        const info = (await readWorkspacePromotionsPage(boundAccount.token)) as {ofertas?:Offer[];qd?:Offer[]} | null;
        if (signal?.aborted) return;
        if (!Array.isArray(info?.ofertas) || !Array.isArray(info.qd)) throw new Error();
        const now = Date.now();
        const active = [...info.ofertas,...info.qd].filter((row)=>promoInstant(row.desde)<=now && now<promoInstant(row.hasta));
        const picked = chooseRows(active,question,(row)=>[excerpt(row.desc),excerpt(row.cod)]).slice(0,8);
        yield picked.length ? bulletList(picked.map((row) =>
          `**${literal(excerpt(row.desc) || excerpt(row.cod))}**${row.lleva && row.lleva>1 ? ` · al llevar ${row.lleva}` : ""} · hasta ${literal(excerpt(row.hasta))}`
        )) : "No encontré promociones vigentes para esa consulta.";
      } catch {
        yield "No pude verificar las promociones de tu tienda en Workspace.";
      }
      if (!scope.includes("precios")) return;
    }
    if (!Array.isArray(scope) || !scope.includes("precios")) {
      yield "El perfil de colaboradores puede consultar cambios de precio, promociones y turnos; no accede a las secciones administrativas.";
      return;
    }
    try {
      const rows = await readWorkspacePriceHistory();
      if (signal?.aborted) return;
      const picked = chooseRows(rows, question, (row) => [row.descripcion ?? "", row.cod]).slice(0, 8);
      yield picked.length ? bulletList(picked.map((row) =>
        `**${literal(excerpt(row.descripcion) || row.cod)}** · C$ ${row.precio_antes} → C$ ${row.precio_despues} · ${literal(row.fecha)}`
      )) : "No encontré cambios de precio para esa consulta.";
    } catch {
      yield "No pude consultar los precios del Workspace de colaboradores.";
    }
    return;
  }
  if (scope === "clarify") {
    yield "¿Qué querés revisar en Workspace? Podés pedirme el inventario, el semáforo, la pizarra o un resumen general.";
    return;
  }
  const activeToken = workspacePriceSession();
  if (!activeToken) {
    yield "Conectá tu cuenta desde Workspace → Cambios de precio y volvé a preguntarme. Sôm te pedirá confirmación antes de marcar un aviso como visto.";
    return;
  }
  const token: string = activeToken;
  const read = <T>(table: string, query: Record<string, string>) =>
    requestWorkspaceTable<T[]>(table, new URLSearchParams(query), token);

  const stores = await read<Store>("tiendas", {
    select: "id,zona_id,nombre,formato_tienda",
    codigo: `ilike.${storeCode}`,
  });
  if (stores.length !== 1) {
    yield `Workspace no devolvió acceso a la tienda ${storeCode}.`;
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
  const weekday = (date.getDay() + 6) % 7;
  const wording = normalize(question);
  const overview = scope === "overview";
  const detailed =
    !overview &&
    /\b(detalles?|complet[oa]s?|tod[oa]s?|mas avisos|mas mensajes|dame mas)\b/.test(wording);
  const complete = /\bcomplet[oa]s?\b/.test(wording);
  const countOnly = /\bcuant[oa]s?\b/.test(wording) && !/\bcuales\b/.test(wording);
  const week = `${getISOWeekYear(date)}-W${String(getISOWeek(date)).padStart(2, "0")}`;
  const storeFilter = `eq.${store.id}`;
  const zoneFilter = store.zona_id ? `eq.${store.zona_id}` : null;

  const captureAccount = vigiaOwner ? workspaceStoreAccount(vigiaOwner) : null;
  // The official dashboard uses the connected user's zone. Only use it as a
  // fallback when the verified account is for this exact store.
  const verifiedBoardZone = captureAccount?.token === token &&
    captureAccount.workspaceRole === "gerente_tienda" &&
    hotDogStoreCode(captureAccount.username) === storeCode
    ? workspaceRecordId(captureAccount.zoneId) : null;
  const boardZoneFilter = zoneFilter ?? (verifiedBoardZone ? `eq.${verifiedBoardZone}` : null);
  let boardLoad: ReturnType<typeof readWorkspaceBoard> | undefined;
  const board = () => boardLoad ??= readWorkspaceBoard(read, storeFilter, boardZoneFilter, signal, storeCode);
  const boardNotice = (row: WorkspaceBoardRow): WorkspaceNotice | null => {
    const id = workspaceRecordId(row.id);
    const storeId = workspaceRecordId(store.id);
    return id && storeId && typeof row.texto === "string"
      ? { id, storeId, text: row.texto, createdAt: row.created_at } : null;
  };
  async function collectBoard(items: Parameters<typeof workspaceBoardDetail>[0][], comments = false) {
    if (signal?.aborted || workspacePriceSession() !== token) return;
    const details = await Promise.all(items.map(async (entry, i) => {
      const detail = workspaceBoardDetail(entry, i + 1);
      const id = workspaceRecordId(entry.row.id);
      if (!comments || !id) return detail;
      try {
        const rows = await read<{ texto?: string }>("pizarra_comentarios", {
          select: "texto,created_at", pizarra_id: `eq.${id}`, order: "created_at.asc", limit: "100",
        });
        return {
          ...detail,
          comments: rows.flatMap(row => typeof row.texto === "string" && row.texto.trim() ? [row.texto.slice(0, 3000)] : []),
          commentsPartial: rows.length >= 100 || rows.some(row => typeof row.texto === "string" && row.texto.length > 3000),
        };
      } catch {
        return { ...detail, commentsPartial: true };
      }
    }));
    if (signal?.aborted || workspacePriceSession() !== token) return;
    onBoardDetails?.(details);
    const notices = items.map(entry => boardNotice(entry.row));
    if (notices.length && notices.every(row => row !== null)) {
      onNotices?.(notices.filter(row => row !== null), token);
    }
  }
  const boardText = (text: string, length: number) => noticeExcerpt(text, length)
    .split("\n")
    .map(line => /^[•▪]\s/.test(line) ? `- ${literal(line.slice(2))}` : literal(line))
    .join("  \n");

  const confirmedSections = new Set<WorkspaceTopic>();
  const boardCaptures = new Map<WorkspaceTopic, WorkspaceCapture>();

  function recordBoardCapture(section: WorkspaceTopic, entry?: { row: WorkspaceBoardRow; source: string }) {
    const accountId = captureAccount?.workspaceUserId;
    if (!entry || !accountId || captureAccount.token !== token) return;
    const timestamp = Date.parse(entry.row.created_at);
    if (!Number.isFinite(timestamp)) return;
    const anchor = excerpt(entry.row.texto, 100);
    const image = workspaceBoardDetail(entry, 1).image;
    const attachment = image && image.length <= 500 ? image : undefined;
    if (anchor || attachment) {
      boardCaptures.set(section, {
        accountId, anchor, publishedAt: new Date(timestamp).toISOString(), ...(attachment && { attachment }),
      });
    }
  }

  async function show(section: WorkspaceTopic): Promise<string> {
    switch (section) {
      case "asistencia": {
        if (!("date" in attendanceDay)) return attendanceDay.message;
        const day = attendanceDay.date;
        const requestedStore = wording.match(/\b(?:ampm|pm|a)[\s-]*\d{1,4}\b/i)?.[0]
          ?? wording.match(/\btienda\s+(\d{1,4})\b/)?.[1];
        if (requestedStore && (hotDogStoreCode(requestedStore) ?? "AMPM" + requestedStore) !== storeCode)
          return `Esta conexión solo consulta los marcajes de **${storeCode}**.`;
        const onlyTotals = overview || (countOnly &&
          !/\b(?:quienes|nombres?|horas?)\b|\ba que hora\b/.test(wording));
        const account = vigiaOwner ? workspaceStoreAccount(vigiaOwner) : null;
        const role = account?.workspaceRole;
        const canReadNames = account?.token === token && (
          (role === "gerente_tienda" && hotDogStoreCode(account.username) === storeCode) ||
          (["gerente_zona", "gerente_distrito", "admin"].includes(role ?? "") &&
            Boolean(account.zoneId && account.zoneId === String(store.zona_id)))
        );
        const wantsMissing = /\b(?:no (?:han |ha )?(?:marc(?:o|aron|ado)|registr(?:o|aron|ado))|sin marcajes?|faltaron|ausentes?)\b/.test(wording);
        const asksEntries = /\b(?:entradas?|entraron|llegaron)\b/.test(wording);
        const asksExits = /\b(?:salidas?|salieron)\b/.test(wording);
        const detailedRead = !onlyTotals && canReadNames && !wantsMissing;
        const limit = 500;
        const rows = await read<AttendanceRow>("localizacion_registros", {
          select: detailedRead ? "tipo,agente_id,hora_real,turno" : "tipo",
          tienda_id: storeFilter, fecha: `eq.${day}`, limit: String(limit),
          ...(detailedRead && { order: "hora_real.asc" }),
        });
        confirmedSections.add(section);
        const entries = rows.filter(row => row.tipo === "entrada");
        const exits = rows.filter(row => row.tipo === "salida");
        const capped = rows.length >= limit
          ? " La consulta alcanzó su límite; el total puede ser mayor." : "";
        const summary = `El ${day} figuran **${entries.length} ${entries.length === 1 ? "entrada" : "entradas"}** y **${exits.length} ${exits.length === 1 ? "salida" : "salidas"}** en los marcajes visibles de la tienda.${capped}`;
        if (wantsMissing)
          return `${summary}\n\nLos marcajes no indican quién tenía turno. No puedo concluir que alguien faltó solo porque no figura en esta lista.`;
        if (!entries.length && !exits.length)
          return `No hay marcajes visibles para el ${day}. Workspace puede tardar unos cinco minutos en reflejarlos.`;
        if (onlyTotals) return summary;
        if (!canReadNames)
          return `${summary}\n\nNo pude verificar un permiso de gerencia para mostrar nombres y horas de esta tienda. Si tenés ese acceso, usá **Verificar conexión**.`;
        const requested = asksEntries === asksExits ? [...entries, ...exits] : asksEntries ? entries : exits;
        if (!requested.length)
          return `${summary}\n\nNo hay ${asksEntries ? "entradas" : "salidas"} visibles para listar.`;
        if (signal?.aborted) return "";
        const agents = await read<AttendanceAgent>("semaforo_agentes", {
          select: "id,nombre", tienda_id: storeFilter, limit: String(limit), order: "id.asc",
        }).catch(() => null);
        if (signal?.aborted) return "";
        if (!agents)
          return `${summary}\n\nWorkspace no devolvió los nombres para estos marcajes. No pude verificar quiénes fueron.`;
        const names = new Map(agents.map(agent => [String(agent.id), excerpt(agent.nombre, 120)]));
        const details = requested.flatMap(row => {
          const name = names.get(String(row.agente_id));
          if (!name) return [];
          const time = attendanceTime(row.hora_real);
          const shift = row.turno === "AM" || row.turno === "PM" ? ` · Turno ${row.turno}` : "";
          return [`**${literal(name)}** · ${row.tipo === "entrada" ? "Entrada" : "Salida"}${time ? ` · ${time}` : " · Hora no disponible"}${shift}`];
        });
        return [
          summary,
          ...(details.length ? [bulletList(details)] : []),
          ...(details.length < requested.length
            ? [`No pude verificar el nombre en ${requested.length - details.length} de estos marcajes.`] : []),
        ].join("\n\n");
      }
      case "pizarra-hot-dog": {
        const requested = wording.match(/\btienda\s+(a[\s-]*\d{1,4})\b/i)?.[1]
          ?? wording.match(/\b(?:(?:ampm|pm)[\s-]*|a)\d{1,4}\b/i)?.[0];
        if (requested && hotDogStoreCode(requested) !== storeCode)
          return `Solo puedo verificar este objetivo para **${storeCode}**, la tienda de esta consulta.`;
        const { entries, partial } = await board();
        const matches = hotDogBoardTargets(entries, storeCode).slice(0, 3);
        if (!matches.length)
          return `No encontré una meta o promoción de Hot Dog para **${storeCode}** en los avisos activos consultados${partial ? " (búsqueda parcial)" : ""}. No la voy a sustituir por el pronóstico de RMH.`;
        confirmedSections.add(section);
        const notices = [...new Set(matches.map(match => match.entry))];
        recordBoardCapture(section, notices[0]);
        await collectBoard(notices, /\b(comentarios|respuestas)\b/.test(wording));
        return [
          ...matches.map(match => {
            const detail = workspaceBoardDetail(match.entry, notices.indexOf(match.entry) + 1);
            return `**${literal(detail.source)} · ${literal(detail.date)} · Aviso ${detail.number}**\n\n${literal(match.line)}`;
          }),
          "Es lo que figura en el comunicado, no el pronóstico de RMH. Podés desplegar el aviso para ver el texto y el período publicados.",
        ].join("\n\n");
      }
      case "pizarra": {
        const { entries, partial } = await board();
        const day = wording.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0] ??
          (/\bayer\b/.test(wording) ? format(addDays(date, -1), "yyyy-MM-dd")
            : /\bhoy\b/.test(wording) ? today : null);
        const withImage = /\bcon (?:imagen(?:es)?|fotos?|adjuntos?)\b/.test(wording);
        const urgent = /\burgentes?\b/.test(wording);
        const withComments = /\b(comentarios|respuestas)\b/.test(wording);
        const visible = entries.filter(({ row }) => (!withImage || row.imagen_url) &&
          (!urgent || row.tag === "urgente") && (!day ||
          new Date(row.created_at).toLocaleDateString("sv-SE", { timeZone: "America/Managua" }) === day));
        const requestedPage = Number(wording.match(/\b(?:pagina|pag)\s+(\d{1,3})\b/)?.[1] ?? 1);
        const newest = /\b(?:ultim[oa]s?|mas recientes?)\b/.test(wording);
        const singleLatest = /\bultim[oa]\b|\b(?:aviso|comunicado) mas reciente\b/.test(wording);
        const query = wording.replace(/\b(?:pagina|pag)\s+\d{1,3}\b/g, "")
          .replace(/\b\d{4}-\d{2}-\d{2}\b|\bayer\b|\bcon (?:imagen(?:es)?|fotos?|adjuntos?|comentarios|respuestas)\b|\b(?:urgentes?|comentarios|respuestas)\b/g, "");
        confirmedSections.add(section);
        const ranked = rankWorkspaceBoard(visible, query);
        const matches = newest ? [...ranked].sort((a, b) =>
          Date.parse(b.row.created_at) - Date.parse(a.row.created_at)) : ranked;
        if (overview || countOnly) return `${matches.length}${partial ? " o más" : ""} avisos activos visibles.`;
        if (!entries.length && !partial)
          return "Workspace no devolvió avisos activos visibles para esta tienda y su zona consultada. No hay un aviso para recortar.";
        const pageSize = singleLatest ? 1 : 8;
        const page = Math.max(1, requestedPage);
        const picked = matches.slice((page - 1) * pageSize, page * pageSize);
        if (!picked.length) return `No encontré avisos coincidentes${day ? ` del ${day}` : ""} en esta página.${partial ? " Workspace devolvió una parte de la Pizarra." : ""}`;
        recordBoardCapture(section, picked[0]);
        await collectBoard(picked, withComments);
        const body = picked.map((entry, index) => {
          const detail = workspaceBoardDetail(entry, index + 1);
          return `**Aviso ${detail.number} · ${literal(detail.source)} · ${literal(detail.date)}**\n\n` +
            (detail.body ? boardText(detail.body, complete ? 48_000 : 220) : "Aviso con adjunto de Workspace.");
        });
        if (!singleLatest && matches.length > page * pageSize)
          body.push(`Mostré ${picked.length} de ${matches.length} avisos coincidentes. Pedime «Pizarra, página ${page + 1}» para seguir.`);
        if (partial) body.push("La consulta llegó al límite de páginas de esta revisión; puede haber más avisos.");
        return body.join("\n\n");
      }
      case "chat": {
        const query = { select: "mensaje,created_at,nombre", order: "created_at.desc", limit: "30" };
        type Entry = { mensaje?: string; created_at: string; nombre?: string };
        const [storeRows, zoneRows] = await Promise.all([
          read<Entry>("chat_mensajes", { ...query, tienda_id: storeFilter }),
          zoneFilter ? read<Entry>("chat_mensajes", { ...query, zona_id: zoneFilter }) : Promise.resolve([]),
        ]);
        const ordered = [...new Map([...storeRows, ...zoneRows].map(row => [`${row.created_at}:${row.mensaje}`, row])).values()]
          .filter(row => typeof row.mensaje === "string" && row.mensaje.trim() && Number.isFinite(Date.parse(row.created_at)))
          .sort((a, b) => b.created_at.localeCompare(a.created_at));
        const day = /\bayer\b/.test(wording) ? format(addDays(date, -1), "yyyy-MM-dd")
          : /\bhoy\b/.test(wording) ? today : null;
        const visible = ordered.filter(row => !day || new Date(row.created_at).toLocaleDateString("sv-SE", {
          timeZone: "America/Managua",
        }) === day);
        confirmedSections.add(section);
        if (countOnly) return `${visible.length} mensajes de las entradas recientes.`;
        const picked = (/\b(ultim[oa]s?|recientes?)\b/.test(wording) ? visible
          : chooseRows(visible, question, entry => [entry.mensaje ?? "", entry.nombre ?? ""])).slice(0, detailed ? 6 : 2);
        return picked.map(row => `**${literal(new Date(row.created_at).toLocaleString("es-NI", { timeZone: "America/Managua" }))}${row.nombre ? ` · ${literal(excerpt(row.nombre, 70))}` : ""}**\n\n${boardText(row.mensaje ?? "", complete ? 48_000 : detailed ? 650 : 180)}`)
          .join("\n\n") || "Sin mensajes con texto en las entradas recientes.";
      }
      case "precios": {
        const rows = await readWorkspacePriceHistory();
        confirmedSections.add(section);
        const summary = `**${rows.length} registros** en los últimos 7 días.`;
        if (overview || countOnly || !rows.length) return summary;
        const picked = chooseRows(rows, question, (row) => [
          row.descripcion ?? "",
          row.cod,
          row.proveedor ?? "",
        ]);
        return [
          summary,
          bulletList(
            picked.map(
              (row) =>
                `**${literal(excerpt(row.descripcion) || row.cod)}** · C$ ${row.precio_antes} → C$ ${row.precio_despues} · ${literal(row.fecha)}`,
            ),
          ),
        ].join("\n\n");
      }
      case "promos": {
        const requested = wording.match(/\b(?:ampm|pm|a)[\s-]*\d{1,4}\b/i)?.[0];
        if (requested && hotDogStoreCode(requested) !== storeCode) {
          return `Esta conexión de Sôm consulta **${storeCode}**. No confirmé promociones de otra tienda.`;
        }
        const info = (await readWorkspacePromotionsPage(token)) as {
          ofertas?: Offer[];
          qd?: Offer[];
        } | null;
        if (!Array.isArray(info?.ofertas) || !Array.isArray(info.qd)) throw new Error();
        const now = Date.now();
        const active = [...info.ofertas, ...info.qd].filter(
          (row) => promoInstant(row?.desde) <= now && promoInstant(row?.hasta) > now,
        );
        confirmedSections.add(section);
        const summary = `**${active.length}** ofertas o dinámicas por cantidad vigentes visibles en Workspace.`;
        if (overview || countOnly || !active.length) return summary;
        const picked = chooseRows(active, question, (row) => [excerpt(row.desc), excerpt(row.cod)]);
        return [
          summary,
          bulletList(
            picked.map(
              (row) =>
                `**${literal(excerpt(row.desc) || excerpt(row.cod))}**${row.cod ? ` · código ${literal(excerpt(row.cod, 30))}` : ""}${Number.isFinite(row.lleva) && row.lleva! > 0 ? ` · al llevar ${row.lleva}` : ""} · desde ${literal(excerpt(row.desde))} · hasta ${literal(excerpt(row.hasta))}`,
            ),
          ),
        ].join("\n\n");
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
            dia_semana: `eq.${weekday}`,
            completado: "eq.true",
          }),
        ]);
        confirmedSections.add(section);
        const excluded = new Set(exclusions.map((row) => row.actividad_id));
        const completed = new Set(done.map((row) => row.actividad_id));
        const applicable = activity.filter((row) => !excluded.has(row.id));
        const pending = applicable.filter((row) => !completed.has(row.id));
        const summary = `Hoy completaste **${applicable.length - pending.length} de ${applicable.length}** actividades. Quedan **${pending.length} pendientes**.`;
        if (overview || countOnly || !pending.length) return summary;
        const names = pending.slice(0, detailed ? pending.length : 6);
        return [
          summary,
          "#### Pendientes de hoy",
          bulletList(names.map((row) => literal(excerpt(row.nombre)))),
          ...(names.length < pending.length
            ? [`Se muestran ${names.length} de ${pending.length} actividades pendientes.`]
            : []),
        ].join("\n\n");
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
        confirmedSections.add(section);
        const completed = new Map(rows.map((row) => [row.categoria_id, row.completado]));
        const due = categories.filter((category) => category.dia_semana <= weekday);
        const todayCategories = due.filter((category) => category.dia_semana === weekday);
        const todayPending = todayCategories.filter((category) => !completed.get(category.id));
        const overdue = due.filter(
          (category) => category.dia_semana < weekday && !completed.get(category.id),
        );
        const completedSummary = `Hasta hoy completaste **${due.length - todayPending.length - overdue.length} de ${due.length}** categorías programadas.`;
        const todaySummary = todayCategories.length
          ? `**${todayPending.length} de ${todayCategories.length}** categorías pendientes de hoy.`
          : "Hoy no hay categorías programadas.";
        const overdueSummary = `**${overdue.length}** categorías atrasadas.`;
        if (overview) return `${todaySummary} ${overdueSummary}`;

        const wantsOverdue = /\b(atrasad[oa]s?|atrasos?|rezagadas?)\b/.test(wording);
        const wantsToday = /\bhoy\b/.test(wording);
        const showToday = wantsToday || !wantsOverdue;
        const showOverdue = wantsOverdue || !wantsToday;
        const formatList = (items: typeof due) =>
          bulletList(items.map((item) => literal(excerpt(item.nombre))));
        const sections: string[] = [];
        if (showToday) {
          if (showOverdue) sections.push("#### Hoy");
          sections.push(todaySummary);
          if (todayPending.length && !countOnly) sections.push(formatList(todayPending));
        }
        if (showOverdue) {
          if (showToday) sections.push("#### Atrasadas");
          sections.push(overdueSummary);
          if (overdue.length && !countOnly) {
            const dayNames = [
              "Lunes",
              "Martes",
              "Miércoles",
              "Jueves",
              "Viernes",
              "Sábado",
              "Domingo",
            ];
            const days = [...new Set(overdue.map((row) => row.dia_semana))].sort((a, b) => a - b);
            sections.push(
              bulletList(
                days.map((day) => {
                  const items = overdue.filter((row) => row.dia_semana === day);
                  const label = `**${dayNames[day] ?? "Día anterior"} (${items.length})**`;
                  return wantsOverdue || detailed
                    ? `${label}\n${formatList(items).replace(/^/gm, "  ")}`
                    : label;
                }),
              ),
            );
          }
        }
        if (showToday && showOverdue && !countOnly) sections.push(completedSummary);
        if (/\b(semana|semanal|proxim[oa]s?)\b/.test(wording) && !wantsToday && !wantsOverdue) {
          const future = categories.filter(
            (row) => row.dia_semana > weekday && !completed.get(row.id),
          );
          if (future.length)
            sections.push(
              "#### Resto de la semana",
              countOnly ? `**${future.length}** categorías programadas.` : formatList(future),
            );
        }
        return sections.join("\n\n");
      }
      case "hot-dog": {
        const explicitStore = wording.match(/\btienda\s+(a[\s-]*\d{1,4})\b/i)?.[1]
          ?? wording.match(/\b(?:(?:ampm|pm)[\s-]*|a)\d{1,4}\b/i)?.[0];
        if (explicitStore && hotDogStoreCode(explicitStore) !== storeCode) {
          return `Esta conexión de Sôm consulta **${storeCode}**. No te voy a dar datos de otra tienda.`;
        }
        const account = vigiaOwner ? workspaceStoreAccount(vigiaOwner) : null;
        if (!account?.workspaceRole || account.token !== token) {
          return "La sesión de Workspace no incluye la tienda autorizada para el Plan Hot Dog. Usá **Verificar conexión** para volver a validar la cuenta sin desconectarte primero.";
        }
        const storeRole = ["gerente_tienda", "turno_pm"].includes(account.workspaceRole);
        const zoneRole = ["gerente_zona", "gerente_distrito"].includes(account.workspaceRole);
        const allowed = storeRole ? hotDogStoreCode(account.username) === storeCode
          : zoneRole ? Boolean(account.zoneId && account.zoneId === String(store.zona_id))
          : account.workspaceRole === "admin";
        if (!allowed) return `La cuenta conectada no tiene un permiso de tienda verificable para el Plan Hot Dog de **${storeCode}**.`;
        const target = workspaceHotDogDay(wording, today);
        if (!target) return "No pude reconocer la fecha. Escribila en formato AAAA-MM-DD.";
        if (signal?.aborted) return "";
        const snapshot = await read<{ data: unknown }>("paginas_datos", {
          select: "data", pagina: "eq.hotdog", limit: "2",
        });
        if (signal?.aborted) return "";
        const hour = Number(new Intl.DateTimeFormat("en-GB", {
          timeZone: "America/Managua", hour: "2-digit", hourCycle: "h23",
        }).format(new Date()));
        const result = snapshot.length === 1
          ? workspaceHotDogReading(snapshot[0].data, storeCode, target, hour) : null;
        if (result) confirmedSections.add(section);
        return result
          ? answerWorkspaceHotDog(result, wording, storeCode, hour, today)
          : `No encontré un plan de Hot Dog verificable para **${storeCode}** en el corte de Workspace. No lo voy a sustituir por el conteo de inventario.`;
      }
      case "food-service": {
        if (!overview && !/\binventario\b/.test(wording) && /\b(meta|cuota|ventas?|pronostico)\b/.test(wording)) {
          return "Food Service muestra conteos de inventario, no metas de venta. ¿Querés el pronóstico de **Plan Hot Dog** o una meta de otro producto?";
        }
        const scoped = { tienda_id: storeFilter, semana: `eq.${week}`, limit: "500" };
        if (overview || countOnly || /\bregistros?\b/.test(wording)) {
          const rows = await read<{ id: string }>("fs_registros", { select: "id", ...scoped });
          confirmedSections.add(section);
          return `**${rows.length}${rows.length === 500 ? " o más" : ""}** registros de inventario visibles esta semana.`;
        }
        const [rows, products] = await Promise.all([
          read<{ producto_id: string; inventario: number | null; guardado_en: string | null }>("fs_registros", {
            select: "producto_id,inventario,guardado_en", ...scoped, order: "guardado_en.desc",
          }),
          read<{ id: string; descripcion: string; categoria?: string }>("fs_productos", {
            select: "id,descripcion,categoria", activo: "eq.true", order: "orden.asc",
          }),
        ]);
        const names = new Map(products.map(p => [String(p.id), p]));
        const visible = rows.flatMap(row => {
          const product = names.get(String(row.producto_id));
          const description = excerpt(product?.descripcion);
          if (!description || !Number.isFinite(row.inventario)) return [];
          if (/\bhot[\s-]*dogs?\b/.test(wording) && !/\bhot[\s-]*dogs?\b/.test(normalize(description + " " + (product?.categoria ?? "")))) return [];
          return [{ description, value: row.inventario }];
        });
        confirmedSections.add(section);
        if (!visible.length) return "No encontré cantidades registradas para ese inventario de Food Service esta semana.";
        return [`Inventario registrado · **${week}**`, ...visible.slice(0, 24).map(row =>
          `- **${literal(row.description)}:** ${row.value}`),
          ...(visible.length > 24 ? [`Mostré 24 de ${visible.length} registros visibles.`] : []),
        ].join("\n");
      }
      case "quejas": {
        const counts = await readWorkspaceComplaintCounts(token, storeCode);
        confirmedSections.add(section);
        return `**${counts.open} abiertas** de ${counts.total} visibles en los últimos 60 días.`;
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
        confirmedSections.add(section);
        return `Esta semana hay **${returns.length} devoluciones** y **${receivables.length} cuentas por cobrar** visibles.`;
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
        confirmedSections.add(section);
        const names = [...common, ...specific];
        const picked = chooseRows(names, question, (row) => [excerpt(row.nombre)]);
        return [
          `**${names.length}** áreas visibles.`,
          countOnly ? "" : bulletList(picked.map((row) => literal(excerpt(row.nombre)))),
        ]
          .filter(Boolean)
          .join("\n\n");
      }
      case "semaforo-negro": {
        if (!overview && "message" in blackDay) return blackDay.message;
        const day = overview || !("date" in blackDay) ? today : blackDay.date;
        return showBlackChecklist(token, day, today, wording, !overview && detailed, overview, signal,
          () => confirmedSections.add(section));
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
        confirmedSections.add(section);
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
          `**${literal(excerpt(agent.nombre, 100))}**${agent.turno ? ` · Turno ${literal(excerpt(agent.turno))}` : ""}`;
        const progress = `**${average}% de cumplimiento** esta semana.`;
        if (overview) return `${progress} ${empty.length} de ${status.length} agentes en 0%.`;
        const counted = excludedCount ? `${excludedCount} agentes marcados «No contar».` : "";
        if (
          /\b(negros?|sin actividad|en cero)\b|\b0\s*%/.test(wording.replace(blackChecklist, ""))
        ) {
          return [
            `**${empty.length} de ${status.length} agentes** en 0% esta semana.`,
            countOnly ? "" : bulletList(empty.map(formatAgent)),
            counted,
          ]
            .filter(Boolean)
            .join("\n\n");
        }
        const reported = `**${records.filter((row) => row.tipo === "vencido").length} productos vencidos** y ${records.filter((row) => row.tipo === "proximo").length} próximos a vencer reportados esta semana.`;
        if (/\b(venci\w*|proximos? a vencer|caduc\w*|reportados?)\b/.test(wording)) return reported;
        const summary = [
          progress,
          bulletList([
            `${doneCount} agentes al 100%.`,
            `${status.length - doneCount - empty.length} en progreso.`,
            `${empty.length} en 0%.`,
          ]),
        ];
        const ordered = status
          .filter((agent) => agent.progress < 100)
          .sort((a, b) => a.progress - b.progress);
        if (
          !countOnly &&
          ordered.length &&
          (detailed || /\b(quienes|agentes|pendientes|falta)\b/.test(wording))
        ) {
          const picked = chooseRows(ordered, question, (agent) => [agent.nombre]);
          summary.push(
            "#### Pendientes por agente",
            bulletList(
              picked.map(
                (agent) =>
                  `${formatAgent(agent)} · ${agent.progress}% · Falta: ${agent.pending.join(", ")}`,
              ),
            ),
          );
          if (ordered.length > picked.length)
            summary.push(
              `Se muestran ${picked.length} de ${ordered.length} agentes con pendientes.`,
            );
        }
        if (counted) summary.push(counted);
        if (detailed) summary.push(reported);
        return summary.join("\n\n");
      }
    }
  }

  const sections = overview ? overviewTopics : scope;
  // Las lecturas pueden terminar en cualquier orden. La respuesta sigue el de la pregunta.
  const results = sections.map((section) =>
    show(section).catch(() => {
      confirmedSections.delete(section);
      return section === "pizarra-hot-dog"
      ? "No pude consultar la Pizarra de Workspace para verificar la meta de Hot Dog. No confirmé ninguna cifra."
      : section === "hot-dog"
      ? "No pude leer el Plan Hot Dog en Workspace. Revisá la conexión de la cuenta y volvé a preguntar; no confirmé ninguna cifra."
      : "Workspace no devolvió los datos de esta consulta.";
    }),
  );
  if (overview) yield "### Resumen de Workspace\n\n";
  for (const [index, result] of results.entries()) {
    const body = await result;
    if (signal?.aborted) return;
    if (workspacePriceSession() !== token) {
      yield "\n\nLa sesión de Workspace cambió. Volvé a conectarte para consultar.";
      return;
    }
    const section = sections[index];
    const title = titles[section];
    if (onEvidence && confirmedSections.has(section)) {
      onEvidence(workspaceEvidence(section, title, boardCaptures.get(section)));
    }
    yield overview ? `- **${title}** · ${body}\n` : `### ${title}\n\n${body}\n\n`;
  }
  yield `\n_Workspace · ${literal(excerpt(store.nombre))} · consulta del ${today}_`;
}

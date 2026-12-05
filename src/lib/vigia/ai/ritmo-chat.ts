import type { RitmoSchedule } from "../ritmo";
import { ritmoToday, ritmoWeekStart } from "../ritmo-schedule";

const weekdays = ["lunes", "martes", "miercoles", "jueves", "viernes", "sabado", "domingo"] as const;
type Scope = "week" | "today" | "tomorrow" | "yesterday" | "next" | "last" |
  `weekday:${-1 | 0 | 1}:${number}`;
export type RitmoChatContext = {
  status: "connect" | "choose-store" | "loading" | "retry" | "ready";
  schedule: RitmoSchedule | null;
  account?: string;
};
type Reader = { owner: string; read: () => RitmoChatContext };

// Only the authenticated Horario semanal screen registers a reader. It is
// removed on navigation; there is no second login, cache or remote AI call.
let active: Reader | undefined;
export function registerRitmoChat(owner: string, read: Reader["read"]) {
  const entry = { owner, read };
  active = entry;
  return () => {
    if (active === entry) active = undefined;
  };
}

export function readRitmoChat(owner: string) {
  return active?.owner === owner ? active.read() : undefined;
}

function normalize(text: string) {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function ritmoChatScope(
  question: string,
  afterSchedule = false,
  previousScope?: Scope | "unsupported",
): Scope | "unsupported" | null {
  const text = normalize(question);
  const asksSchedule =
    /\b(horarios?|turnos?)\b/.test(text) ||
    /\b(a que hora|cuando) (me toca|entro|salgo|trabajo|me toca entrar|me toca salir)\b/.test(
      text,
    ) ||
    /\b(que dias?|cuales dias?) trabajo\b/.test(text) ||
    /^(?:y )?(?:(?:que|cuando) (?:me toca|me ha tocado)|(?:hoy|manana|ayer) (?:me toca|me toco|trabajo)|(?:trabajo|entro|salgo) (?:hoy|manana|ayer|(?:el )?(?:lunes|martes|miercoles|jueves|viernes|sabado|domingo)))(?:(?: hoy| manana| ayer| (?:el )?(?:lunes|martes|miercoles|jueves|viernes|sabado|domingo))|(?: entrar| salir| trabajar))?$/.test(text);
  const followUp =
    afterSchedule &&
    /^(?:y )?(?:hoy|manana|ayer|esta semana|la proxima semana|la semana pasada|(?:el )?(?:lunes|martes|miercoles|jueves|viernes|sabado|domingo)(?: (?:de )?(?:esta semana|la proxima semana|la semana pasada))?|a que hora(?: entro| salgo)?)$/.test(text);
  if (!asksSchedule && !followUp) return null;
  if (afterSchedule && previousScope && previousScope !== "unsupported" &&
      /^(?:y )?a que hora(?: entro| salgo)?$/.test(text)) return previousScope;
  if (
    /\b(?:anteayer|mes|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)\b/.test(
      text,
    ) ||
    /\d/.test(question)
  )
    return "unsupported";
  const isLast = /\b(semana pasada|anterior semana|semana anterior)\b/.test(text);
  const isNext = /\b(proxima semana|semana proxima|siguiente semana|semana que viene)\b/.test(text);
  const weekday = weekdays.findIndex((day) => text.split(" ").includes(day));
  if (weekday >= 0) {
    const inheritedWeek = followUp
      ? previousScope === "next" || previousScope?.startsWith("weekday:1:") ? 1
        : previousScope === "last" || previousScope?.startsWith("weekday:-1:") ? -1 : 0
      : 0;
    return `weekday:${isLast ? -1 : isNext ? 1 : /\besta semana\b/.test(text) ? 0 : inheritedWeek}:${weekday}`;
  }
  if (/\bmanana\b/.test(text)) return "tomorrow";
  if (/\bayer\b/.test(text)) return "yesterday";
  if (/\bhoy\b/.test(text)) return "today";
  if (isLast) return "last";
  if (isNext) return "next";
  if (/\bsemana\b|\bhorarios?\b|\bturnos\b|\bque dias?\b|\bcuales dias?\b/.test(text)) return "week";
  return "today";
}

export function ritmoNameAnswer(text: string) {
  const name = text.trim().replace(/^(?:soy|me llamo|mi nombre es)\s+/i, "").replace(/[.!?]+$/, "");
  if (/^(?:si|no|ok|okay|vale|hola|gracias|dale|listo|mira|bueno|cancelar)$/.test(normalize(name))) return null;
  return /^(?:[\p{L}][\p{L}\p{M}'’-]*\s+){0,6}[\p{L}][\p{L}\p{M}'’-]*$/u.test(name) &&
    !/\b(?:busca|buscame|compara|dame|dime|decime|mostrame|muestra|cual|quiero|gracias|precio|inventario|vence|turno|horario|hoy|manana|ayer|semana|workspace|pizarra|avisos?)\b/.test(
      normalize(name),
    )
    ? name
    : null;
}

const dayFormat = new Intl.DateTimeFormat("es-NI", {
  weekday: "long",
  day: "numeric",
  month: "long",
  timeZone: "UTC",
});
const dayLabel = (date: string) => dayFormat.format(new Date(date + "T00:00:00Z"));
function move(date: string, days: number) {
  const result = new Date(date + "T00:00:00Z");
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

export function answerRitmoChat(
  scope: Scope | "unsupported",
  context: RitmoChatContext | undefined,
  name?: string | null,
  personId?: string,
  now = new Date(),
  allowFirstName = false,
): { text: string; needsName?: boolean; personId?: string } {
  if (scope === "unsupported") {
    return {
      text: "En Sôm puedo mostrar tus turnos de hoy, mañana, ayer o de un día de esta semana, la próxima o la anterior. Para otra fecha, abrí Horario semanal y elegí el día.",
    };
  }
  if (!context)
    return {
      text: "Abrí Horario semanal en Vigía y preguntame desde esa pantalla; ahí puedo consultar el horario de RITMO sin volver a pedirte la contraseña.",
    };
  if (context.status === "connect")
    return {
      text: "Primero conectá tu cuenta de RITMO en Horario semanal. Cuando se cargue el horario, volvé a preguntarme.",
    };
  if (context.status === "choose-store")
    return { text: "Elegí tu tienda en Horario semanal para consultar tus turnos." };
  const schedule = context.schedule;
  if (context.status !== "ready" || !schedule)
    return {
      text: "No tengo un horario cargado. Esperá que aparezca en Horario semanal o tocá Actualizar y volvé a preguntarme.",
    };

  const today = ritmoToday(now);
  const weekday = scope.startsWith("weekday:") ? scope.split(":").slice(1).map(Number) : null;
  const single = weekday ? move(ritmoWeekStart(today), weekday[0] * 7 + weekday[1])
    : scope === "today" ? today : scope === "tomorrow" ? move(today, 1)
    : scope === "yesterday" ? move(today, -1) : undefined;
  const weekStart = ritmoWeekStart(
    single ?? move(today, scope === "next" ? 7 : scope === "last" ? -7 : 0),
  );
  const week = schedule.weeks.find((item) => item.start === weekStart);
  if (!week)
    return {
      text: `RITMO no muestra un horario publicado para la semana que empieza el ${dayLabel(weekStart)}. No puedo confirmar tus turnos.`,
    };

  const candidate = normalize(name ?? "");
  const tokens = candidate.split(" ").filter(Boolean);
  const exact =
    tokens.length < 2 ? [] : schedule.staff.filter((p) => normalize(p.name) === candidate);
  const matches = personId
    ? schedule.staff.filter((person) => person.id === personId)
    : tokens.length === 1 && allowFirstName
      ? schedule.staff.filter((person) => normalize(person.name).split(" ")[0] === candidate)
      : exact.length || tokens.length < 2
      ? exact
      : schedule.staff.filter((person) => {
          const words = new Set(normalize(person.name).split(" "));
          return tokens.every((word) => words.has(word));
        });
  if (matches.length !== 1)
    return {
      needsName: true,
      text:
        matches.length > 1
          ? "Hay más de una persona con ese nombre. Escribí tu nombre completo tal como aparece en RITMO."
          : allowFirstName && tokens.length === 1
            ? "No encontré ese nombre de pila en la tienda conectada. Escribí tu nombre completo tal como figura en RITMO."
            : "Decime tu nombre tal como aparece en RITMO. Si hay más de una persona con ese nombre, te voy a pedir los apellidos.",
    };

  const person = matches[0];
  const days = single ? week.days.filter((day) => day.date === single) : week.days;
  const lines = days.map((day) => {
    const entry = day.people.find((item) => item.id === person.id);
    const detail = !entry
      ? "Sin registro"
      : !entry.shifts.length
        ? "Sin turno programado"
        : entry.shifts
            .map(
              (shift) =>
                `${shift.area.trim().replace(/[\r\n]+/g, " ") || "Turno"}: ${shift.start && shift.end ? `${shift.start} a ${shift.end}${shift.overnight ? " del día siguiente" : ""}` : "hora sin confirmar"}`,
            )
            .join(" · ");
    return `${dayLabel(day.date)}: ${detail}`;
  });
  return {
    text: `Horario de ${person.name} en ${schedule.storeName} (RITMO)\n\n${lines.join("\n")}`,
    personId: person.id,
  };
}

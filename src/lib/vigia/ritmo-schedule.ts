import { z } from "zod";

const isoDate = /^\d{4}-\d{2}-\d{2}$/;
const clockTime = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const identifier = z.union([z.string(), z.number()]).transform(String);
const template = z.object({ ini: z.string(), fin: z.string() });

const savedWeek = z.object({
  _draft: z.boolean().optional(),
  actualizado: z.string().optional(),
  filas: z.array(
    z.object({
      id: identifier,
      caja: z.string(),
      plantilla: z.string(),
      dias: z.array(z.number()).optional(),
    }),
  ),
  asig: z.record(z.string(), identifier).default({}),
  nov: z.record(z.string(), z.string()).default({}),
});

const document = z.object({
  cfg: z.object({ plantillas: z.record(z.string(), template).optional() }).optional(),
  agentes: z
    .array(
      z.object({
        id: identifier,
        nombre: z.string().optional(),
        nombreCompleto: z.string().optional(),
        ingreso: z.string().nullish(),
        baja: z.string().nullish(),
        estudia: z.union([z.array(identifier), identifier]).nullish(),
        cargos: z.array(z.string()).nullish(),
      }),
    )
    .default([]),
  semanas: z.record(z.string(), z.unknown()).default({}),
});

const defaultTemplates: Record<string, z.infer<typeof template>> = {
  AM12: { ini: "06:00", fin: "18:00" },
  PM12: { ini: "18:00", fin: "06:00" },
  AM8: { ini: "06:00", fin: "14:00" },
  PM8: { ini: "14:00", fin: "22:00" },
  MBK12: { ini: "08:00", fin: "20:00" },
  ADM8: { ini: "08:00", fin: "17:00" },
};

const dayNotes: Record<string, string> = {
  VAC: "Vacaciones",
  SUB: "No disponible",
  EXT: "Extraordinario",
  A8: "Ausencia",
  A12: "Ausencia",
};

const areaOrder = [
  "Compras",
  "Mi Ban-Kito",
  "Administración",
  "Inducción",
  "Conserjería",
  "Seguridad Interna",
];
const areaRank = new Map(areaOrder.map((name, index) => [name, index]));

function areaLabel(area: string) {
  const name = area.trim();
  if (/^compras?$/i.test(name)) return "Compras";
  if (/^(MBK|Mi Ban-?Kito)$/i.test(name)) return "Mi Ban-Kito";
  return name || "Otras áreas";
}

export interface RitmoStaff {
  id: string;
  name: string;
  roles: string[];
  joined?: string;
  left?: string;
}

export interface RitmoShift {
  id: string;
  area: string;
  start: string | null;
  end: string | null;
  overnight: boolean;
  extra?: true;
}

interface RitmoPersonDay {
  id: string;
  name: string;
  shifts: RitmoShift[];
  note?: string;
}

export interface RitmoDay {
  date: string;
  people: RitmoPersonDay[];
  areas: { name: string; shifts: (RitmoShift & { person?: string })[] }[];
}

export interface RitmoWeek {
  start: string;
  days: RitmoDay[];
  updatedAt?: string;
}

const managuaDate = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "America/Managua",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function utcDate(date: string) {
  return new Date(`${date}T00:00:00Z`);
}

function addDays(date: string, days: number) {
  const result = utcDate(date);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

export function ritmoToday(now = new Date()) {
  return managuaDate.format(now);
}

export function ritmoWeekStart(date: string) {
  return addDays(date, -((utcDate(date).getUTCDay() + 6) % 7));
}

export function ritmoWeekEnd(start: string) {
  return addDays(start, 6);
}

function isMonday(date: string) {
  if (!isoDate.test(date)) return false;
  const parsed = utcDate(date);
  return parsed.getUTCDay() === 1 && parsed.toISOString().slice(0, 10) === date;
}

export function readRitmoWeeks(content: string): RitmoWeek[] {
  return readRitmoData(content).weeks;
}

export function readRitmoData(content: string): { weeks: RitmoWeek[]; staff: RitmoStaff[] } {
  let source: z.infer<typeof document>;
  try {
    source = document.parse(JSON.parse(content));
  } catch {
    throw new Error("El panel devolvió un horario en un formato que Vigía no puede leer.");
  }

  const templates = new Map([
    ...Object.entries(defaultTemplates),
    ...Object.entries(source.cfg?.plantillas ?? {}),
  ]);
  const weeks: RitmoWeek[] = [];
  const staff = source.agentes.map((person) => ({
    id: person.id,
    name: person.nombre?.trim() || person.nombreCompleto?.trim() || "Colaborador sin nombre",
    roles: person.cargos?.map((role) => role.trim()).filter(Boolean) ?? [],
    joined: person.ingreso || undefined,
    left: person.baja || undefined,
  }));
  const names = new Map(staff.map(({ id, name }) => [id, name]));

  for (const [start, value] of Object.entries(source.semanas)) {
    if (!isMonday(start)) continue;
    const week = savedWeek.safeParse(value);
    if (!week.success) {
      throw new Error("El panel devolvió una semana incompleta. Volvé a intentar.");
    }
    if (week.data._draft) continue;
    const { filas, asig, nov } = week.data;
    const days: RitmoDay[] = Array.from({ length: 7 }, (_, index) => {
      const date = addDays(start, index);
      const shifts = new Map<string, RitmoShift[]>();
      const areas = new Map<string, RitmoDay["areas"][number]["shifts"]>();
      for (const row of filas) {
        if (row.dias && !row.dias.includes(index)) continue;
        const agent = asig[`${row.id}|${index}`];
        const hours = templates.get(row.plantilla);
        const begin = hours && clockTime.test(hours.ini) ? hours.ini : null;
        const end = hours && clockTime.test(hours.fin) ? hours.fin : null;
        const assignment = {
          id: row.id,
          area: row.caja,
          start: begin,
          end,
          overnight: begin !== null && end !== null && end <= begin,
          ...(/\b(?:ext|extras?|extraordinari[oa]s?)\b/i.test(row.plantilla + " " + row.caja) && { extra: true as const }),
        };
        const name = areaLabel(row.caja);
        const slots = areas.get(name) ?? [];
        slots.push({
          ...assignment,
          person:
            agent && !nov[`${agent}|${index}`]
              ? (names.get(agent) ?? "Colaborador sin vincular")
              : undefined,
        });
        areas.set(name, slots);
        if (!agent) continue;
        const existing = shifts.get(agent);
        if (existing) existing.push(assignment);
        else shifts.set(agent, [assignment]);
      }

      const people: RitmoPersonDay[] = [];
      for (const person of source.agentes) {
        const scheduled = shifts.get(person.id) ?? [];
        shifts.delete(person.id);
        const note = nov[`${person.id}|${index}`];
        if (
          !scheduled.length &&
          !note &&
          ((person.ingreso && person.ingreso > date) || (person.baja && person.baja < date))
        ) {
          continue;
        }
        const classes = Array.isArray(person.estudia) ? person.estudia : [person.estudia];
        people.push({
          id: person.id,
          name: names.get(person.id) ?? "Colaborador sin nombre",
          shifts: note
            ? []
            : scheduled.sort((a, b) => (a.start ?? "").localeCompare(b.start ?? "")),
          note: note
            ? Object.hasOwn(dayNotes, note)
              ? dayNotes[note]
              : "No disponible"
            : scheduled.length
              ? undefined
              : classes.includes(String(index))
                ? "Clase"
                : "Libre",
        });
      }

      for (const [id, scheduled] of shifts) {
        people.push({ id, name: "Colaborador sin vincular", shifts: scheduled });
      }
      people.sort((a, b) => {
        const firstShift = a.shifts[0]?.start ?? "99:99";
        const secondShift = b.shifts[0]?.start ?? "99:99";
        return firstShift.localeCompare(secondShift) || a.name.localeCompare(b.name, "es-NI");
      });
      return {
        date,
        people,
        areas: [...areas]
          .sort(
            ([a], [b]) =>
              (areaRank.get(a) ?? areaOrder.length) - (areaRank.get(b) ?? areaOrder.length) ||
              a.localeCompare(b, "es-NI"),
          )
          .map(([name, slots]) => ({
            name,
            shifts: slots.sort((a, b) => (a.start ?? "99:99").localeCompare(b.start ?? "99:99")),
          })),
      };
    });
    weeks.push({ start, days, updatedAt: week.data.actualizado });
  }

  return {
    weeks: weeks.sort((a, b) => b.start.localeCompare(a.start)),
    staff: staff.sort((a, b) => a.name.localeCompare(b.name, "es-NI")),
  };
}

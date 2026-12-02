import { z } from "zod";

const isoDate = /^\d{4}-\d{2}-\d{2}$/;
const clockTime = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const identifier = z.union([z.string(), z.number()]).transform(String);
const template = z.object({ ini: z.string(), fin: z.string() });

const savedWeek = z.object({
  _draft: z.boolean().optional(),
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

export interface RitmoShift {
  id: string;
  area: string;
  start: string | null;
  end: string | null;
  overnight: boolean;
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
}

export interface RitmoWeek {
  start: string;
  days: RitmoDay[];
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
  let source: z.infer<typeof document>;
  try {
    source = document.parse(JSON.parse(content));
  } catch {
    throw new Error("RITMO devolvió un horario en un formato que Vigía no puede leer.");
  }

  const templates = new Map([
    ...Object.entries(defaultTemplates),
    ...Object.entries(source.cfg?.plantillas ?? {}),
  ]);
  const weeks: RitmoWeek[] = [];

  for (const [start, value] of Object.entries(source.semanas)) {
    if (!isMonday(start)) continue;
    const week = savedWeek.safeParse(value);
    if (!week.success) {
      throw new Error(
        "RITMO devolvió una semana incompleta. El horario mostrado sigue sin cambios.",
      );
    }
    if (week.data._draft) continue;
    const { filas, asig, nov } = week.data;
    const days: RitmoDay[] = Array.from({ length: 7 }, (_, index) => {
      const date = addDays(start, index);
      const shifts = new Map<string, RitmoShift[]>();
      for (const row of filas) {
        const agent = asig[`${row.id}|${index}`];
        if (!agent || (row.dias && !row.dias.includes(index))) continue;
        const hours = templates.get(row.plantilla);
        const begin = hours && clockTime.test(hours.ini) ? hours.ini : null;
        const end = hours && clockTime.test(hours.fin) ? hours.fin : null;
        const assignment = {
          id: row.id,
          area: row.caja,
          start: begin,
          end,
          overnight: begin !== null && end !== null && end <= begin,
        };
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
          name: person.nombre?.trim() || person.nombreCompleto?.trim() || "Colaborador sin nombre",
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
      return { date, people };
    });
    weeks.push({ start, days });
  }

  return weeks.sort((a, b) => b.start.localeCompare(a.start));
}

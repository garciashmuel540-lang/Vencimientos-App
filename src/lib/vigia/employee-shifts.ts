import { supabase } from "@/lib/supabase";
import type { RitmoSchedule } from "./ritmo";
import { ritmoToday } from "./ritmo-schedule";

export type PersonalShift = { date: string; start: string; end: string };
type Binding = { employee_id: string; source_person: string };
const date = /^\d{4}-\d{2}-\d{2}$/;
const hour = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export function privateShiftProjection(schedule: RitmoSchedule, personId: string, since = ritmoToday()) {
  const end = new Date(since + "T00:00:00Z");
  end.setUTCDate(end.getUTCDate() + 20);
  const until = end.toISOString().slice(0,10);
  return schedule.weeks.flatMap((week) => week.days.flatMap((day) => {
    if (day.date < since || day.date > until) return [];
    const person = day.people.find((entry) => entry.id === personId);
    if (!person || person.note) return [];
    return person.shifts.flatMap((shift) => !shift.extra && shift.start && shift.end &&
      hour.test(shift.start) && hour.test(shift.end)
      ? [{date:day.date,start:shift.start,end:shift.end}] : []);
  }));
}

function db() {
  if (!supabase) throw new Error("No se pudo conectar con Vigía.");
  return supabase;
}

export async function readPersonalShifts(employee: string, signal?: AbortSignal) {
  let request = db().from("vigia_employee_shifts").select("shifts,updated_at").eq("employee_id",employee);
  if (signal) request = request.abortSignal(signal);
  const { data, error } = await request.maybeSingle();
  if (error) throw new Error("No se pudo consultar tu horario.");
  if (!data) return null;
  const shifts: PersonalShift[] = Array.isArray(data.shifts) ? data.shifts.flatMap((item) =>
    item && date.test(item.date) && hour.test(item.start) && hour.test(item.end)
      ? [{date:item.date,start:item.start,end:item.end}] : []) : [];
  return { shifts, updatedAt: data.updated_at as string };
}

export async function publishPersonalShifts(schedule: RitmoSchedule, person: string, employee: string, bind: boolean) {
  if (!schedule.staff.some((entry) => entry.id === person)) throw new Error("El colaborador no está en ese horario.");
  const { error } = await db().rpc("vigia_publish_employee_shifts", {
    p_employee: employee, p_store: schedule.store, p_person: person,
    p_shifts: privateShiftProjection(schedule,person), p_bind: bind,
  });
  if (error) throw new Error("No se pudieron publicar los turnos.");
}

export async function refreshPersonalShifts(schedule: RitmoSchedule, owner: string) {
  const { data, error } = await db().from("vigia_employee_shift_bindings")
    .select("employee_id,source_person").eq("publisher",owner).eq("source_store",schedule.store);
  if (error) throw new Error("No se pudieron consultar las vinculaciones de turnos.");
  for (const entry of (data ?? []) as Binding[]) {
    if (schedule.staff.some((person) => person.id === entry.source_person))
      await publishPersonalShifts(schedule,entry.source_person,entry.employee_id,false);
  }
}

import { supabase } from "@/lib/supabase";
import type { RitmoSchedule } from "./ritmo";
import { ritmoToday, ritmoWeekStart, type RitmoDay } from "./ritmo-schedule";

const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
export type TeamEntry = { date: string; name: string; area: string | null; start: string | null; end: string | null };
const areaName = /^(?:caja(?:[ -]?\d{1,2})?|g[oó]ndola|compras|mbk|mi ban[ -]?kito|administraci[oó]n|inducci[oó]n|conserjer[ií]a|seguridad(?: interna)?|food service|bodega|piso(?: de venta)?)$/i;
export type TeamSchedule = { store: string; updatedAt: string; entries: TeamEntry[] };

export function projectTeamSchedule(schedule: RitmoSchedule, since = ritmoWeekStart(ritmoToday())): TeamEntry[] {
  const last = new Date(since + "T00:00:00Z");
  last.setUTCDate(last.getUTCDate()+34);
  const until = last.toISOString().slice(0,10);
  const staff = new Map(schedule.staff.map((person) => [person.id,person]));
  return schedule.weeks.flatMap((week) => week.days.flatMap((day) => {
    if (day.date < since || day.date > until) return [];
    return day.people.flatMap((person): TeamEntry[] => {
      const employee = staff.get(person.id);
      if (!employee || (employee.joined && employee.joined > day.date) ||
          (employee.left && employee.left < day.date) || !employee.name.trim()) return [];
      const name = employee.name.trim().slice(0,150);
      const shifts = person.note ? [] : person.shifts.flatMap((shift): TeamEntry[] =>
        !shift.extra && shift.start && shift.end && clock.test(shift.start) && clock.test(shift.end)
        ? [{date:day.date,name,area:areaName.test(shift.area.trim()) ? shift.area.trim() : null,start:shift.start,end:shift.end}]
        : []);
      return shifts.length ? shifts : [{date:day.date,name,area:null,start:null,end:null}];
    });
  })).sort((a,b)=>a.date.localeCompare(b.date)||a.name.localeCompare(b.name,"es-NI")||(a.start??"").localeCompare(b.start??""));
}

export async function publishTeamSchedule(schedule: RitmoSchedule) {
  if (!supabase || !schedule.weeks.length) return;
  const {error} = await supabase.rpc("vigia_publish_team_shifts",{
    p_store:schedule.store,p_label:schedule.storeName.trim().slice(0,100)||schedule.store,
    p_entries:projectTeamSchedule(schedule),
  });
  if (error) throw new Error("No se pudo publicar el horario del equipo.");
}

export async function readTeamSchedule(signal: AbortSignal): Promise<TeamSchedule | null> {
  if (!supabase) throw new Error("No se pudo conectar a Vigía.");
  const {data,error}=await supabase.rpc("vigia_read_team_shifts").abortSignal(signal);
  if (error) throw new Error("No se pudo leer el horario de tu tienda.");
  if (!data) return null;
  const entries:TeamEntry[]=Array.isArray(data.entries)?(data.entries as TeamEntry[]).flatMap((e)=>
    e && typeof e.name==="string" && e.name.trim() && datePattern.test(e.date) &&
    ((e.start===null && e.end===null) || (typeof e.start==="string" && typeof e.end==="string" && clock.test(e.start) && clock.test(e.end)))
      ? [{date:e.date,name:e.name,area:typeof e.area==="string"?e.area:null,start:e.start,end:e.end}]
      : []):[];
  return {store:String(data.store),updatedAt:String(data.updatedAt),entries};
}

export function teamShiftDay(date: string, entries: TeamEntry[]): RitmoDay {
  const areas = new Map<string,RitmoDay["areas"][number]["shifts"]>();
  for(const [index,entry] of entries.entries()){
    if(entry.date!==date || !entry.start || !entry.end) continue;
    const name = entry.area || "Turnos";
    const group = areas.get(name)??[];
    group.push({id:String(index),person:entry.name,area:name,start:entry.start,end:entry.end,overnight:entry.end<entry.start});
    areas.set(name,group);
  }
  return {date,people:[],areas:[...areas].map(([name,shifts])=>({name,shifts}))};
}

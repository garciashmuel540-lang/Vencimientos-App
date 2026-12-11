import { AdminOnlyNotice } from "@/components/admin-only-notice";
import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { DailyShiftList, ScheduleSections } from "@/components/pages/ritmo-schedule-page";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { readTeamSchedule, teamShiftDay, type TeamSchedule } from "@/lib/vigia/team-shifts";
import { ritmoToday, ritmoWeekStart } from "@/lib/vigia/ritmo-schedule";
import { useSidebarStore } from "@/lib/vigia/sidebar";

const dayFormat = new Intl.DateTimeFormat("es-NI",{weekday:"long",day:"numeric",month:"short",timeZone:"UTC"});
const dayLabel = (key: string) => dayFormat.format(new Date(key+"T00:00:00Z"));

export function TeamShiftPage({ weekly = false }: { weekly?: boolean }) {
  const menu = useSidebarStore((state) => state.setOpen);
  const today = ritmoToday();
  const [restricted,setRestricted] = useState<string>();
  const [data,setData] = useState<TeamSchedule | null>();
  const [error,setError] = useState(false);
  const [revision,setRevision] = useState(0);
  const [week,setWeek] = useState("");
  const [selected,setSelected] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    setError(false);
    void readTeamSchedule(controller.signal).then((value) => {
      if (!controller.signal.aborted) setData(value);
    }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  },[revision]);

  const dates = [...new Set(data?.entries.map((entry)=>entry.date)??[])].sort();
  const weeks = [...new Set(dates.map(ritmoWeekStart))];
  const activeWeek = weeks.includes(week) ? week
    : weeks.includes(ritmoWeekStart(today)) ? ritmoWeekStart(today) : weeks[0];
  const days = dates.filter((date)=>ritmoWeekStart(date)===activeWeek);
  const date = weekly ? days.includes(selected) ? selected : days.includes(today) ? today : days[0] ?? today : today;
  const day = teamShiftDay(date,data?.entries??[]);
  const scheduled = new Set((data?.entries??[]).filter((row)=>row.date===date&&row.start).map((row)=>row.name));
  const noShift = [...new Set((data?.entries??[]).filter((row)=>row.date===date&&!row.start&&!scheduled.has(row.name)).map((row)=>row.name))];

  return <main>
    <PageHeader title={weekly ? "Horario semanal" : "Mi turno"}
      description={weekly ? "Turnos publicados por el administrador de la tienda." : "Horario del equipo para la jornada de hoy."}
      onMenuClick={() => menu(true)} />
    <div className="grid gap-4 px-4 pb-8">
      <Button type="button" variant="outline" className="justify-self-start" onClick={() => setRevision((n)=>n+1)}>Volver a consultar</Button>
      {weekly && <ScheduleSections selected="schedule" restricted
        onSelect={(id,title)=>{ if (id !== "schedule") setRestricted(title); }} />}
      <Card className="grid gap-3 p-3 sm:p-4">
        <h2 className="text-xl font-bold">{weekly ? "Turnos por día" : "Horario de hoy"}</h2>
        {data && <p className="text-sm text-muted-foreground">RITMO · {data.store}</p>}
        {error ? <p role="status">No se pudo consultar el horario.</p> : data === undefined ?
          <p role="status">Consultando el horario…</p> : data === null ?
          <p role="status">El administrador todavía no publicó el horario de tu tienda.</p> : <>
            {weekly && weeks.length>0 && <div className="grid gap-2 sm:grid-cols-2">
              <label className="grid gap-1 text-sm">Semana
                <select aria-label="Semana" className="min-h-11 rounded-md border bg-card px-2" value={activeWeek}
                  onChange={(event)=>{setWeek(event.target.value);setSelected("");}}>
                  {weeks.map((value)=><option key={value} value={value}>Desde {dayLabel(value)}</option>)}
                </select>
              </label>
              <label className="grid gap-1 text-sm">Día
                <select aria-label="Día" className="min-h-11 rounded-md border bg-card px-2" value={date} onChange={(event)=>setSelected(event.target.value)}>
                  {days.map((value)=><option key={value} value={value}>{dayLabel(value)}</option>)}
                </select>
              </label>
            </div>}
            {day.areas.length>0 ? <DailyShiftList day={day} /> : <p>No hay turnos publicados para este día.</p>}
            {noShift.length>0 && <details className="rounded-lg border bg-card px-3 py-2">
              <summary className="cursor-pointer font-medium">Sin turno programado ({noShift.length})</summary>
              <ul className="divide-y">{noShift.map((name)=><li key={name} className="py-2">{name}</li>)}</ul>
            </details>}
          </>}
        <Button asChild variant="outline" className="justify-self-start">
          {weekly ? <Link to="/mi-turno">Abrir Mi turno</Link> : <Link to="/horarios">Abrir Horario semanal</Link>}
        </Button>
      </Card>
    </div>
    {restricted && <AdminOnlyNotice section={restricted} onClose={() => setRestricted(undefined)} />}
  </main>;
}

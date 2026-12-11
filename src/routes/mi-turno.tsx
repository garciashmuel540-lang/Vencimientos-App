import { readPersonalShifts } from "@/lib/vigia/employee-shifts";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { DailyShiftList } from "@/components/pages/ritmo-schedule-page";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { WorkspacePortalLink } from "@/components/workspace-portal-link";
import { useSupabaseAuth } from "@/lib/auth/supabase-auth";
import { queryRitmoChat } from "@/lib/vigia/ai/ritmo-chat-source";
import { RITMO_PANEL, type RitmoSchedule } from "@/lib/vigia/ritmo";
import { ritmoToday } from "@/lib/vigia/ritmo-schedule";
import { useSidebarStore } from "@/lib/vigia/sidebar";
import { readWorkspaceTurn } from "@/lib/vigia/workspace-turn";

export const Route = createFileRoute("/mi-turno")({ component: MyShiftRoute });

const localTime = new Intl.DateTimeFormat("es-NI", {
  dateStyle: "medium", timeStyle: "short", timeZone: "America/Managua",
});

function MyShiftRoute() {
  const { user, loading } = useSupabaseAuth();
  if (loading) return <p className="p-4" role="status">Verificando permisos…</p>;
  if (user && !user.isAdmin) return <EmployeeShift key={user.id} owner={user.id} />;
  return <MyShift key={user?.id} owner={user?.id} />;
}

function EmployeeShift({ owner }: { owner: string }) {
  const menu = useSidebarStore((state) => state.setOpen);
  const [result, setResult] = useState<Awaited<ReturnType<typeof readPersonalShifts>>>();
  const [fail, setFail] = useState(false);
  const [revision, setRevision] = useState(0);
  const today = ritmoToday();
  useEffect(() => {
    const controller = new AbortController();
    setFail(false);
    void readPersonalShifts(owner,controller.signal).then((value) => {
      if (!controller.signal.aborted) setResult(value);
    }).catch(() => { if (!controller.signal.aborted) setFail(true); });
    return () => controller.abort();
  },[owner,revision]);
  const shifts = result?.shifts.filter((row) => row.date >= today) ?? [];
  return <main>
    <PageHeader title="Mi turno" onMenuClick={() => menu(true)} />
    <div className="grid gap-3 px-4 pb-8">
      <Button type="button" variant="outline" className="justify-self-start" onClick={() => setRevision((n) => n + 1)}>Volver a consultar</Button>
      <Card className="grid gap-2 p-4">
        <h2 className="text-xl font-bold">Mis turnos</h2>
        {fail ? <p role="status">No se pudo consultar el horario.</p> :
          !result ? <p role="status">{result === null ? "Tu cuenta aún no tiene turnos publicados por el administrador." : "Consultando tu horario…"}</p>
          : shifts.length ? <ul className="divide-y">{shifts.map((row,index) =>
            <li key={index} className="flex justify-between gap-2 py-2">
              <span>{row.date === today ? "Hoy" : new Intl.DateTimeFormat("es-NI",{ dateStyle:"medium",timeZone:"UTC" }).format(new Date(row.date + "T00:00:00Z"))}</span>
              <b className="tabular-nums">{row.start}–{row.end}{row.end < row.start ? " (+1 día)" : ""}</b>
            </li>
          )}</ul> : <p>No tenés próximos turnos publicados.</p>}
      </Card>
    </div>
  </main>;
}

function MyShift({ owner }: { owner?: string }) {
  const openMenu = useSidebarStore((state) => state.setOpen);
  const [schedule, setSchedule] = useState<RitmoSchedule | null>();
  const [workspace, setWorkspace] = useState<Awaited<ReturnType<typeof readWorkspaceTurn>>>();
  const [revision, setRevision] = useState(0);
  const [scheduleError, setScheduleError] = useState(false);
  const [workspaceError, setWorkspaceError] = useState(false);
  const today = ritmoToday();

  useEffect(() => {
    const controller = new AbortController();
    setSchedule(undefined);
    setWorkspace(undefined);
    setScheduleError(false);
    setWorkspaceError(false);
    if (!owner) return;
    const { signal } = controller;
    void queryRitmoChat(owner, signal).then((data) => {
      if (!signal.aborted) setSchedule(data.status === "ready" ? data.schedule : null);
    }).catch(() => { if (!signal.aborted) setScheduleError(true); });
    void readWorkspaceTurn(owner, signal).then((data) => {
      if (!signal.aborted) setWorkspace(data);
    }).catch(() => { if (!signal.aborted) setWorkspaceError(true); });
    return () => controller.abort();
  }, [owner, revision, today]);

  const day = schedule?.weeks.flatMap((week) => week.days).find((entry) => entry.date === today);
  return <main>
    <PageHeader title="Mi turno" description="Horario, pendientes y avisos para la jornada de hoy." onMenuClick={() => openMenu(true)} />
    <div className="grid gap-4 px-4 pb-8">
      {!owner ? <Link className="text-primary underline" to="/login">Iniciá sesión para ver tu turno</Link> : <>
        <Button className="justify-self-start" variant="outline" onClick={() => setRevision((n) => n + 1)}>Volver a consultar</Button>
        <Card className="grid gap-2 p-3 sm:p-4">
          <h2 className="text-xl font-bold">Horario de hoy</h2>
          {schedule && <p className="text-sm text-muted-foreground">
            RITMO · {schedule.storeName} · Consultado el {localTime.format(new Date(schedule.checkedAt))}
          </p>}
          {day?.areas.length ? <details open className="min-w-0">
            <summary className="cursor-pointer py-2 font-bold">Turnos por área</summary>
            <DailyShiftList day={day} />
          </details> : <p role="status">{scheduleError ? "No se pudo consultar RITMO."
            : schedule === undefined ? "Consultando RITMO…"
              : schedule ? "No hay turnos guardados para hoy." : "Conectá tu cuenta y seleccioná tu tienda en Horarios."}</p>}
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline"><Link to="/horarios">Abrir Horario semanal</Link></Button>
            <Button asChild variant="ghost"><a href={RITMO_PANEL} target="_blank" rel="noreferrer">Abrir RITMO</a></Button>
          </div>
        </Card>
        {!workspace && <p role="status">{workspaceError ? "No se pudo consultar Workspace."
          : workspace === undefined ? "Consultando Workspace…" : "Conectá una cuenta de Workspace identificada con una tienda."}{" "}
          {(workspaceError || workspace === null) && <Link className="text-primary underline" to="/workspace-precios" search={{ verificar: true }}>Verificar conexión</Link>}
        </p>}
        {workspace && <p className="text-sm text-muted-foreground">Workspace · {workspace.store} · Consultado el {localTime.format(workspace.at)}</p>}
        <div className="grid items-start gap-4 md:grid-cols-2">
          <Card className="grid gap-2 p-4">
            <h2 className="text-xl font-bold">Pendientes de hoy</h2>
            {workspace && (workspace.pending ? workspace.pending.length ? <ul className="divide-y">
              {workspace.pending.map((name, index) => <li key={index} className="py-2">{name}</li>)}
            </ul> : <p>El checklist diario está completo.</p> : <p>El checklist no se pudo verificar.</p>)}
            <Button asChild variant="outline" className="justify-self-start"><WorkspacePortalLink path="/checklist">Abrir checklist</WorkspacePortalLink></Button>
          </Card>
          <Card className="grid gap-2 p-4">
            <h2 className="text-xl font-bold">Avisos recientes</h2>
            {workspace && (workspace.board ? workspace.board.entries.length ? <ul className="divide-y">
              {workspace.board.entries.slice(0, 5).map(({ row, source }, index) => <li key={index} className="grid gap-1 py-2">
                <p className="text-sm text-muted-foreground">{source} · {localTime.format(new Date(row.created_at))}</p>
                <p className="wrap-break-word whitespace-pre-line">{row.texto?.slice(0, 450) || "Aviso con imagen"}{row.texto && row.texto.length > 450 ? "…" : ""}</p>
              </li>)}
            </ul> : <p>No hay avisos activos.</p> : <p>La pizarra no se pudo verificar.</p>)}
            <Button asChild variant="outline" className="justify-self-start"><WorkspacePortalLink path="/dashboard">Abrir pizarra</WorkspacePortalLink></Button>
          </Card>
        </div>
      </>}
    </div>
  </main>;
}

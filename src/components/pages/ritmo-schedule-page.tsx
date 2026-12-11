import { EmployeeShiftPublish } from "@/components/pages/employee-shift-publish";
import { registerRitmoChat } from "@/lib/vigia/ai/ritmo-chat";
import {
  CalendarDays,
  ClipboardList,
  History,
  ListChecks,
  Lock,
  Moon,
  RefreshCw,
  Sun,
  UserRoundX,
  Users,
  Wallet,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { PanelDetails, PanelLink } from "@/components/pages/ritmo-panel-details";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import {
  connectRitmo,
  loadRitmoSchedule,
  renewRitmo,
  RitmoAccessError,
  RitmoSessionExpiredError,
  type RitmoSchedule,
  type RitmoSession,
} from "@/lib/vigia/ritmo";
import {
  disconnectRitmoSession,
  readRitmoSession,
  replaceRitmoSession,
  saveRitmoSession,
  selectRitmoSessionStore,
  type SavedRitmoSession,
} from "@/lib/vigia/ritmo-session";
import {
  ritmoToday,
  ritmoWeekEnd,
  ritmoWeekStart,
  type RitmoDay,
  type RitmoStaff,
} from "@/lib/vigia/ritmo-schedule";
import { useSidebarStore } from "@/lib/vigia/sidebar";

const shortDate = new Intl.DateTimeFormat("es-NI", { dateStyle: "medium", timeZone: "UTC" });
const dayLabel = new Intl.DateTimeFormat("es-NI", {
  weekday: "long",
  day: "numeric",
  month: "long",
  timeZone: "UTC",
});
const shortDay = new Intl.DateTimeFormat("es-NI", { weekday: "short", timeZone: "UTC" });
const fetchedAt = new Intl.DateTimeFormat("es-NI", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "America/Managua",
});
const asDate = (date: string) => new Date(`${date}T00:00:00Z`);
const rangeLabel = (start: string) =>
  `${shortDate.format(asDate(start))} – ${shortDate.format(asDate(ritmoWeekEnd(start)))}`;
const selectStyle = "min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm";

const sections = [
  { id: "schedule", title: "Turnos", icon: CalendarDays },
  { id: "staff", title: "Personal", icon: Users },
  { id: "notes", title: "Novedades", icon: ListChecks },
  { id: "history", title: "Historial", icon: History },
  { id: "payroll", title: "Planilla y entregas", icon: ClipboardList },
  { id: "allowance", title: "Viáticos", icon: Wallet },
] as const;
type Section = (typeof sections)[number]["id"];

export function ScheduleSections({ selected, onSelect, restricted = false }: {
  selected: Section;
  onSelect: (id: Section, title: string) => void;
  restricted?: boolean;
}) {
  return <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6"
    role="group" aria-label="Apartados del horario">
    {sections.map(({id,title,icon:Icon}) => (
      <button key={id} type="button" aria-pressed={id === selected}
        aria-haspopup={restricted && id !== "schedule" ? "dialog" : undefined}
        className={cn("flex min-h-11 items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm font-medium",
          id === selected ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-muted")}
        onClick={() => onSelect(id,title)}>
        <Icon className="size-4 shrink-0" aria-hidden="true" />
        <span className="flex-1">{title}</span>
        {restricted && id !== "schedule" && <Lock className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />}
      </button>
    ))}
  </div>;
}

interface ActiveRitmoConnection {
  access: RitmoSession;
  saved: SavedRitmoSession | null;
}

export function RitmoSchedulePage({ owner }: { owner: string }) {
  const openMenu = useSidebarStore((state) => state.setOpen);
  const session = useRef<ActiveRitmoConnection | null>(null);
  const pending = useRef<AbortController | null>(null);
  const [stores, setStores] = useState<string[]>([]);
  const [store, setStore] = useState("");
  const [schedule, setSchedule] = useState<RitmoSchedule | null>(null);
  const [selectedWeek, setSelectedWeek] = useState("");
  const [selectedDay, setSelectedDay] = useState<number | null>(null);
  const [section, setSection] = useState<Section>("schedule");
  const [restoring, setRestoring] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const today = ritmoToday();
  const currentWeek = ritmoWeekStart(today);
  const weeks = schedule?.weeks ?? [];
  const weekStart = weeks.some((week) => week.start === selectedWeek) ? selectedWeek : currentWeek;
  const week = weeks.find((entry) => entry.start === weekStart);
  const dayIndex =
    selectedDay ?? Math.max(0, week?.days.findIndex((day) => day.date === today) ?? 0);
  const day = week?.days[dayIndex];

  const clearConnection = useCallback(() => {
    session.current = null;
    setRestoring(false);
    setStores([]);
    setStore("");
    setSchedule(null);
    setSelectedWeek("");
    setSelectedDay(null);
    setSection("schedule");
  }, []);

  const run = useCallback(
    async (operation: (signal: AbortSignal) => Promise<void>) => {
      if (pending.current) return;
      const previous = readRitmoSession(owner);
      const controller = new AbortController();
      pending.current = controller;
      setBusy(true);
      setError("");
      try {
        await operation(controller.signal);
      } catch (cause) {
        if (controller.signal.aborted) return;
        if (cause instanceof RitmoAccessError) {
          const saved = session.current?.saved ?? previous;
          if (saved) disconnectRitmoSession(owner, saved.refreshToken);
          clearConnection();
        }
        setError(cause instanceof Error ? cause.message : "No se pudo consultar el horario.");
      } finally {
        if (pending.current === controller) {
          pending.current = null;
          setBusy(false);
        }
      }
    },
    [clearConnection, owner],
  );

  const renew = useCallback(async (current: ActiveRitmoConnection, signal: AbortSignal) => {
    const access = await renewRitmo(current.access, signal);
    if (signal.aborted) return null;
    const saved = current.saved ? replaceRitmoSession(current.saved, access) : null;
    const updated = { access, saved };
    session.current = updated;
    setStores(access.stores);
    return updated;
  }, []);

  const refresh = useCallback(
    async (code: string, signal: AbortSignal) => {
      let current = session.current;
      if (!current) return;
      const expired = current.access.expiresAt <= Date.now();
      if (expired) current = await renew(current, signal);
      if (!current || signal.aborted) return;

      let fresh: RitmoSchedule;
      try {
        fresh = await loadRitmoSchedule(current.access, code, signal);
      } catch (cause) {
        if (expired || signal.aborted || !(cause instanceof RitmoSessionExpiredError)) throw cause;
        const renewed = await renew(current, signal);
        if (!renewed) return;
        fresh = await loadRitmoSchedule(renewed.access, code, signal);
      }
      if (!signal.aborted) setSchedule(fresh);
    },
    [renew],
  );

  const openConnection = useCallback(
    async (access: RitmoSession, saved: SavedRitmoSession | null, signal: AbortSignal) => {
      session.current = { access, saved };
      setRestoring(false);
      setStores(access.stores);
      const assignedStore = access.stores.length === 1 ? access.stores[0]
        : saved?.store && access.stores.includes(saved.store) ? saved.store : "";
      if (assignedStore) {
        setStore(assignedStore);
        await refresh(assignedStore, signal);
      }
    },
    [refresh],
  );

  const restore = useCallback(() => {
    const saved = readRitmoSession(owner);
    if (!saved) {
      setRestoring(false);
      return;
    }
    void run(async (signal) => {
      const access = await renewRitmo(saved, signal);
      if (signal.aborted) return;
      await openConnection(access, replaceRitmoSession(saved, access), signal);
    });
  }, [openConnection, owner, run]);

  useEffect(() => {
    restore();
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [restore]);

  function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const password = event.currentTarget.elements.namedItem("password");
    if (password instanceof HTMLInputElement) password.value = "";
    void run(async (signal) => {
      const access = await connectRitmo(
        String(form.get("email") ?? ""),
        String(form.get("password") ?? ""),
        signal,
      );
      if (signal.aborted) return;
      const saved = saveRitmoSession(owner, access, form.has("rememberRitmo"));
      await openConnection(access, saved, signal);
    });
  }

  function chooseStore(code: string) {
    if (!session.current || pending.current) return;
    setStore(code);
    setSchedule(null);
    setSelectedWeek("");
    setSelectedDay(null);
    void run(async (signal) => {
      if (!session.current?.access.stores.includes(code)) return;
      await refresh(code, signal);
      if (!signal.aborted) selectRitmoSessionStore(owner, code);
    });
  }

  function update() {
    if (session.current && store) void run((signal) => refresh(store, signal));
  }

  useEffect(
    () => registerRitmoChat(owner, () => ({
      schedule,
      account: session.current?.access.email,
      status: restoring || busy ? "loading"
        : !session.current ? "connect"
        : !store ? "choose-store"
        : schedule && Date.now() < session.current.access.expiresAt ? "ready" : "retry",
    })),
    [owner, schedule, restoring, busy, store],
  );

  const getAccess = useCallback(() => session.current?.access, []);

  function disconnect() {
    pending.current?.abort();
    pending.current = null;
    disconnectRitmoSession(owner);
    clearConnection();
    setError("");
    setBusy(false);
  }

  const weekOptions = [
    currentWeek,
    ...weeks.map((entry) => entry.start).filter((start) => start !== currentWeek),
  ];
  const sourceDate = schedule?.updatedAt ? new Date(schedule.updatedAt) : undefined;
  const usesWeek =
    section === "schedule" ||
    section === "notes" ||
    section === "payroll" ||
    section === "allowance";
  const usesDay = section === "schedule" || section === "notes" || section === "payroll";
  const selectedDate = day?.date ?? today;

  return (
    <main>
      <PageHeader title="Horario semanal" onMenuClick={() => openMenu(true)} />
      <div className="grid gap-4 px-4 pb-6">
        {!stores.length && restoring ? (
          <Card className="grid w-full max-w-md gap-3 p-4">
            <h2 className="text-lg font-semibold">Conectar horario</h2>
            <p role="status" className="text-sm text-muted-foreground">
              {busy || !error ? "Abriendo la sesión guardada…" : "La sesión sigue guardada."}
            </p>
            {!busy && error && (
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" onClick={restore}>
                  Reintentar conexión
                </Button>
                <Button type="button" variant="ghost" onClick={disconnect}>
                  Desconectar horario
                </Button>
              </div>
            )}
          </Card>
        ) : !stores.length ? (
          <Card className="grid w-full max-w-md gap-4 p-4">
            <form className="grid gap-3" onSubmit={signIn}>
              <h2 className="text-lg font-semibold">Conectar horario</h2>
              <p className="text-sm text-muted-foreground">
                Ingresá con tu cuenta del panel de horarios para consultar la información de tu
                tienda.
              </p>
              <div className="grid gap-1.5">
                <Label htmlFor="ritmo-email">Correo</Label>
                <Input
                  id="ritmo-email"
                  name="email"
                  type="email"
                  autoComplete="section-ritmo username"
                  disabled={busy}
                  required
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="ritmo-password">Contraseña</Label>
                <Input
                  id="ritmo-password"
                  name="password"
                  type="password"
                  autoComplete="section-ritmo current-password"
                  disabled={busy}
                  required
                />
              </div>
              <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
                <input
                  type="checkbox"
                  name="rememberRitmo"
                  className="size-4 shrink-0 accent-primary"
                  disabled={busy}
                />
                Recordar esta conexión al volver a mi cuenta
              </label>
              <Button type="submit" disabled={busy}>
                {busy ? "Conectando…" : "Cargar horario semanal"}
              </Button>
            </form>
            <PanelLink />
          </Card>
        ) : (
          <Card className="grid gap-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="min-w-0 break-words text-lg font-semibold">
                {schedule?.storeName || (store ? `Tienda ${store}` : "Elegí una tienda")}
              </h2>
              <Button
                type="button"
                variant="outline"
                className="min-h-11"
                disabled={!store || busy}
                onClick={update}
              >
                <RefreshCw
                  className={cn("size-4", busy && "motion-safe:animate-spin")}
                  aria-hidden="true"
                />
                Actualizar horario
              </Button>
            </div>
            {stores.length > 1 && (
              <div className="grid gap-1.5">
                <Label htmlFor="ritmo-store">Tienda</Label>
                <select
                  id="ritmo-store"
                  className={selectStyle}
                  value={store}
                  disabled={busy}
                  onChange={(e) => chooseStore(e.target.value)}
                >
                  <option value="" disabled>
                    Seleccioná una tienda
                  </option>
                  {stores.map((code) => (
                    <option key={code} value={code}>
                      {code}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <p role="status" className="text-sm text-muted-foreground">
              {busy
                ? "Consultando el horario…"
                : schedule && (
                    <>
                      {error ? "Última consulta correcta" : "Última consulta"}{" "}
                      {fetchedAt.format(new Date(schedule.checkedAt))}
                      {sourceDate && !Number.isNaN(sourceDate.getTime()) && (
                        <span className="block">
                          Último cambio en el panel el {fetchedAt.format(sourceDate)}
                        </span>
                      )}
                    </>
                  )}
            </p>
            <div className="flex flex-wrap items-center justify-between gap-x-2">
              <PanelLink label="Abrir panel completo" />
              <Button type="button" variant="ghost" className="min-h-11 px-2" onClick={disconnect}>
                Desconectar horario
              </Button>
            </div>
          </Card>
        )}

        {error && (
          <p role="alert" className="text-sm font-medium text-bad">
            {error}
          </p>
        )}
        {schedule && (
          <>
            <EmployeeShiftPublish key={schedule.store} schedule={schedule} owner={owner} />
            <ScheduleSections selected={section} onSelect={setSection} />
            {usesWeek && (
              <Card className="grid min-w-0 gap-3 p-3">
                <div className="grid gap-1.5">
                  <Label htmlFor="ritmo-week">Semana</Label>
                  <select
                    id="ritmo-week"
                    className={selectStyle}
                    value={weekStart}
                    onChange={(e) => {
                      setSelectedWeek(e.target.value);
                      setSelectedDay(null);
                    }}
                  >
                    {weekOptions.map((start) => (
                      <option key={start} value={start}>
                        {start === currentWeek ? "Esta semana · " : ""}
                        {rangeLabel(start)}
                      </option>
                    ))}
                  </select>
                </div>
                {week && usesDay && (
                  <div
                    className="grid grid-cols-7 gap-1"
                    role="group"
                    aria-label="Días de la semana"
                  >
                    {week.days.map(({ date }, index) => (
                      <button
                        key={date}
                        type="button"
                        className={cn(
                          "grid min-h-11 min-w-0 place-content-center rounded-lg text-center text-sm font-medium",
                          index === dayIndex
                            ? "bg-primary text-primary-foreground"
                            : "hover:bg-muted",
                        )}
                        aria-pressed={index === dayIndex}
                        aria-label={dayLabel.format(asDate(date))}
                        onClick={() => setSelectedDay(index)}
                      >
                        <span>{shortDay.format(asDate(date)).replace(/\.$/, "")}</span>
                        <span className="tabular-nums">{Number(date.slice(-2))}</span>
                      </button>
                    ))}
                  </div>
                )}
              </Card>
            )}
            {section === "schedule" &&
              (day ? <DaySchedule day={day} onNotes={() => setSection("notes")} /> : <EmptyWeek />)}
            {section === "notes" && (day ? <DayNotes day={day} /> : <EmptyWeek />)}
            {section === "staff" && <StaffList staff={schedule.staff} today={today} />}
            {section === "history" && (
              <Card className="p-4">
                <h2 className="text-lg font-semibold">Semanas guardadas</h2>
                {weeks.length ? (
                  <ul className="divide-y divide-border">
                    {weeks.map((entry) => (
                      <li
                        key={entry.start}
                        className="flex flex-wrap items-center justify-between gap-2 py-3"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-medium">{rangeLabel(entry.start)}</p>
                          {entry.updatedAt && Number.isFinite(Date.parse(entry.updatedAt)) && (
                            <p className="text-sm text-muted-foreground">
                              Guardada el {fetchedAt.format(new Date(entry.updatedAt))}
                            </p>
                          )}
                        </div>
                        <Button
                          type="button"
                          variant="outline"
                          aria-label={`Ver turnos del ${rangeLabel(entry.start)}`}
                          onClick={() => {
                            setSelectedWeek(entry.start);
                            setSelectedDay(null);
                            setSection("schedule");
                          }}
                        >
                          Ver turnos
                        </Button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-2 text-sm text-muted-foreground">
                    Todavía no hay semanas guardadas.
                  </p>
                )}
              </Card>
            )}
            {(section === "payroll" || section === "allowance") && (
              <PanelDetails
                key={`${section}/${schedule.store}/${section === "payroll" ? selectedDate : weekStart}/${schedule.checkedAt}`}
                section={section}
                store={schedule.store}
                date={selectedDate}
                week={weekStart}
                getAccess={getAccess}
                onUpdate={update}
                busy={busy}
              />
            )}
          </>
        )}
      </div>
    </main>
  );
}

function EmptyWeek() {
  return (
    <Card className="p-4 text-sm text-muted-foreground">
      No hay un horario guardado para esta semana.
    </Card>
  );
}

function DaySchedule({ day, onNotes }: { day: RitmoDay; onNotes: () => void }) {
  const notes = day.people.filter((person) => person.note).length;
  return (
    <section className="grid gap-3" aria-label="Turnos por área">
      <div className="flex flex-wrap items-center justify-between gap-x-2">
        <div>
          <h2 className="text-xl font-bold">Turnos por área</h2>
          <p className="text-sm text-muted-foreground first-letter:uppercase">
            {dayLabel.format(asDate(day.date))}
          </p>
        </div>
        {notes > 0 && (
          <Button type="button" variant="outline" className="min-h-11 text-primary" onClick={onNotes}>
            Ver novedades ({notes})
          </Button>
        )}
      </div>
      {day.areas.length ? (
        <DailyShiftList day={day} />
      ) : (
        <Card className="p-4 text-sm text-muted-foreground">No hay turnos para este día.</Card>
      )}
    </section>
  );
}

const shiftGroups = [
  { key: "am", label: "Turno AM", icon: Sun },
  { key: "pm", label: "Turno PM", icon: Moon },
  { key: "unknown", label: "Turno sin definir", icon: null },
] as const;

function clockLabel(value: string) {
  const hour = Number(value.slice(0, 2));
  return `${hour % 12 || 12}:${value.slice(3)} ${hour < 12 ? "a. m." : "p. m."}`;
}

export function DailyShiftList({ day }: { day: RitmoDay }) {
  return (
    <div className="grid min-w-0 gap-3" role="group" aria-label="Horario del día por área">
      <div
        aria-hidden="true"
        className="flex items-center gap-3 rounded-t-lg border border-b-primary bg-muted px-3 py-2 text-sm font-bold sm:text-base"
      >
        <span>Turno</span>
        <span>Colaborador</span>
        <span className="ml-auto">Horario</span>
      </div>
      {day.areas.map((area) => {
        const groups: Record<(typeof shiftGroups)[number]["key"], typeof area.shifts> = {
          am: [], pm: [], unknown: [],
        };
        for (const shift of area.shifts) {
          const period = !shift.start ? "unknown" : shift.start < "12:00" ? "am" : "pm";
          groups[period].push(shift);
        }
        const name = area.name === "Mi Ban-Kito" ? "MBK · Mi Ban-Kito" : area.name;

        return (
          <section key={area.name} aria-label={name} className="min-w-0 rounded-lg border bg-card px-3 py-2 text-card-foreground">
            <h3 className="mb-2 text-lg font-bold">{name}</h3>
            {shiftGroups.map(({ key, label, icon: Icon }) => {
              const shifts = groups[key];
              if (!shifts.length) return null;

              return (
                <div className="mb-3 last:mb-0" key={key}>
                  <div className="flex items-center gap-2">
                    <h4 className={cn(
                      "inline-flex items-center gap-1.5 rounded px-2 py-1 text-sm font-bold leading-tight",
                      key === "unknown" ? "bg-muted text-muted-foreground" : "bg-secondary text-secondary-foreground",
                    )}>
                      {Icon && <Icon className="size-4" aria-hidden="true" />}
                      {label}
                    </h4>
                    <span className="flex-1 border-t" aria-hidden="true" />
                  </div>
                  <ul className="mt-1 divide-y divide-border" aria-label={label}>
                    {shifts.map((shift) => (
                      <li key={shift.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2 py-2 text-sm sm:text-base">
                        <div className="flex min-w-0 items-start gap-2">
                          <span aria-hidden="true" className={cn(
                            "inline-flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-bold",
                            shift.person ? "bg-secondary text-secondary-foreground" : "bg-muted text-muted-foreground",
                          )}>
                            {shift.person
                              ? <span className="capitalize">{shift.person.slice(0, 2).toLocaleLowerCase("es-NI")}</span>
                              : <UserRoundX className="size-3.5" />}
                          </span>
                          <span className={cn("min-w-0 wrap-break-word", !shift.person && "text-muted-foreground")}>
                            {shift.person || "Sin asignar"}
                          </span>
                        </div>
                        <div className="text-right text-sm tabular-nums">
                          {shift.start && shift.end ? (
                            <span className="whitespace-nowrap">
                              <time dateTime={shift.start}>{clockLabel(shift.start)}</time>
                              {" – "}
                              <time dateTime={shift.end}>{clockLabel(shift.end)}</time>
                            </span>
                          ) : "Sin horario"}
                          {shift.overnight && <span className="block text-xs text-muted-foreground">Al día siguiente</span>}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </section>
        );
      })}
    </div>
  );
}

function DayNotes({ day }: { day: RitmoDay }) {
  const notes = day.people.filter((person) => person.note);
  return (
    <Card className="p-4">
      <h2 className="text-lg font-semibold">Novedades y descansos</h2>
      <p className="text-sm text-muted-foreground first-letter:uppercase">
        {dayLabel.format(asDate(day.date))}
      </p>
      {notes.length ? (
        <ul className="mt-2 divide-y divide-border">
          {notes.map((person) => (
            <li key={person.id} className="flex flex-wrap justify-between gap-x-4 py-3 text-sm">
              <span className="break-words font-medium">{person.name}</span>
              <span className="text-muted-foreground">{person.note}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-sm text-muted-foreground">
          No hay novedades ni descansos para este día.
        </p>
      )}
    </Card>
  );
}

function StaffList({ staff, today }: { staff: RitmoStaff[]; today: string }) {
  const active: RitmoStaff[] = [];
  const inactive: RitmoStaff[] = [];
  for (const person of staff) {
    if ((person.joined && person.joined > today) || (person.left && person.left < today))
      inactive.push(person);
    else active.push(person);
  }
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {[
        { title: "Personal activo", people: active },
        { title: "Altas programadas y bajas", people: inactive },
      ].map(({ title, people }) => (
        <Card key={title} className="p-4">
          <h2 className="text-lg font-semibold">{title}</h2>
          {people.length ? (
            <ul className="mt-2 divide-y divide-border">
              {people.map((person) => (
                <li key={person.id} className="grid gap-1 py-3 text-sm">
                  <span className="break-words font-medium">{person.name}</span>
                  {person.roles.length > 0 && (
                    <span className="text-muted-foreground">{person.roles.join(" · ")}</span>
                  )}
                  {person.joined && Number.isFinite(asDate(person.joined).getTime()) && (
                    <span className="text-muted-foreground">
                      Ingreso el {shortDate.format(asDate(person.joined))}
                    </span>
                  )}
                  {person.left && Number.isFinite(asDate(person.left).getTime()) && (
                    <span className="text-muted-foreground">
                      Baja el {shortDate.format(asDate(person.left))}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-sm text-muted-foreground">No hay personal en este apartado.</p>
          )}
        </Card>
      ))}
    </div>
  );
}

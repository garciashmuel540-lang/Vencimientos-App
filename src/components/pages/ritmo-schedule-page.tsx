import { ExternalLink, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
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
  RITMO_PANEL,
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
  type SavedRitmoSession,
} from "@/lib/vigia/ritmo-session";
import {
  ritmoToday,
  ritmoWeekEnd,
  ritmoWeekStart,
  type RitmoDay,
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
        setError(cause instanceof Error ? cause.message : "No se pudo consultar RITMO.");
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
      if (access.stores.length === 1) {
        setStore(access.stores[0]);
        await refresh(access.stores[0], signal);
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
    void run((signal) => refresh(code, signal));
  }

  function update() {
    if (session.current && store) void run((signal) => refresh(store, signal));
  }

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

  return (
    <main>
      <PageHeader title="Horario semanal" onMenuClick={() => openMenu(true)} />
      <div className="grid gap-4 px-4 pb-6">
        {!stores.length && restoring ? (
          <Card className="grid w-full max-w-md gap-3 p-4">
            <h2 className="text-lg font-semibold">Conexión con RITMO</h2>
            <p role="status" className="text-sm text-muted-foreground">
              {busy || !error ? "Abriendo la sesión guardada…" : "La sesión sigue guardada."}
            </p>
            {!busy && error && (
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" onClick={restore}>
                  Reintentar conexión
                </Button>
                <Button type="button" variant="ghost" onClick={disconnect}>
                  Desconectar RITMO
                </Button>
              </div>
            )}
          </Card>
        ) : !stores.length ? (
          <Card className="grid w-full max-w-md gap-4 p-4">
            <form className="grid gap-3" onSubmit={signIn}>
              <h2 className="text-lg font-semibold">Conectar con RITMO</h2>
              <p className="text-sm text-muted-foreground">
                Ingresá con tu cuenta de RITMO para consultar los turnos de tu tienda.
              </p>
              <div className="grid gap-1.5">
                <Label htmlFor="ritmo-email">Correo de RITMO</Label>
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
                <Label htmlFor="ritmo-password">Contraseña de RITMO</Label>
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
                Recordar sesión en este dispositivo
              </label>
              <Button type="submit" disabled={busy}>
                {busy ? "Conectando con RITMO…" : "Cargar horario semanal"}
              </Button>
            </form>
            <a
              href={RITMO_PANEL}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-11 w-fit items-center gap-2 text-sm font-medium text-primary underline-offset-4 hover:underline"
            >
              Abrir RITMO <ExternalLink className="size-4" aria-hidden="true" />
            </a>
          </Card>
        ) : (
          <Card className="grid gap-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="min-w-0 break-words text-lg font-semibold">
                {schedule?.storeName || (store ? `Tienda ${store}` : "Elegí una tienda")}
              </h2>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" disabled={!store || busy} onClick={update}>
                  <RefreshCw
                    className={cn("size-4", busy && "motion-safe:animate-spin")}
                    aria-hidden="true"
                  />
                  Actualizar horario
                </Button>
                <Button type="button" variant="ghost" onClick={disconnect}>
                  Desconectar RITMO
                </Button>
              </div>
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
            {schedule && (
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
            )}
            <p role="status" className="text-sm text-muted-foreground">
              {busy
                ? "Consultando el horario en RITMO…"
                : schedule && (
                    <>
                      {error ? "Última consulta correcta" : "Última consulta"}{" "}
                      {fetchedAt.format(new Date(schedule.checkedAt))}
                      {sourceDate && !Number.isNaN(sourceDate.getTime()) && (
                        <span className="block">
                          Guardado en RITMO el {fetchedAt.format(sourceDate)}
                        </span>
                      )}
                    </>
                  )}
            </p>
          </Card>
        )}

        {error && (
          <p role="alert" className="text-sm font-medium text-bad">
            {error}
          </p>
        )}
        {schedule && !week && (
          <Card className="p-4 text-sm text-muted-foreground">
            No hay un horario guardado en RITMO para esta semana.
          </Card>
        )}

        {week && day && (
          <Card className="min-w-0 overflow-hidden">
            <div
              className="flex gap-1 overflow-x-auto border-b border-border p-3"
              role="group"
              aria-label="Días de la semana"
            >
              {week.days.map(({ date }, index) => (
                <button
                  key={date}
                  type="button"
                  className={cn(
                    "grid min-h-11 min-w-11 flex-1 place-content-center rounded-lg px-2 py-1 text-center text-sm font-medium",
                    index === dayIndex ? "bg-primary text-primary-foreground" : "hover:bg-muted",
                  )}
                  aria-pressed={index === dayIndex}
                  aria-label={dayLabel.format(asDate(date))}
                  onClick={() => setSelectedDay(index)}
                >
                  <span>{shortDay.format(asDate(date))}</span>
                  <span className="tabular-nums">{Number(date.slice(-2))}</span>
                </button>
              ))}
            </div>
            <DaySchedule day={day} />
          </Card>
        )}
      </div>
    </main>
  );
}

function DaySchedule({ day }: { day: RitmoDay }) {
  return (
    <section aria-label={dayLabel.format(asDate(day.date))} className="p-4">
      <h2 className="mb-2 font-semibold first-letter:uppercase">
        {dayLabel.format(asDate(day.date))}
      </h2>
      {day.people.length ? (
        <ul className="divide-y divide-border">
          {day.people.map((person) => (
            <li key={person.id} className="grid gap-0.5 py-2.5 text-sm">
              <p className="font-medium break-words">{person.name}</p>
              {person.note && <p className="text-muted-foreground">{person.note}</p>}
              {person.shifts.map((shift) => (
                <p key={shift.id} className="text-muted-foreground">
                  <span className="font-medium tabular-nums text-foreground">
                    {shift.start && shift.end ? `${shift.start}–${shift.end}` : "Hora sin definir"}
                  </span>
                  {shift.overnight && " (día siguiente)"}
                  {shift.area && ` · ${shift.area}`}
                </p>
              ))}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No hay turnos ni novedades para este día.</p>
      )}
    </section>
  );
}

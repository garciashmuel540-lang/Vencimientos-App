import { ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  loadRitmoAllowance,
  loadRitmoPayroll,
  RITMO_PANEL,
  RitmoSessionExpiredError,
  type RitmoSession,
} from "@/lib/vigia/ritmo";
import { ritmoWeekEnd } from "@/lib/vigia/ritmo-schedule";

const shortDate = new Intl.DateTimeFormat("es-NI", { dateStyle: "medium", timeZone: "UTC" });
const fetchedAt = new Intl.DateTimeFormat("es-NI", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "America/Managua",
});
const asDate = (date: string) => new Date(`${date}T00:00:00Z`);
const rangeLabel = (start: string) =>
  `${shortDate.format(asDate(start))} – ${shortDate.format(asDate(ritmoWeekEnd(start)))}`;

export function PanelLink({ label = "Abrir panel de horarios" }: { label?: string }) {
  return (
    <a
      href={RITMO_PANEL}
      target="_blank"
      rel="noreferrer"
      className="inline-flex min-h-11 w-fit items-center gap-2 text-sm font-medium text-primary underline-offset-4 hover:underline"
    >
      {label} <ExternalLink className="size-4" aria-hidden="true" />
    </a>
  );
}

type Details =
  | { section: "payroll"; data: Awaited<ReturnType<typeof loadRitmoPayroll>> }
  | { section: "allowance"; data: Awaited<ReturnType<typeof loadRitmoAllowance>> };

const cordobas = new Intl.NumberFormat("es-NI", { style: "currency", currency: "NIO" });
const displayDate = (value?: string, withTime = false) => {
  if (!value || !Number.isFinite(Date.parse(value))) return undefined;
  return (withTime ? fetchedAt : shortDate).format(new Date(value));
};

export function PanelDetails({
  section,
  store,
  date,
  week,
  getAccess,
  onUpdate,
  busy,
}: {
  section: Details["section"];
  store: string;
  date: string;
  week: string;
  getAccess: () => RitmoSession | undefined;
  onUpdate: () => void;
  busy: boolean;
}) {
  const [details, setDetails] = useState<Details | null>(null);
  const [error, setError] = useState("");
  const period = Number(date.slice(-2)) <= 15 ? "Primera quincena" : "Segunda quincena";

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const access = getAccess();
      if (!access) return;
      try {
        const result: Details =
          section === "payroll"
            ? { section, data: await loadRitmoPayroll(access, store, date, controller.signal) }
            : { section, data: await loadRitmoAllowance(access, store, week, controller.signal) };
        if (!controller.signal.aborted) setDetails(result);
      } catch (cause) {
        if (!controller.signal.aborted) {
          setError(
            cause instanceof RitmoSessionExpiredError
              ? "Tocá Actualizar horario para renovar la sesión."
              : "No se pudo consultar este apartado. Volvé a intentar.",
          );
        }
      }
    }
    void load();
    return () => controller.abort();
  }, [date, getAccess, section, store, week]);

  return (
    <Card className="grid gap-3 p-4">
      <div>
        <h2 className="text-lg font-semibold">
          {section === "payroll" ? "Planilla y entregas" : "Viáticos de Mi Ban-Kito"}
        </h2>
        <p className="text-sm text-muted-foreground">
          {section === "payroll"
            ? `${period} · ${shortDate.format(asDate(date))}`
            : rangeLabel(week)}
        </p>
      </div>
      {error ? (
        <div className="grid gap-2">
          <p role="alert" className="text-sm text-bad">
            {error}
          </p>
          <Button
            type="button"
            variant="outline"
            className="w-fit"
            disabled={busy}
            onClick={onUpdate}
          >
            Reintentar consulta
          </Button>
        </div>
      ) : !details ? (
        <p role="status" className="text-sm text-muted-foreground">
          Consultando el panel…
        </p>
      ) : details.section === "payroll" ? (
        <>
          <DetailRows
            rows={[
              ["Estado de la entrega", details.data.delivery?.estado],
              ["Fecha de entrega", displayDate(details.data.delivery?.fecha?.timestampValue, true)],
              [
                "Hoja de asistencia adjunta",
                typeof details.data.delivery?.asistencia === "boolean"
                  ? details.data.delivery.asistencia
                    ? "Sí"
                    : "No"
                  : undefined,
              ],
              [
                "Límite de entrega",
                displayDate(details.data.calendar?.limite?.timestampValue, true),
              ],
              ["Fecha de planilla", displayDate(details.data.calendar?.fechaPlanilla)],
              ["Horas extra publicadas", details.data.hours?.he],
              ["Horas feriadas publicadas", details.data.hours?.fer],
              ["Semanas pendientes de confirmar", details.data.hours?.faltan],
              ["Aviso de planilla", details.data.calendar?.nota],
            ]}
          />
        </>
      ) : (
        <DetailRows
          rows={[
            [
              "Estado de la solicitud",
              details.data?.solicitado
                ? details.data.aprobado
                  ? "Aprobada"
                  : "Pendiente de aprobación"
                : details.data?.solicitado === false
                  ? "Sin solicitar"
                  : undefined,
            ],
            [
              "Presupuesto semanal",
              details.data?.presupuesto === undefined
                ? undefined
                : cordobas.format(details.data.presupuesto),
            ],
            [
              "Total de la semana",
              details.data?.total === undefined ? undefined : cordobas.format(details.data.total),
            ],
            [
              "Monto solicitado",
              details.data?.montoSol === undefined
                ? undefined
                : cordobas.format(details.data.montoSol),
            ],
            ["Días utilizados", details.data?.diasUsados],
          ]}
        />
      )}
      <PanelLink label="Ver documentos y detalles en el panel" />
    </Card>
  );
}

function DetailRows({ rows }: { rows: [string, string | number | undefined][] }) {
  const visible = rows.filter(([, value]) => value !== undefined && value !== "");
  if (!visible.length)
    return (
      <p className="text-sm text-muted-foreground">
        Este período no tiene datos disponibles en Vigía.
      </p>
    );
  return (
    <dl className="grid gap-x-4 divide-y divide-border sm:grid-cols-2 sm:divide-y-0">
      {visible.map(([label, value]) => (
        <div key={label} className="grid gap-1 py-2.5 text-sm">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="break-words font-medium">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

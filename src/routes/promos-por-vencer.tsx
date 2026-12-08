import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { WorkspacePortalLink } from "@/components/workspace-portal-link";
import { useSupabaseAuth } from "@/lib/auth/supabase-auth";
import { useSidebarStore } from "@/lib/vigia/sidebar";
import { readExpiringWorkspacePromotions } from "@/lib/vigia/workspace-promotions";
import { workspacePriceSession } from "@/lib/vigia/workspace-session";

export const Route = createFileRoute("/promos-por-vencer")({ component: PromotionsPage });

const date = new Intl.DateTimeFormat("es-NI", {
  dateStyle: "medium", timeStyle: "short", timeZone: "America/Managua",
});

function PromotionsPage() {
  const { user } = useSupabaseAuth();
  const openMenu = useSidebarStore((state) => state.setOpen);
  const [days, setDays] = useState(3);
  const [update, setUpdate] = useState(0);
  const [data, setData] = useState<Awaited<ReturnType<typeof readExpiringWorkspacePromotions>>>(null);
  const [busy, setBusy] = useState(true);
  const latest = useRef(0);
  const owner = user?.id;

  useEffect(() => {
    const run = ++latest.current;
    setBusy(true);
    setData(null);
    async function load() {
      const fresh = owner ? await readExpiringWorkspacePromotions(days).catch(() => null) : null;
      if (latest.current !== run) return;
      setData(fresh);
      setBusy(false);
    }
    void load();
    return () => { latest.current++; };
  }, [days, update, owner]);

  return <main>
    <PageHeader title="Promos por vencer" description="Ofertas vigentes que terminan pronto según Workspace." onMenuClick={() => openMenu(true)} />
    <div className="grid gap-4 px-4 pb-8">
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-sm font-bold">
          Vencen
          <select className="min-h-11 rounded-md border bg-card px-3" value={days} onChange={(e) => setDays(Number(e.target.value))}>
            <option value={0}>Hoy</option>
            <option value={3}>Hasta dentro de 3 días</option>
            <option value={7}>Hasta dentro de 7 días</option>
          </select>
        </label>
        <Button variant="outline" disabled={busy} onClick={() => setUpdate((n) => n + 1)}>Actualizar</Button>
        <Button asChild variant="ghost"><WorkspacePortalLink path="/promos-tienda">Ver en Workspace</WorkspacePortalLink></Button>
      </div>
      {busy && <p role="status">Consultando promociones…</p>}
      {!busy && !data && <p role="status">
        {workspacePriceSession() ? "Workspace no devolvió promociones verificables." : <>
          <Link className="text-primary underline" to="/workspace-precios">Conectá Workspace</Link> para ver las promociones.
        </>}
      </p>}
      {data && <>
        <p role="status" className="text-sm text-muted-foreground">
          {data.verified ? "Consultado en Workspace" : "Copia guardada · No se pudo volver a consultar"} · {date.format(data.at)}
        </p>
        {!data.rows.length && <p>No hay promociones que terminen en el período elegido.</p>}
        {data.rows.length > 0 && <Card className="overflow-hidden">
          <table className="editorial-table" aria-label="Promociones vigentes por fecha de finalización">
            <thead><tr><th scope="col">Producto y condición</th><th scope="col">Vigencia</th></tr></thead>
            <tbody>
              {data.rows.map((item, index) => <tr className="align-top" key={`${item.barcode}-${item.end}-${index}`}>
                <td className="wrap-break-word">
                  <p className="font-bold">{item.name || item.barcode}</p>
                  <p className="text-sm text-muted-foreground">{item.barcode}</p>
                  {typeof item.minimum === "number" && item.minimum > 1 && <p>Al llevar {item.minimum}</p>}
                  {/^[0-9]{1,14}$/.test(item.barcode) && <Link className="inline-flex min-h-11 items-center text-primary underline"
                    to="/precio" search={{ codigo: item.barcode }}>Verificar producto<span className="sr-only"> {item.name || item.barcode}</span></Link>}
                </td>
                <td className="text-sm tabular-nums">
                  <p>Desde {date.format(item.start)}</p>
                  <p className="font-bold">Hasta {date.format(item.end)}</p>
                </td>
              </tr>)}
            </tbody>
          </table>
        </Card>}
      </>}
    </div>
  </main>;
}

import { matchesProductSearch, productSearchTerms } from "@/lib/vigia/search-index";
import { useSupabaseAuth } from "@/lib/auth/supabase-auth";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useEffectEvent, useRef, useState, type FormEvent } from "react";
import { WorkspacePortalLink } from "@/components/workspace-portal-link";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useSidebarStore } from "@/lib/vigia/sidebar";
import {
  connectWorkspacePrices,
  readWorkspacePriceHistory,
  watchWorkspacePrices,
  workspacePriceDate,
  workspacePriceBarcode,
  type WorkspacePriceRecord,
} from "@/lib/vigia/workspace-prices";
import { stagePriceLabels } from "@/lib/vigia/price-label-transfer";
import { disconnectWorkspacePrices, workspacePriceSession, workspaceStoreAccount } from "@/lib/vigia/workspace-session";

export const Route = createFileRoute("/workspace-precios")({
  validateSearch: (search: Record<string, unknown>): { verificar?: true } =>
    search.verificar === true || search.verificar === 1 || search.verificar === "1" ? { verificar: true } : {},
  component: WorkspacePricesPage,
});

const amount = (price: number) => (Number.isFinite(price) ? `C$ ${price.toFixed(2)}` : "—");

function WorkspacePricesPage() {
  const openMenu = useSidebarStore((state) => state.setOpen);
  const { user, isAdmin } = useSupabaseAuth();
  const { verificar } = Route.useSearch();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [supplier, setSupplier] = useState("");
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [checkingConnection, setCheckingConnection] = useState(Boolean(verificar));
  const [records, setRecords] = useState<WorkspacePriceRecord[] | null>(null);
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [period, setPeriod] = useState<"today" | "week">("today");
  const [checkedAt, setCheckedAt] = useState<string | null>(null);
  const loading = useRef(false);
  const recordsToken = useRef<string | null>(null);
  const account = connected && user?.id ? workspaceStoreAccount(user.id) : null;
  const verified = Boolean(account?.workspaceRole && account.username);
  const today = workspacePriceDate();
  const periodRows = records?.filter((record) => period === "week" || record.fecha.slice(0, 10) === today);
  const suppliers = [...new Set(periodRows?.map((record) => record.proveedor || "Sin proveedor"))].sort();
  const terms = productSearchTerms(query);
  const grouped = new Map<string, WorkspacePriceRecord[]>();
  for (const record of periodRows ?? []) {
    const provider = record.proveedor || "Sin proveedor";
    if ((supplier && provider !== supplier) || !matchesProductSearch(terms, record.cod, record.descripcion ?? "", "", true)) continue;
    const group = grouped.get(provider) ?? [];
    group.push(record);
    grouped.set(provider, group);
  }
  const picked = new Map<string, WorkspacePriceRecord>();
  for (const record of records ?? []) {
    const code = workspacePriceBarcode(record.cod);
    if (selected.has(code) && !picked.has(code) && Number.isFinite(record.precio_despues) && record.precio_despues > 0)
      picked.set(code, record);
  }

  function queueSelection() {
    if (!user?.id || !connected || !workspacePriceSession()) return;
    stagePriceLabels(user.id, [...picked.values()].map((row) => ({
      barcode: row.cod.trim(), name: row.descripcion || row.cod, brand: "", presentation: "",
      amount: row.precio_despues, copies: 1,
    })));
    void navigate({ to: "/precio", search: { imprimir: true } });
  }

  useEffect(() => {
    if (verificar) setCheckingConnection(true);
  }, [verificar]);

  async function load(credentials?: FormData, automatic = false) {
    if (loading.current) return;
    loading.current = true;
    if (!automatic) setBusy(true);
    setError("");
    try {
      if (credentials) {
        await connectWorkspacePrices(
          String(credentials.get("username") ?? ""),
          String(credentials.get("password") ?? ""),
          credentials.has("rememberWorkspace"),
        );
        setCheckingConnection(false);
      }
      const token = workspacePriceSession();
      if (recordsToken.current !== token) {
        setRecords(null);
        setSelected(new Set());
        setCheckedAt(null);
      }
      recordsToken.current = token;
      if (token) {
        const rows = await readWorkspacePriceHistory();
        if (workspacePriceSession() !== token) return;
        setRecords(rows);
        setCheckedAt(new Date().toLocaleTimeString("es-NI", {
          timeZone: "America/Managua", hour: "2-digit", minute: "2-digit",
        }));
      } else {
        setRecords(null);
        setCheckedAt(null);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo consultar Workspace.");
    } finally {
      loading.current = false;
      if (recordsToken.current !== workspacePriceSession()) {
        recordsToken.current = null;
        setRecords(null);
        setSelected(new Set());
        setCheckedAt(null);
      }
      setConnected(Boolean(workspacePriceSession()));
      setBusy(false);
    }
  }

  const refreshPrices = useEffectEvent(() => {
    if (!checkingConnection && !verificar && workspacePriceSession()) void load(undefined, true);
  });

  useEffect(() => {
    if (verificar) {
      setConnected(Boolean(workspacePriceSession()));
      setBusy(false);
    } else {
      void load();
    }
    return watchWorkspacePrices(() => refreshPrices());
  }, [verificar]);

  function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void load(new FormData(event.currentTarget));
  }

  return (
    <main>
      <PageHeader
        title="Cambios de góndola"
        description="Revisá cambios de precio por proveedor y pasalos a la cola de etiquetas."
        onMenuClick={() => openMenu(true)}
      />
      <div className="grid gap-4 px-4 pb-6">
        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="ghost">
            <Link to="/workspace">Volver a Workspace</Link>
          </Button>
          <Button asChild variant="outline">
            <Link to="/precio">Ir a Actualizar precio</Link>
          </Button>
          {isAdmin && <Button asChild variant="outline">
            <WorkspacePortalLink path="/cambios-precio">Ver en Workspace</WorkspacePortalLink>
          </Button>}
          {connected && (
            <>
              <Button variant="outline" disabled={busy} onClick={() => void load()}>
                Consultar de nuevo
              </Button>
              <Button variant="outline" disabled={busy} onClick={() => setCheckingConnection(true)}>
                Verificar conexión de Sôm
              </Button>
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  disconnectWorkspacePrices();
                  setConnected(false);
                  setCheckingConnection(false);
                  setRecords(null);
                  setSelected(new Set());
                  setCheckedAt(null);
                  setError("");
                }}
              >
                Desconectar Workspace
              </Button>
            </>
          )}
        </div>

        {busy && <p role="status">Consultando Workspace…</p>}
        {error && (
          <p role="alert" className="text-sm text-bad">
            {error}
          </p>
        )}
        {connected && !checkingConnection && (
          <p role="status" className="text-sm text-muted-foreground">
            {verified
              ? `Conexión de Sôm verificada: ${account?.username}. Ya podés volver al chat.`
              : "La conexión permite leer precios, pero todavía no identifica la tienda para Sôm."}
          </p>
        )}
        {(checkingConnection || !connected) && (!busy || error) && (
          <form className="neu-panel grid max-w-md gap-3 rounded-xl p-4" onSubmit={signIn}>
            <h2 className="font-semibold">{checkingConnection ? "Verificar conexión de Sôm" : "Conectar con Workspace"}</h2>
            {checkingConnection && <p className="text-sm text-muted-foreground">
              Usá el mismo usuario de Workspace. La conexión anterior se conserva si la verificación falla.
            </p>}
            {!isAdmin && <p className="text-sm text-muted-foreground">Ingresá con el usuario del Workspace de colaboradores de tu tienda.</p>}
            <Label htmlFor="history-username">Usuario</Label>
            <Input id="history-username" name="username" autoComplete="username" defaultValue={account?.username ?? ""} required />
            <Label htmlFor="history-password">Contraseña</Label>
            <Input
              id="history-password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
            />
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="rememberWorkspace" className="size-4 accent-primary" />
              Mantener la sesión en este dispositivo de confianza
            </label>
            <Button type="submit" disabled={busy}>
              {checkingConnection ? "Verificar y conectar" : "Conectar y consultar"}
            </Button>
            {connected && <Button type="button" variant="ghost" disabled={busy} onClick={() => {
              setCheckingConnection(false);
              setError("");
            }}>Cancelar</Button>}
          </form>
        )}

        {connected && periodRows && (
          <>
            <div className="flex flex-wrap gap-2" aria-label="Período de cambios de precio">
              <Button variant={period === "today" ? "default" : "outline"} aria-pressed={period === "today"} onClick={() => { setPeriod("today"); setSupplier(""); }}>
                Hoy
              </Button>
              <Button variant={period === "week" ? "default" : "outline"} aria-pressed={period === "week"} onClick={() => { setPeriod("week"); setSupplier(""); }}>
                Últimos 7 días
              </Button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1 text-sm font-bold">
                Buscar por nombre, código o últimos 4 dígitos
                <Input type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
              </label>
              <label className="grid gap-1 text-sm font-bold">
                Proveedor
                <select className="min-h-11 min-w-0 rounded-md border bg-card px-3" value={supplier}
                  onChange={(event) => setSupplier(event.target.value)}>
                  <option value="">Todos</option>
                  {suppliers.map((name) => <option key={name}>{name}</option>)}
                </select>
              </label>
            </div>
            <p className="text-sm text-muted-foreground" role="status">
              {checkedAt && `Última consulta de Workspace · ${checkedAt}`}
              {error && " · Mostrando una copia guardada en esta sesión."}
            </p>
            <Button className="justify-self-start" disabled={!picked.size} onClick={queueSelection}>
              Pasar a etiquetas ({picked.size})
            </Button>
            {!grouped.size && <p>No hay cambios que coincidan con estos filtros.</p>}
            {!!grouped.size && <div className="min-w-0 overflow-hidden rounded-lg border bg-card">
              <table aria-label="Cambios de precio por proveedor" className="editorial-table table-fixed">
                <thead>
                  <tr>
                    <th scope="col" className="w-10"><span className="sr-only">Elegir</span></th>
                    <th scope="col">Producto</th>
                    <th scope="col" className="w-20 text-right sm:w-28">Anterior</th>
                    <th scope="col" className="w-20 text-right sm:w-28">Actual</th>
                  </tr>
                </thead>
                {[...grouped].sort(([a], [b]) => a.localeCompare(b, "es-NI")).map(([provider, rows]) => (
                  <tbody key={provider}>
                    <tr><th scope="rowgroup" colSpan={4} className="bg-muted text-left">{provider}</th></tr>
                    {rows.map((record, index) => {
                      const code = workspacePriceBarcode(record.cod);
                      return (
                        <tr key={`${record.cod}-${record.fecha}-${index}`} className="align-top">
                          <td>
                            <input type="checkbox" className="size-4 accent-primary"
                              aria-label={`Elegir ${record.descripcion || record.cod}`}
                              disabled={!/^\d{1,14}$/.test(code) || !Number.isFinite(record.precio_despues) || record.precio_despues <= 0}
                              checked={selected.has(code)}
                              onChange={() => setSelected((previous) => {
                                const next = new Set(previous);
                                if (next.has(code)) next.delete(code); else next.add(code);
                                return next;
                              })} />
                          </td>
                          <td className="wrap-break-word">
                            <p className="font-bold">{record.descripcion || record.cod}</p>
                            <p className="text-xs text-muted-foreground">{record.cod} · {record.fecha.slice(0, 10)}</p>
                          </td>
                          <td className="text-right text-xs tabular-nums sm:text-sm">{amount(record.precio_antes)}</td>
                          <td className="text-right text-xs font-bold tabular-nums sm:text-sm">{amount(record.precio_despues)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                ))}
              </table>
            </div>}
          </>
        )}
      </div>
    </main>
  );
}

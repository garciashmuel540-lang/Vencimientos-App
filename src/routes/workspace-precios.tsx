import { useSupabaseAuth } from "@/lib/auth/supabase-auth";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useSidebarStore } from "@/lib/vigia/sidebar";
import {
  connectWorkspacePrices,
  readWorkspacePriceHistory,
  type WorkspacePriceRecord,
} from "@/lib/vigia/workspace-prices";
import { disconnectWorkspacePrices, workspacePriceSession, workspaceStoreAccount } from "@/lib/vigia/workspace-session";

export const Route = createFileRoute("/workspace-precios")({
  validateSearch: (search: Record<string, unknown>): { verificar?: true } =>
    search.verificar === true || search.verificar === 1 || search.verificar === "1" ? { verificar: true } : {},
  component: WorkspacePricesPage,
});

const amount = (price: number) => (Number.isFinite(price) ? `C$ ${price.toFixed(2)}` : "—");

function WorkspacePricesPage() {
  const openMenu = useSidebarStore((state) => state.setOpen);
  const { user } = useSupabaseAuth();
  const { verificar } = Route.useSearch();
  const [checkingConnection, setCheckingConnection] = useState(Boolean(verificar));
  const [records, setRecords] = useState<WorkspacePriceRecord[] | null>(null);
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const account = connected && user?.id ? workspaceStoreAccount(user.id) : null;
  const verified = Boolean(account?.workspaceRole && account.username);

  useEffect(() => {
    if (verificar) setCheckingConnection(true);
  }, [verificar]);

  async function load(credentials?: FormData) {
    setBusy(true);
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
      if (workspacePriceSession()) setRecords(await readWorkspacePriceHistory());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo consultar Workspace.");
    } finally {
      setConnected(Boolean(workspacePriceSession()));
      setBusy(false);
    }
  }

  useEffect(() => {
    if (verificar) {
      setConnected(Boolean(workspacePriceSession()));
      setBusy(false);
    } else {
      void load();
    }
  }, [verificar]);

  function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void load(new FormData(event.currentTarget));
  }

  return (
    <main>
      <PageHeader
        title="Cambios de precio"
        description="Historial de Workspace de los últimos 7 días."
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

        {connected && records && (
          <>
            <p className="text-sm text-muted-foreground" role="status">
              {records.length === 1 ? "1 cambio de precio" : `${records.length} cambios de precio`}
            </p>
            <ul className="divide-y rounded-xl border bg-card">
              {records.map((record, index) => (
                <li key={index} className="grid gap-1 px-4 py-3">
                  <p className="break-words font-medium">{record.descripcion || record.cod}</p>
                  <p className="text-sm text-muted-foreground">
                    {[record.proveedor, record.cod, record.fecha].filter(Boolean).join(" · ")}
                  </p>
                  <p className="text-sm tabular-nums">
                    {amount(record.precio_antes)} → <strong>{amount(record.precio_despues)}</strong>
                  </p>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </main>
  );
}

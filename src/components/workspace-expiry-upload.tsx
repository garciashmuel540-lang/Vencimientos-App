import { useRef, useState, type FormEvent } from "react";
import { Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { connectWorkspacePrices } from "@/lib/vigia/workspace-prices";
import { workspacePriceSession } from "@/lib/vigia/workspace-session";
import { listExpiryDestination, uploadWorkspaceExpiries } from "@/lib/vigia/workspace-expiries";
import type { Product } from "@/lib/vigia/types";

export function WorkspaceExpiryUpload({ products }: { products: Product[] }) {
  const [open, setOpen] = useState(false);
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [destination, setDestination] =
    useState<Awaited<ReturnType<typeof listExpiryDestination>>>();
  const [agentId, setAgentId] = useState("");
  const [result, setResult] = useState<Awaited<ReturnType<typeof uploadWorkspaceExpiries>>>();
  const lock = useRef(false);

  async function run(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo completar el envío.");
    } finally {
      const hasSession = Boolean(workspacePriceSession());
      setConnected(hasSession);
      if (!hasSession) {
        setDestination(undefined);
        setAgentId("");
      }
      lock.current = false;
      setBusy(false);
    }
  }

  async function load() {
    if (workspacePriceSession()) setDestination(await listExpiryDestination());
  }

  function start() {
    setDestination(undefined);
    setResult(undefined);
    setAgentId("");
    setOpen(true);
    void run(load);
  }

  function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run(async () => {
      await connectWorkspacePrices(
        String(form.get("username") ?? ""),
        String(form.get("password") ?? ""),
      );
      await load();
    });
  }

  return (
    <div className="no-print px-4 pt-3">
      <Button size="lg" className="w-full sm:w-auto" disabled={!products.length} onClick={start}>
        <Upload className="size-4" />
        Subir vencimientos a Workspace
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!lock.current) setOpen(next);
        }}
      >
        <DialogContent className="max-h-[85dvh] overflow-y-auto">
          <DialogTitle>Subir vencimientos a Workspace</DialogTitle>
          <DialogDescription>
            Seleccioná el agente que reporta los vencimientos al Semáforo de AMPM74.
          </DialogDescription>

          {error && (
            <p role="alert" className="text-sm text-bad">
              {error}
            </p>
          )}

          {!destination && !connected && !busy && (
            <form onSubmit={connect} className="grid gap-2">
              <Label htmlFor="expiry-upload-user">Usuario de Workspace</Label>
              <Input id="expiry-upload-user" name="username" autoComplete="username" required />
              <Label htmlFor="expiry-upload-password">Contraseña</Label>
              <Input
                id="expiry-upload-password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
              />
              <Button type="submit">Conectar Workspace</Button>
            </form>
          )}

          {connected && !destination && !busy && (
            <Button variant="outline" onClick={() => void run(load)}>
              Volver a consultar agentes
            </Button>
          )}

          {busy && (
            <p role="status" className="text-sm">
              {destination ? "Enviando lote…" : "Consultando Workspace…"}
            </p>
          )}

          {destination && !result && connected && (
            <div className="grid gap-3">
              <Label htmlFor="expiry-upload-agent">Agente</Label>
              <select
                id="expiry-upload-agent"
                className="min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={agentId}
                disabled={busy}
                onChange={(event) => setAgentId(event.target.value)}
              >
                <option value="">Elegí un agente</option>
                {destination.agents.map((agent) => (
                  <option key={agent.id} value={agent.id}>
                    {agent.nombre}
                    {agent.turno ? ` · Turno ${agent.turno}` : ""}
                  </option>
                ))}
              </select>
              <p className="text-sm text-muted-foreground">
                {products.length} lotes de Vigía para revisar y enviar en conjunto a{" "}
                {destination.store.nombre}.
              </p>
              {!destination.agents.length && (
                <p className="text-sm">Workspace no devolvió agentes activos.</p>
              )}
              <Button
                disabled={!agentId || busy || !products.length}
                onClick={() =>
                  void run(async () => {
                    setResult(await uploadWorkspaceExpiries(products, agentId));
                  })
                }
              >
                Subir todos en un lote
              </Button>
            </div>
          )}

          {result && (
            <div className="grid gap-3" role="status">
              <p className="font-medium">{result.sent} registros enviados</p>
              <p className="text-sm text-muted-foreground">
                {result.existing} lotes ya registrados en la semana.
              </p>
              {result.issues.length > 0 && (
                <details className="text-sm">
                  <summary>{result.issues.length} avisos de revisión</summary>
                  <ul className="mt-2 list-disc space-y-1 pl-5">
                    {result.issues.map((issue, index) => (
                      <li key={index}>{issue}</li>
                    ))}
                  </ul>
                </details>
              )}
              <Button asChild variant="outline">
                <a
                  href="https://workspace-app-63o.pages.dev/semaforo-agentes"
                  target="_blank"
                  rel="noreferrer"
                >
                  Ver Semáforo de Agentes
                </a>
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

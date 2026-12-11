import { WorkspacePortalLink } from "@/components/workspace-portal-link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { connectWorkspacePrices } from "@/lib/vigia/workspace-prices";
import {
  disconnectWorkspaceExpiryAgent,
  saveWorkspaceExpiryAgent,
  workspaceExpiryAgentSession,
  workspacePriceSession,
  WorkspaceAgentSessionExpired,
  type WorkspaceExpiryAgentSession,
} from "@/lib/vigia/workspace-session";
import {
  connectExpiryAgent,
  listExpiryDestination,
  uploadWorkspaceExpiries,
} from "@/lib/vigia/workspace-expiries";
import type { Product } from "@/lib/vigia/types";

export function WorkspaceExpiryUpload({ products, ownerId }: { products: Product[]; ownerId?: string }) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"administrator" | "agent" | null>(null);
  const [agentSession, setAgentSession] = useState<WorkspaceExpiryAgentSession>();
  const uploadingAsAgent = mode === "agent";
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [destination, setDestination] =
    useState<Awaited<ReturnType<typeof listExpiryDestination>>>();
  const [agentId, setAgentId] = useState("");
  const [result, setResult] = useState<Awaited<ReturnType<typeof uploadWorkspaceExpiries>>>();
  const lock = useRef(false);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  async function run(action: () => Promise<void>, asAgent = uploadingAsAgent) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (cause) {
      if (cause instanceof WorkspaceAgentSessionExpired) {
        setAgentSession(undefined);
        setDestination(undefined);
        setAgentId("");
      }
      setError(cause instanceof Error ? cause.message : "No se pudo completar el envío.");
    } finally {
      if (!asAgent) {
        const hasSession = Boolean(workspacePriceSession());
        setConnected(hasSession);
        if (!hasSession) {
          setDestination(undefined);
          setAgentId("");
        }
      }
      lock.current = false;
      setBusy(false);
    }
  }

  async function load(agent?: WorkspaceExpiryAgentSession) {
    if (!agent && !workspacePriceSession()) return;
    const loaded = await listExpiryDestination(agent);
    setDestination(loaded);
    if (agent && loaded.agents.length === 1) setAgentId(loaded.agents[0].id);
  }

  function resetMode() {
    setMode(null);
    setAgentSession(undefined);
    setDestination(undefined);
    setResult(undefined);
    setAgentId("");
    setError("");
    setConnected(false);
  }

  function start() {
    resetMode();
    setOpen(true);
  }

  function chooseMode(choice: "administrator" | "agent") {
    setMode(choice);
    if (choice === "administrator") {
      void run(load);
    } else if (ownerId) {
      const saved = workspaceExpiryAgentSession(ownerId);
      if (saved) {
        setAgentSession(saved);
        void run(() => load(saved), true);
      }
    }
  }

  function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run(async () => {
      const username = String(form.get("username") ?? "");
      const password = String(form.get("password") ?? "");
      if (uploadingAsAgent) {
        const agent = await connectExpiryAgent(username, password);
        if (!mounted.current) return;
        if (ownerId && form.has("rememberAgent") && !saveWorkspaceExpiryAgent(ownerId, agent)) {
          toast.info("Este dispositivo no pudo guardar la sesión de agente.");
        }
        setAgentSession(agent);
        await load(agent);
      } else {
        await connectWorkspacePrices(username, password, form.has("rememberAgent"));
        await load();
      }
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
          if (lock.current) return;
          if (!next) resetMode();
          setOpen(next);
        }}
      >
        <DialogContent className="max-h-[85dvh] overflow-y-auto">
          <DialogTitle>Subir vencimientos a Workspace</DialogTitle>
          <DialogDescription>
            {uploadingAsAgent
              ? "Conectá tu cuenta de agente de Workspace. Vigía buscará la tienda de esa cuenta."
              : mode === "administrator"
                ? "Seleccioná el agente al que se asignarán los vencimientos en AMPM74."
                : "Elegí con qué tipo de cuenta se registrará el envío."}
          </DialogDescription>

          {error && (
            <p role="alert" className="text-sm text-bad">
              {error}
            </p>
          )}

          {!mode && (
            <div className="grid gap-2">
              <Button onClick={() => chooseMode("administrator")}>Subir como administrador</Button>
              <Button variant="outline" onClick={() => chooseMode("agent")}>
                Subir como agente
              </Button>
            </div>
          )}

          {mode && !destination && !(uploadingAsAgent ? agentSession : connected) && !busy && (
            <form onSubmit={connect} className="grid gap-2">
              <Label htmlFor="expiry-upload-user">
                {uploadingAsAgent ? "Usuario de agente" : "Usuario de Workspace"}
              </Label>
              <Input id="expiry-upload-user" name="username" autoComplete="username" required />
              <Label htmlFor="expiry-upload-password">Contraseña</Label>
              <Input
                id="expiry-upload-password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
              />
              {ownerId && (
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="rememberAgent" className="size-4 accent-primary" />
                  Recordar esta conexión al volver a mi cuenta
                </label>
              )}
              <Button type="submit">
                {uploadingAsAgent ? "Conectar como agente" : "Conectar Workspace"}
              </Button>
            </form>
          )}

          {mode === "administrator" && connected && !destination && !busy && (
            <Button variant="outline" onClick={() => void run(load)}>
              Volver a consultar agentes
            </Button>
          )}

          {uploadingAsAgent && agentSession && !destination && !busy && (
            <Button variant="outline" onClick={() => void run(() => load(agentSession))}>
              Volver a consultar agentes
            </Button>
          )}

          {busy && (
            <p role="status" className="text-sm">
              {destination ? "Enviando lote…" : "Consultando Workspace…"}
            </p>
          )}

          {destination && !result && (uploadingAsAgent ? agentSession : connected) && (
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
                {destination.store.nombre}
                {uploadingAsAgent ? ` (${destination.storeCode}) como agente` : ""}.
              </p>
              {!destination.agents.length && (
                <p className="text-sm">Workspace no devolvió agentes activos.</p>
              )}
              <Button
                disabled={!agentId || busy || !products.length}
                onClick={() =>
                  void run(async () => {
                    setResult(await uploadWorkspaceExpiries(products, agentId, agentSession));
                  })
                }
              >
                Subir todos en un lote
              </Button>
            </div>
          )}

          {uploadingAsAgent && agentSession && !busy && !result && (
            <Button variant="ghost" onClick={() => {
              disconnectWorkspaceExpiryAgent(agentSession.token);
              setAgentSession(undefined);
              setDestination(undefined);
              setAgentId("");
              setError("");
            }}>
              Cambiar cuenta de agente
            </Button>
          )}

          {mode && !busy && !result && (
            <Button variant="ghost" onClick={resetMode}>
              Cambiar tipo de envío
            </Button>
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
                <WorkspacePortalLink path="/semaforo-agentes"
                >
                  Ver Semáforo de Agentes
                </WorkspacePortalLink>
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

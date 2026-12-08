import { useEffect, useRef, useState } from "react";
import { workspaceMobileAvailable } from "@/components/workspace-portal-link";
import {
  loadDriveConsent, readDriveMemory, reconcileDriveMemory, requestDriveGrant, somDriveTurns,
  verifyDriveIdentity, writeDriveMemory, type DriveGrant, type DriveMemory,
} from "@/lib/vigia/ai/som-drive";
import type { ChatHistoryMsg } from "@/lib/vigia/ai/types";

const clientId = import.meta.env.VITE_SOM_DRIVE_CLIENT_ID?.trim();
type Messages = Parameters<typeof somDriveTurns>[0];
type Props = {
  owner: string;
  email: string | null;
  messages: Messages;
  busy: boolean;
  restore: (turns: ChatHistoryMsg[]) => void;
};

export function SomDriveMemory(props: Props) {
  if (!clientId || !props.email) return null;
  return <ConfiguredMemory {...props} client={clientId} email={props.email} />;
}

function ConfiguredMemory({ owner, email, messages, busy, restore, client }: Props & { client: string; email: string }) {
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [connected, setConnected] = useState(false);
  const [status, setStatus] = useState("");
  const [native, setNative] = useState(false);
  const active = useRef<{ grant: DriveGrant; memory: DriveMemory; abort: AbortController } | null>(null);
  const pending = useRef<AbortController | null>(null);
  const saving = useRef(false);
  const latest = useRef({ messages, busy, restore });
  latest.current = { messages, busy, restore };
  const alive = useRef(true);
  const revision = useRef(0);
  const [savedRevision, setSavedRevision] = useState(0);

  useEffect(() => {
    alive.current = true;
    setNative(workspaceMobileAvailable());
    return () => {
      alive.current = false;
      pending.current?.abort();
      active.current?.abort.abort();
      active.current = null;
    };
  }, []);

  async function showOptions() {
    if (open) { setOpen(false); return; }
    setOpen(true);
    if (native || ready) return;
    try {
      await loadDriveConsent();
      if (alive.current) { setStatus(""); setReady(true); }
    } catch (error) {
      if (alive.current) setStatus(error instanceof Error ? error.message : "No pude cargar Google.");
    }
  }

  function disconnect(reason = "Memoria desconectada. La copia existente permanece en tu Drive.") {
    pending.current?.abort();
    active.current?.abort.abort();
    active.current = null;
    setConnected(false);
    setStatus(reason);
  }

  async function connect() {
    if (!ready || busy || connecting || connected || native) return;
    setConnecting(true);
    setStatus("");
    const abort = new AbortController();
    pending.current = abort;
    try {
      const grant = await requestDriveGrant(client, email);
      abort.signal.throwIfAborted();
      await verifyDriveIdentity(email, grant.token, abort.signal);
      const memory = await readDriveMemory(owner, grant.token, abort.signal);
      abort.signal.throwIfAborted();
      const current = latest.current;
      if (current.busy) throw new Error("Terminá la consulta en curso y volvé a conectar.");
      const reconciled = reconcileDriveMemory(somDriveTurns(current.messages), memory.saved);
      if (reconciled.kind === "conflict")
        throw new Error("Hay otro hilo guardado. Abrí «Nuevo chat» y volvé a conectar para recuperarlo sin sobrescribirlo.");
      if (reconciled.kind === "import") current.restore(reconciled.turns);
      active.current = { grant, memory, abort };
      setConnected(true);
      setStatus(reconciled.kind === "import" ? "Hilo reciente recuperado de Drive." : "Memoria de Drive conectada.");
    } catch (e) {
      if (!abort.signal.aborted) setStatus(e instanceof Error ? e.message : "No pude conectar Drive.");
    } finally {
      if (pending.current === abort) pending.current = null;
      if (alive.current) setConnecting(false);
    }
  }

  useEffect(() => {
    const session = active.current;
    if (!connected || !session || busy || saving.current) return;
    const next = somDriveTurns(messages);
    const plan = reconcileDriveMemory(next, session.memory.saved);
    if (plan.kind === "same" || plan.kind === "import") return;
    if (plan.kind === "conflict") {
      disconnect("El hilo cambió. La copia anterior sigue intacta en Drive.");
      return;
    }
    const timer = window.setTimeout(() => {
      if (active.current !== session || latest.current.busy) return;
      if (Date.now() >= session.grant.expiresAt) { disconnect("La autorización de Drive venció. Volvé a conectar."); return; }
      saving.current = true;
      setStatus("Guardando el hilo reciente…");
      void writeDriveMemory(owner, session.grant.token, session.memory, plan.turns, session.abort.signal)
        .then(memory => {
          if (active.current !== session) return;
          session.memory = memory;
          setStatus("Hilo reciente guardado en Drive.");
        })
        .catch(error => {
          if (active.current === session) disconnect(error instanceof Error ? error.message : "No pude guardar en Drive.");
        })
        .finally(() => {
          saving.current = false;
          if (alive.current) setSavedRevision(++revision.current);
        });
    }, 800);
    return () => window.clearTimeout(timer);
  }, [messages, busy, connected, owner, savedRevision]);

  return (
    <div className="max-w-full">
      <button type="button" className="min-h-9 px-2 text-xs font-medium text-primary underline"
        aria-expanded={open} onClick={() => void showOptions()}>Memoria en Drive</button>
      {open && <div className="grid gap-2 rounded-md border border-border p-3 text-xs">
        <p>Guarda el hilo general reciente en la carpeta privada de Vigía. No incluye consultas de RITMO, avisos de Workspace ni adjuntos.</p>
        {native ? <p>Abrí Vigía en Chrome para conectar Google Drive.</p> : connected ? (
          <button type="button" className="min-h-9 text-left font-medium text-primary underline"
            onClick={() => disconnect()}>Desconectar Drive</button>
        ) : (
          <button type="button" className="min-h-9 text-left font-medium text-primary underline"
            disabled={!ready || connecting || busy} onClick={() => void connect()}>
            {connecting ? "Conectando…" : "Conectar Google Drive"}
          </button>
        )}
        {status && <p role="status">{status}</p>}
      </div>}
    </div>
  );
}

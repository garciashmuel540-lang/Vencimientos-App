import { useEffect, useState } from "react";
import { Database, RefreshCw, Settings } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { getRmhBridgeState, openRmhConfig, subscribeRmhBridge } from "@/lib/vigia/rmh-bridge";
import { getTwaDebugState } from "@/lib/vigia/workspace-crop";

export function RmhConnectionCard() {
  const [rmhState, setRmhState] = useState(getRmhBridgeState);
  const [testing, setTesting] = useState(false);

  useEffect(() => subscribeRmhBridge(() => setRmhState(getRmhBridgeState())), []);

  useEffect(() => {
    if (!rmhState.available || !rmhState.configured || rmhState.store || rmhState.error) return;
    const bridge = window.VigiaRmhBridge;
    if (bridge) void bridge.detectStore().catch(() => {});
  }, [rmhState.available, rmhState.configured, rmhState.store, rmhState.error]);

  async function testConnection() {
    const bridge = window.VigiaRmhBridge;
    if (!bridge) return;
    setTesting(true);
    try {
      const store = await bridge.detectStore();
      if (store) {
        toast.success(`Conectado a RMH: ${store.name || store.storeCode} (${store.storeCode}).`);
      } else {
        toast.info("No se encontró la tienda en RMH.");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "No se pudo conectar con RMH.");
    } finally {
      setTesting(false);
    }
  }

  return (
    <Card className="grid gap-3 p-4">
      <div className="flex items-center gap-2">
        <Database className="size-4 text-primary" />
        <h2 className="font-semibold">Conexión RMH (Wi-Fi tienda)</h2>
      </div>
      <p className="text-sm text-muted-foreground">
        Guardá cifrada la IP del servidor SQL de la tienda en este teléfono para enviar lotes de
        ventas en espera directo al RMH.
      </p>

      {rmhState.available && rmhState.store && (
        <p role="status" className="rounded-lg bg-emerald-500/10 px-3 py-2 text-xs font-medium text-emerald-700 dark:text-emerald-300">
          Conectado a RMH · {rmhState.store.name} ({rmhState.store.storeCode})
        </p>
      )}
      {rmhState.available && rmhState.error && (
        <p role="alert" className="rounded-lg bg-bad-soft px-3 py-2 text-xs text-bad">
          RMH: {rmhState.error}
        </p>
      )}
      {rmhState.available && !rmhState.configured && !rmhState.error && (
        <p className="text-xs text-muted-foreground">
          Sin configurar todavía. Usá la IP local del servidor SQL (puerto 1433).
        </p>
      )}
      {!rmhState.available && (
<>
        <p className="text-xs text-muted-foreground">
        Tocá Configurar RMH para abrir la ventana segura de Vigía Android y probar la conexión al servidor SQL.
        </p>
<p className="font-mono text-[11px] text-muted-foreground">
  {(() => {
    const d = getTwaDebugState();
    const v = typeof window !== "undefined" ? (new URLSearchParams(window.location.search).get("vigiaAndroid") ?? "sin-param") : "ssr";
    return `diag: apk=${v} · port=${d.portConnected ? "si" : "no"} · crop=${d.cropReady ? "si" : "no"} · rmh=${d.rmhReady ? "si" : "no"} · msg=${d.messages} (${d.lastType})`;
  })()}
</p>
</>
      )}

      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={testing}
          onClick={() => {
            if (!rmhState.available) {
              window.location.href = "vigia-rmh://config";
              return;
            }
            void openRmhConfig()
              .then(async (configured) => {
                if (configured) await testConnection();
              })
              .catch((err) => {
                toast.error(err instanceof Error ? err.message : "No se pudo guardar la configuración RMH.");
              });
          }}
        >
          <Settings /> {rmhState.configured ? "Editar conexión RMH" : "Configurar RMH"}
        </Button>
        {rmhState.available && rmhState.configured && (
          <Button
            type="button"
            variant="ghost"
            disabled={testing}
            onClick={() => void testConnection()}
          >
            <RefreshCw className={testing ? "animate-spin" : ""} /> Probar conexión
          </Button>
        )}
      </div>
    </Card>
  );
}

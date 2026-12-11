export const offlineSalesTitle = "Facturador offline";

export function offlineSalesStatus({
  storageReady, offlineReady, storageError, saveError,
}: {
  storageReady: boolean;
  offlineReady?: boolean;
  storageError?: boolean;
  saveError?: boolean;
}) {
  if (storageError) return { state: "problem", label: "No se pudo abrir el registro en Supabase." } as const;
  if (saveError) return { state: "problem", label: "No se pudo guardar el último cambio." } as const;
  if (offlineReady === false)
    return { state: "problem", label: "Sin conexión con Supabase." } as const;
  if (storageReady && offlineReady)
    return { state: "ready", label: "Facturador conectado a Supabase." } as const;
  return { state: "checking", label: "Preparando el facturador." } as const;
}

export const offlineSalesTitle = "Facturador offline";

export function offlineSalesStatus({
  storageReady, offlineReady, storageError, saveError,
}: {
  storageReady: boolean;
  offlineReady?: boolean;
  storageError?: boolean;
  saveError?: boolean;
}) {
  if (storageError) return { state: "problem", label: "No se pudo abrir el registro local." } as const;
  if (saveError) return { state: "problem", label: "No se pudo guardar el último cambio." } as const;
  if (offlineReady === false)
    return { state: "problem", label: "El facturador no está listo para usar sin internet." } as const;
  if (storageReady && offlineReady)
    return { state: "ready", label: "Facturador listo para usar sin internet." } as const;
  return { state: "checking", label: "Preparando el facturador." } as const;
}

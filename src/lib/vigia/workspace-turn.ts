import { ritmoToday, ritmoWeekStart } from "./ritmo-schedule";
import { readWorkspaceBoard } from "./workspace-board";
import { requestWorkspaceTable } from "./workspace-prices";
import { workspacePriceSession, workspaceStoreAccount } from "./workspace-session";

export async function readWorkspaceTurn(owner: string, signal: AbortSignal) {
  const account = workspaceStoreAccount(owner);
  const code = account?.username?.trim().toUpperCase();
  if (!account || !code || !/^AMPM[0-9]{1,4}$/.test(code)) return null;

  const { token } = account;
  async function read<T>(table: string, filters: Record<string, string>) {
    signal.throwIfAborted();
    const rows = await requestWorkspaceTable<T[]>(table, new URLSearchParams(filters), token);
    signal.throwIfAborted();
    if (workspacePriceSession() !== token) throw new Error("La sesión de Workspace cambió.");
    if (!Array.isArray(rows)) throw new Error("Workspace devolvió una respuesta incompleta.");
    return rows;
  }

  const stores = await read<{ id: string; zona_id: string | null; nombre: string }>("tiendas", {
    select: "id,zona_id,nombre", codigo: `ilike.${code}`,
  });
  if (stores.length !== 1 || !stores[0].id) return null;

  const store = stores[0];
  const storeFilter = `eq.${store.id}`;
  const zoneFilter = store.zona_id ? `eq.${store.zona_id}` : null;
  const day = ritmoToday();
  const weekday = (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
  const checklist = async () => {
    const [activities, exclusions, finished] = await Promise.all([
      read<{ id: string; nombre: string }>("actividades", {
        select: "id,nombre", activa: "eq.true", tipo: "eq.diaria",
        ...(zoneFilter ? { or: `(zona_id.is.null,zona_id.${zoneFilter})` } : { zona_id: "is.null" }),
        order: "nombre.asc",
      }),
      read<{ actividad_id: string }>("checklist_exclusiones", {
        select: "actividad_id", tienda_id: storeFilter,
      }),
      read<{ actividad_id: string }>("checklist_registros", {
        select: "actividad_id", tienda_id: storeFilter, semana_inicio: `eq.${ritmoWeekStart(day)}`,
        dia_semana: `eq.${weekday}`, completado: "eq.true",
      }),
    ]);
    const ignored = new Set([...exclusions, ...finished].map((row) => row.actividad_id));
    return activities.filter((row) => !ignored.has(row.id) && typeof row.nombre === "string").map((row) => row.nombre);
  };
  const [pending, board] = await Promise.allSettled([
    checklist(), readWorkspaceBoard(read, storeFilter, zoneFilter, signal, code),
  ]);
  signal.throwIfAborted();
  if (workspacePriceSession() !== token) throw new Error("La sesión de Workspace ya no está activa.");
  return {
    store: store.nombre || code, at: Date.now(),
    pending: pending.status === "fulfilled" ? pending.value : null,
    board: board.status === "fulfilled" ? board.value : null,
  };
}

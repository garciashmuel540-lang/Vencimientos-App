import { supabase } from "@/lib/supabase";
import { addHistory, getDb } from "./db";
import { daysUntil } from "./dates";
import type { BatchLot, BatchOperation } from "./ai/inventory-batch";

// A locally created lot can have a different id from its synchronized row.
// The owner's barcode and expiry are the unique key used by inventory upserts.
export async function applyInventoryBatch(
  lots: BatchLot[],
  operation: BatchOperation,
  owner: string,
) {
  const client = supabase;
  if (!client || (await client.auth.getUser()).data.user?.id !== owner)
    throw new Error("Volvé a iniciar sesión para aplicar el lote.");
  const db = getDb();
  let completed = 0;
  let units = 0;
  for (const lot of lots) {
    const matches = async () => {
      const local = await db.products.get(lot.id);
      return (
        (await db.kv.get("lastUserId"))?.value === owner &&
        local &&
        !local.pendingSync &&
        (!local.userId || local.userId === owner) &&
        local.updatedAt === lot.updatedAt &&
        local.quantity === lot.quantity &&
        local.location === lot.location &&
        local.expiresAt === lot.expiresAt
      );
    };
    if (!(await matches())) continue;
    const lookup = client
      .from("inventory_items")
      .select("id,updated_at,name,stock,location")
      .eq("user_id", owner);
    const { data: row, error } = await (
      lot.userId
        ? lookup.eq("id", lot.id)
        : lookup.eq("barcode", lot.barcode).eq("expires_at", lot.expiresAt)
    ).maybeSingle();
    if (
      error ||
      !row ||
      (lot.userId && row.updated_at !== lot.updatedAt) ||
      row.stock !== lot.quantity ||
      (row.name ?? "") !== lot.name ||
      (row.location ?? "estante") !== lot.location
    )
      continue;
    const query =
      operation === "remove"
        ? client.from("inventory_items").delete()
        : client.from("inventory_items").update({ location: operation });
    const result = await query
      .eq("user_id", owner)
      .eq("id", row.id)
      .eq("updated_at", row.updated_at)
      .eq("expires_at", lot.expiresAt)
      .select("id,updated_at")
      .maybeSingle();
    if (result.error || !result.data) continue;
    const updatedAt = result.data.updated_at;
    const changed = await db.transaction("rw", db.products, db.history, db.kv, async () => {
      if (!(await matches())) return false;
      if (operation === "remove") await db.products.delete(lot.id);
      else
        await db.products.update(lot.id, {
          location: operation,
          updatedAt,
        });
      await addHistory({
        productId: lot.id,
        name: lot.name,
        barcode: lot.barcode,
        action:
          operation === "remove"
            ? daysUntil(lot.expiresAt) < 0
              ? "expired"
              : "removed"
            : "updated",
        snapshot: `${lot.quantity} unidades · ${operation === "remove" ? "Retiro" : operation}`,
      });
      return true;
    });
    if (changed) {
      completed++;
      units += lot.quantity;
    }
  }
  return (
    `${operation === "remove" ? "Retirados" : "Trasladados"} ${completed} de ${lots.length} lotes (${units} unidades).` +
    (completed < lots.length
      ? " Algunos lotes cambiaron o no se pudieron sincronizar. Consultá la lista de nuevo antes de reintentar."
      : "")
  );
}

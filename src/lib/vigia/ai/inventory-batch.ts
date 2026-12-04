import type { Product, StoreLocation } from "../types";
import { normalize } from "./context";

export type BatchLot = Pick<
  Product,
  "id" | "name" | "quantity" | "expiresAt" | "barcode" | "location" | "updatedAt" | "userId"
>;
export type BatchOperation = "remove" | StoreLocation;

export function inventoryBatchIntent(question: string): BatchOperation | "clarify" | null {
  const text = normalize(question)
    .replace(/[¿?¡!.,]/g, "")
    .trim()
    .replace(/ por favor$/, "");
  const remove = /^(?:borra|elimina|quita|retira)(?:me)?\b/;
  const move = /^(?:move|mueve|traslada|pasa)(?:me)?\b/;
  if (
    !(remove.test(text) || move.test(text)) ||
    !/\b(?:tod[oa]s|es[oa]s|est[oa]s|la lista)\b/.test(text)
  )
    return null;
  const group = text.replace(remove, "").replace(move, "").trim();
  const match =
    /^(?:tod[oa]s(?: (?:l[oa]s|es[oa]s|est[oa]s))?(?: (?:unidades|productos|lotes))?|(?:es[oa]s|est[oa]s) (?:unidades|productos|lotes)|(?:toda )?la lista)(?: (?:a|al|a la|a el) (estante|nevera|congelador|bodega|mostrador))?$/.exec(
      group,
    );
  if (!match) return "clarify";
  if (remove.test(text)) return match[1] ? "clarify" : "remove";
  return (match[1] as StoreLocation | undefined) ?? "clarify";
}

export function snapshotLot({
  id,
  name,
  quantity,
  expiresAt,
  barcode,
  location,
  updatedAt,
  userId,
}: Product): BatchLot {
  return { id, name, quantity, expiresAt, barcode, location, updatedAt, userId };
}

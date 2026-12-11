import { supabase } from "@/lib/supabase";
import { getDb } from "./db";
import type { OfflineSale } from "./offline-sales";

const table = "vigia_register_sales";
const columns = "id,owner,created_at,state,lines,payment,cash,posted_at,reference,archived_at";
type CloudSale = {
  id: string; owner: string; created_at: string; state: "pending" | "posted" | "deleted";
  lines: OfflineSale["lines"]; payment: OfflineSale["payment"] | null;
  cash: OfflineSale["cash"] | null; posted_at: string | null; reference: string | null;
  archived_at?: string | null;
};

function client() {
  if (!supabase || !navigator.onLine) throw new Error("Conectate a internet para guardar en Supabase.");
  return supabase;
}
function row(sale: OfflineSale): CloudSale {
  if (sale.state === "draft") throw new Error("El borrador todavía no es una venta.");
  return { id: sale.id, owner: sale.owner, created_at: sale.createdAt, state: sale.state,
    lines: sale.lines, payment: sale.payment ?? null, cash: sale.cash ?? null,
    posted_at: sale.postedAt ?? null, reference: sale.reference ?? null };
}
function sale(data: CloudSale): OfflineSale {
  if (data.state === "deleted") throw new Error("Esta venta ya fue eliminada.");
  return { id: data.id, owner: data.owner, createdAt: data.created_at, state: data.state, lines: data.lines,
    payment: data.payment ?? undefined, cash: data.cash ?? undefined,
    postedAt: data.posted_at ?? undefined, reference: data.reference ?? undefined };
}
function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object") return "{" + Object.entries(value).filter(([,v])=>v!==undefined)
    .sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>JSON.stringify(k)+":"+canonical(v)).join(",") + "}";
  return JSON.stringify(value) ?? "null";
}
export function sameRegisterSale(a: CloudSale, b: CloudSale) {
  return a.id === b.id && a.owner === b.owner && Date.parse(a.created_at) === Date.parse(b.created_at) &&
    a.payment === b.payment && canonical(a.lines) === canonical(b.lines) && canonical(a.cash) === canonical(b.cash);
}
async function find(owner: string, id: string): Promise<CloudSale | null> {
  const { data, error } = await client().from(table).select(columns).eq("owner",owner).eq("id",id).maybeSingle();
  if (error) throw new Error("No se pudo verificar la venta en Supabase.");
  return data as CloudSale | null;
}
export async function saveRegisterSale(input: OfflineSale) {
  const expected = row(input);
  const { error } = await client().from(table).upsert(expected, { onConflict:"owner,id", ignoreDuplicates:true });
  if (error) throw new Error("Supabase no confirmó el guardado. Reintentá sin cerrar el facturador.");
  const saved = await find(input.owner, input.id);
  if (!saved || !sameRegisterSale(expected,saved)) throw new Error("No se pudo confirmar la misma venta en Supabase.");
  return sale(saved);
}
export async function listRegisterSales(owner: string) {
  const result: OfflineSale[] = [];
  for (let start = 0; ; start += 200) {
    const { data, error } = await client().from(table).select(columns).eq("owner",owner)
      .is("archived_at",null).order("created_at",{ascending:false}).order("id").range(start,start+199);
    if (error) throw new Error("No se pudieron cargar las ventas de Supabase.");
    result.push(...(data as CloudSale[]).map(sale));
    if (data.length < 200) return result;
  }
}
export async function importRegisterSales(owner: string) {
  const db = getDb();
  const old = await db.sales.where("owner").equals(owner).toArray();
  let draft: OfflineSale | undefined;
  for (const entry of old) {
    if (entry.state === "draft") { draft = entry; continue; }
    if ((await find(owner,entry.id))?.state === "deleted") {
      await dropVerifiedLocalSale(entry);
      continue;
    }
    const confirmed = await saveRegisterSale(entry);
    if (entry.state === "posted" && (confirmed.state !== "posted" ||
      (entry.reference ?? "") !== (confirmed.reference ?? "") ||
      (entry.postedAt && Date.parse(entry.postedAt) !== Date.parse(confirmed.postedAt ?? "")))) continue;
    await dropVerifiedLocalSale(entry);
  }
  return draft;
}
export async function dropVerifiedLocalSale(input: OfflineSale) {
  const db = getDb();
  await db.transaction("rw", db.sales, async () => {
    const current = await db.sales.get(input.id);
    if (current?.owner === input.owner && canonical(current) === canonical(input))
      await db.sales.delete(input.id);
  });
}
export async function markRegisterSalePosted(owner: string, id: string, reference: string) {
  const { data, error } = await client().from(table).update({
    state:"posted", posted_at:new Date().toISOString(), reference:reference.trim().slice(0,80),
  }).eq("owner",owner).eq("id",id).eq("state","pending").is("archived_at",null).select(columns).maybeSingle();
  if (error) throw new Error("No se pudo marcar la venta en Supabase.");
  return data ? sale(data as CloudSale) : null;
}
export async function deleteRegisterSale(id: string) {
  const { data, error } = await client().rpc("vigia_delete_register_sale", { p_sale_id: id });
  if (error || data !== true) throw new Error("No se pudo eliminar la venta en Supabase.");
}

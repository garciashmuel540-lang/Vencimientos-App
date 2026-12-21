import { getWorkspacePromotion } from "./workspace-promotions";
import { format } from "date-fns";
import { getCatalogSearchIndex } from "./catalog-search";
/** Estado de inventario en el cliente, respaldado por IndexedDB. */
import { create } from "zustand";
import { addHistory, getDb, getKv, getSettings, saveSettings, setKv } from "./db";
import { syncOnLogin, syncPush, syncDelete } from "@/lib/data/inventory-sync";
import { supabase } from "@/lib/supabase";
import { rememberCatalog } from "./lookup";
import { parsePromotionsFile } from "./promotions-parser";
import { parseCatalogFile } from "./catalog-parser";
import { syncCatalogFromSupabase, pushFullCatalog } from "@/lib/data/catalog-supabase";
import {
  pushPromotionsBatch,
  deletePromotionsSourceSupabase,
  clearPromotionsSupabase,
  syncPromotionsFromSupabase,
} from "@/lib/data/promotions-supabase";
import {
  persistAlertSnapshot,
  computeAlerts,
  dispatchAlerts,
  ensureServiceWorker,
  registerPeriodicSync,
} from "./notifications";
import { daysUntil } from "./dates";
import { buildDemoCatalog, buildDemoHistory, buildDemoProducts } from "./seed";
import {
  DEFAULT_SETTINGS,
  type AlertSettings,
  type HistoryEntry,
  type Product,
  type ProductCategory,
  type Promotion,
  type StoreLocation,
} from "./types";

export interface ProductDraft {
  barcode: string;
  name: string;
  brand: string;
  presentation: string;
  category: ProductCategory;
  expiresAt: string;
  quantity: number;
  location: StoreLocation;
  notes: string;
  image: string | null;
  source: Product["source"];
  price?: number;
  priceC?: number;
  cost?: number;
  subcategory?: string;
}

interface VigiaState {
  ready: boolean;
  inventorySync: Promise<void> | null;
  products: Product[];
  history: HistoryEntry[];
  settings: AlertSettings;
  demo: boolean;
  hydrate: () => Promise<void>;
  syncInventory: () => Promise<void>;
  refresh: () => Promise<void>;
  upsertProduct: (draft: ProductDraft, id?: string, catalogPhoto?: Promise<string | null>) => Promise<Product>;
  updatePrices: (
    barcode: string,
    prices: { price?: number; priceC?: number; cost?: number },
    context?: {
      name?: string;
      brand?: string;
      category?: string;
      presentation?: string;
    },
  ) => Promise<void>;
  searchCatalog: (keywords: string[]) => Promise<
    {
      barcode: string;
      name: string;
      brand: string;
      price?: number;
      priceC?: number;
      department?: string;
      category?: string;
    }[]
  >;
  findCatalogMatches: (query: string) => Promise<
    {
      barcode: string;
      name: string;
      brand: string;
      price?: number;
      priceC?: number;
      cost?: number;
    }[]
  >;
  consume: (id: string, amount?: number) => Promise<void>;
  remove: (id: string) => Promise<void>;
  updateSettings: (patch: Partial<AlertSettings>) => Promise<void>;
  importPromotions: (file: File) => Promise<{ count: number; warnings: string[] }>;
  removePromotionSource: (sourceFile: string) => Promise<void>;
  clearAllPromotions: () => Promise<void>;
  listPromotionSources: () => Promise<{ sourceFile: string; count: number; importedAt: string }[]>;
  getActivePromotion: (barcode: string) => Promise<Promotion | null>;
  previewCatalogUpdate: (file: File) => Promise<{
    totalInExcel: number;
    newProducts: number;
    updates: number;
    unchanged: number;
    warnings: string[];
    parsedEntries: import("./types").CatalogEntry[];
    sourceFile: string;
  }>;
  applyCatalogUpdate: (entries: import("./types").CatalogEntry[]) => Promise<{
    added: number;
    updated: number;
  }>;
  catalogStats: () => Promise<{ total: number; lastUpdate: string | null }>;
  clearDemo: () => Promise<void>;
  resetAll: () => Promise<void>;
  fireOpenAlerts: () => Promise<void>;
}

async function readAll() {
  const db = getDb();
  const [products, history, settings, seeded] = await Promise.all([
    db.products.toArray(),
    db.history.orderBy("at").reverse().limit(200).toArray(),
    getSettings(),
    db.kv.get("seeded"),
  ]);
  products.sort((a, b) => a.expiresAt.localeCompare(b.expiresAt));
  return {
    products,
    history,
    settings,
    demo: Boolean(seeded?.value),
  };
}

export const useVigiaStore = create<VigiaState>((set, get) => ({
  ready: false,
  inventorySync: null,
  products: [],
  history: [],
  settings: DEFAULT_SETTINGS,
  demo: false,

  hydrate: async () => {
    if (typeof window === "undefined") return;
    const db = getDb();
    // Nota: ya no sembramos demo automáticamente.
    // Los productos vienen de Supabase al loguearse.
    // (Antes se sembraba demo si count === 0.)

    // Cargar catálogo de precios la primera vez (background, no bloquea)
    void (async () => {
      try {
        const loaded = await getKv("catalogPricesLoaded", false);
        if (loaded) return;
        const res = await fetch("/catalogo-precios.json");
        if (!res.ok) return;
        const data = (await res.json()) as {
          version: number;
          count: number;
          items: Array<{
            barcode: string;
            name: string;
            brand: string;
            presentation?: string;
            category?: string;
            department?: string;
            supplier?: string;
            price?: number;
            priceC?: number;
            cost?: number;
            qtySnapshot?: number;
            inactive?: boolean;
          }>;
        };
        if (!data?.items?.length) return;
        const entries = data.items.map((item) => ({
          barcode: String(item.barcode).trim(),
          name: String(item.name).trim(),
          brand: String(item.brand ?? "").trim(),
          presentation: String(item.presentation ?? "").trim(),
          category: (item.category ?? "otros") as ProductCategory,
          image: null,
          source: "manual" as const,
          fetchedAt: new Date().toISOString(),
          department: item.department,
          supplier: item.supplier,
          price: typeof item.price === "number" ? item.price : undefined,
          priceC: typeof item.priceC === "number" ? item.priceC : undefined,
          cost: typeof item.cost === "number" ? item.cost : undefined,
          qtySnapshot: typeof item.qtySnapshot === "number" ? item.qtySnapshot : undefined,
          inactive: Boolean(item.inactive),
        }));
        await db.transaction("rw", db.catalog, async () => {
          const current = await db.catalog.bulkGet(entries.map((entry) => entry.barcode));
          await db.catalog.bulkPut(entries.filter((_, index) => !current[index]));
        });
        await setKv("catalogPricesLoaded", true);
        console.info(`[vigia] catálogo cargado: ${entries.length} productos`);
      } catch (err) {
        console.warn("[vigia] no se pudo cargar catálogo de precios:", err);
      }
    })();

    // Sincronizar catálogo desde Supabase (en background, no bloquea)
    void (async () => {
      try {
        const result = await syncCatalogFromSupabase();
        if (result.error) {
          console.warn("[vigia] sync catálogo:", result.error);
        } else if (result.count > 0) {
          console.info(`[vigia] catálogo actualizado desde la nube: ${result.count} productos`);
        }
      } catch (err) {
        console.warn("[vigia] sync catálogo falló:", err);
      }
    })();

    // Sincronizar promociones desde Supabase (en background)
    void (async () => {
      try {
        const result = await syncPromotionsFromSupabase();
        if (result.error) {
          console.warn("[vigia] sync promociones:", result.error);
        } else if (result.count > 0) {
          console.info(`[vigia] promociones actualizadas desde la nube: ${result.count}`);
        }
      } catch (err) {
        console.warn("[vigia] sync promociones falló:", err);
      }
    })();
    const data = await readAll();
    set({ ...data, ready: true });
    void persistAlertSnapshot(data.products, data.settings);
    void ensureServiceWorker().then(() => registerPeriodicSync());
  },

  refresh: async () => {
    const data = await readAll();
    set(data);
    await persistAlertSnapshot(data.products, data.settings);
    if (data.settings.notifyOnOpen && typeof Notification !== "undefined" &&
        Notification.permission === "granted" && "serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      reg?.active?.postMessage({type: "CHECK_ALERTS"});
    }
  },

  syncInventory: async () => {
    if (typeof window === "undefined") return;
    const task = (async () => {
      try {
        const result = await syncOnLogin();
        if (result.pulled > 0 || result.pushed > 0 || result.merged > 0 || result.errors.includes("cleared_on_user_change")) {
          console.info(
            `[vigia] sync inventario: pulled=${result.pulled} pushed=${result.pushed} merged=${result.merged}`,
          );
          await get().refresh();
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Error desconocido";
        console.warn("[vigia] syncInventory falló:", msg);
      }
    })();
    set({inventorySync: task});
    try { await task; }
    finally { if (get().inventorySync === task) set({inventorySync: null}); }
  },

  upsertProduct: async (draft, id, catalogPhoto) => {
    if (!Number.isSafeInteger(draft.quantity) || draft.quantity < 1) {
      throw new Error("La cantidad debe ser un número entero mayor que cero.");
    }
    const now = new Date().toISOString();
    const existing = id ? await getDb().products.get(id) : undefined;
    const product: Product = {
      id: existing?.id ?? crypto.randomUUID(),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      barcode: draft.barcode.trim(),
      name: draft.name.trim(),
      brand: draft.brand.trim(),
      presentation: draft.presentation.trim(),
      category: draft.category,
      expiresAt: draft.expiresAt,
      quantity: draft.quantity,
      location: draft.location,
      notes: draft.notes.trim(),
      image: draft.image,
      source: draft.source,
      price: typeof draft.price === "number" ? draft.price : existing?.price,
      priceC: typeof draft.priceC === "number" ? draft.priceC : existing?.priceC,
      subcategory: draft.subcategory?.trim() || existing?.subcategory,
    };
    await getDb().products.put(product);
    await rememberCatalog({
      barcode: product.barcode,
      name: product.name,
      brand: product.brand,
      presentation: product.presentation,
      category: product.category,
      subcategory: product.subcategory,
      location: product.location,
      image: product.image,
      source: product.source,
    });
    await addHistory({
      productId: product.id,
      action: existing ? "updated" : "created",
      name: product.name,
      barcode: product.barcode,
      snapshot: `${product.brand} · ${product.quantity} pzas · vence ${product.expiresAt}`,
    });
    await get().refresh();
    // Sync con Supabase en background (no bloquea la UI)
    const sync = syncPush(product);
    void sync.catch((err) => {
      console.warn("[vigia] syncPush (upsert) falló:", err);
    });
    if (!product.image && catalogPhoto) {
      const owner = supabase?.auth.getSession().then(({ data }) => data.session?.user.id);
      void Promise.all([catalogPhoto, owner, sync]).then(async ([image, userId]) => {
        if (!image) return;
        const db = getDb();
        const currentUser = () => supabase?.auth.getSession().then(({ data }) => data.session?.user.id);
        if (await currentUser() !== userId) return;
        const updated = await db.transaction("rw", db.products, db.catalog, async () => {
          const current = await db.products.get(product.id);
          if (!current || current.barcode !== product.barcode || current.image) return;
          const entry = await db.catalog.get(current.barcode);
          const photo = entry?.image || image;
          const next = { ...current, image: photo, updatedAt: new Date().toISOString() };
          await db.products.put(next);
          if (entry && !entry.image) await db.catalog.update(entry.barcode, { image: photo });
          return next;
        });
        if (!updated) return;
        await get().refresh();
        if (await currentUser() === userId) await syncPush(updated);
      }).catch(() => undefined);
    }
    return product;
  },

  updatePrices: async (barcode, prices, context) => {
    const db = getDb();
    const code = barcode.replace(/\s/g, "");

    // 1. Actualizar catálogo global (o crear si no existe)
    const entry = await db.catalog.get(code);
    if (entry) {
      await db.catalog.put({
        ...entry,
        workspacePrice: typeof prices.priceC === "number" ? undefined : entry.workspacePrice,
        price: typeof prices.price === "number" ? prices.price : entry.price,
        priceC: typeof prices.priceC === "number" ? prices.priceC : entry.priceC,
        cost: typeof prices.cost === "number" ? prices.cost : entry.cost,
        name: context?.name?.trim() || entry.name,
        brand: context?.brand?.trim() ?? entry.brand,
        presentation: context?.presentation?.trim() ?? entry.presentation,
      });
    } else {
      const product = await db.products.filter((p) => p.barcode === code).first();
      const finalName = context?.name?.trim() || product?.name?.trim() || `Producto ${code}`;
      await db.catalog.put({
        barcode: code,
        name: finalName,
        brand: context?.brand?.trim() ?? product?.brand ?? "",
        presentation: context?.presentation?.trim() ?? product?.presentation ?? "",
        category: (context?.category || product?.category || "otros") as ProductCategory,
        image: product?.image ?? null,
        source: "manual",
        fetchedAt: new Date().toISOString(),
        price: typeof prices.price === "number" ? prices.price : undefined,
        priceC: typeof prices.priceC === "number" ? prices.priceC : undefined,
        cost: typeof prices.cost === "number" ? prices.cost : undefined,
      });
    }

    // 2. Actualizar producto en inventario si existe
    const product = await db.products.filter((p) => p.barcode === code).first();
    if (product) {
      const before = product.price;
      await db.products.update(product.id, {
        price: typeof prices.price === "number" ? prices.price : product.price,
        priceC: typeof prices.priceC === "number" ? prices.priceC : product.priceC,
        updatedAt: new Date().toISOString(),
      });
      // 3. Guardar historial
      await addHistory({
        productId: product.id,
        action: "price_changed",
        name: product.name,
        barcode: product.barcode,
        snapshot: `Precio: C$ ${before ?? "—"} → C$ ${prices.price ?? "—"}`,
      });
    }

    await get().refresh();
  },

  consume: async (id, amount = 1) => {
    const product = await getDb().products.get(id);
    if (!product) return;
    const nextQty = product.quantity - amount;
    if (nextQty <= 0) {
      await getDb().products.delete(id);
      await addHistory({
        productId: id,
        action: "consumed",
        name: product.name,
        barcode: product.barcode,
        snapshot: "Se agotó / se vendió el lote",
      });
      // Sync con Supabase: borrar en la nube
      void syncDelete(id).catch((err) => {
        console.warn("[vigia] syncDelete (consume) falló:", err);
      });
    } else {
      const updatedAt = new Date().toISOString();
      await getDb().products.update(id, {
        quantity: nextQty,
        updatedAt,
      });
      await addHistory({
        productId: id,
        action: "consumed",
        name: product.name,
        barcode: product.barcode,
        snapshot: `Quedan ${nextQty} unidades`,
      });
      // Sync con Supabase: actualizar el stock
      const updated = await getDb().products.get(id);
      if (updated) {
        void syncPush(updated).catch((err) => {
          console.warn("[vigia] syncPush (consume) falló:", err);
        });
      }
    }
    await get().refresh();
  },

  remove: async (id) => {
    const product = await getDb().products.get(id);
    if (!product) return;
    await getDb().products.delete(id);
    const expired = daysUntil(product.expiresAt) < 0;
    await addHistory({
      productId: id,
      action: expired ? "expired" : "removed",
      name: product.name,
      barcode: product.barcode,
      snapshot: `${product.brand} · ${product.quantity} pzas`,
    });
    // Sync con Supabase: borrar en la nube
    void syncDelete(id).catch((err) => {
      console.warn("[vigia] syncDelete (remove) falló:", err);
    });
    await get().refresh();
  },

  importPromotions: async (file) => {
    const { promotions, warnings } = await parsePromotionsFile(file);
    if (promotions.length === 0) {
      return { count: 0, warnings: [...warnings, "No se encontraron promociones válidas."] };
    }
    // Eliminar cualquier promo anterior del mismo archivo (local)
    await getDb().promotions.where("sourceFile").equals(file.name).delete();
    await getDb().promotions.bulkPut(promotions);

    // Subir a Supabase (en background, no bloquea)
    void (async () => {
      try {
        await pushPromotionsBatch(promotions);
        console.info(`[vigia] ${promotions.length} promociones subidas a Supabase`);
      } catch (err) {
        console.warn("[vigia] no se pudo subir promociones:", err);
      }
    })();

    return { count: promotions.length, warnings };
  },

  removePromotionSource: async (sourceFile) => {
    await getDb().promotions.where("sourceFile").equals(sourceFile).delete();
    // Borrar de Supabase (en background)
    void (async () => {
      try {
        await deletePromotionsSourceSupabase(sourceFile);
      } catch (err) {
        console.warn("[vigia] no se pudo borrar en Supabase:", err);
      }
    })();
  },

  clearAllPromotions: async () => {
    await getDb().promotions.clear();
    // Borrar de Supabase (en background)
    void (async () => {
      try {
        await clearPromotionsSupabase();
      } catch (err) {
        console.warn("[vigia] no se pudo borrar en Supabase:", err);
      }
    })();
  },

  listPromotionSources: async () => {
    const all = await getDb().promotions.toArray();
    const map = new Map<string, { sourceFile: string; count: number; importedAt: string }>();
    for (const p of all) {
      const prev = map.get(p.sourceFile);
      if (prev) {
        prev.count += 1;
        if (p.importedAt > prev.importedAt) prev.importedAt = p.importedAt;
      } else {
        map.set(p.sourceFile, {
          sourceFile: p.sourceFile,
          count: 1,
          importedAt: p.importedAt,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => b.importedAt.localeCompare(a.importedAt));
  },

  getActivePromotion: async (barcode) => {
    const code = barcode.replace(/\s/g, "");
    const workspace = await getWorkspacePromotion(code);
    if (workspace !== undefined) return workspace;
    const all = await getDb().promotions.where("barcode").equals(code).toArray();
    if (all.length === 0) return null;
    const today = format(new Date(), "yyyy-MM-dd");
    const active = all.filter((p) => (!p.startDate || p.startDate <= today) && (!p.endDate || p.endDate >= today));
    if (active.length === 0) return null;
    // Elegir la más reciente
    return active.sort((a, b) => (b.importedAt ?? "").localeCompare(a.importedAt ?? ""))[0];
  },

  previewCatalogUpdate: async (file) => {
    const { entries, sourceFile, warnings } = await parseCatalogFile(file);
    const fetchedAt = new Date().toISOString();
    const withDate: import("./types").CatalogEntry[] = entries.map((e) => ({
      ...e,
      fetchedAt,
    }));

    const db = getDb();
    let newProducts = 0;
    let updates = 0;
    let unchanged = 0;

    // Batch de lecturas para eficiencia
    const codes = withDate.map((e) => e.barcode);
    const existing = await db.catalog.bulkGet(codes);

    withDate.forEach((entry, i) => {
      const prev = existing[i];
      if (!prev) {
        newProducts++;
      } else {
        const priceChanged = typeof entry.price === "number" && entry.price !== prev.price;
        const costChanged = typeof entry.cost === "number" && entry.cost !== prev.cost;
        const priceCChanged = typeof entry.priceC === "number" && entry.priceC !== prev.priceC;
        if (priceChanged || costChanged || priceCChanged) updates++;
        else unchanged++;
      }
    });

    return {
      totalInExcel: withDate.length,
      newProducts,
      updates,
      unchanged,
      warnings,
      parsedEntries: withDate,
      sourceFile,
    };
  },

  applyCatalogUpdate: async (entries) => {
    const db = getDb();
    let added = 0;
    let updated = 0;

    const existingCatalog = await db.catalog.toArray();
    const catalogByBarcode = new Map(existingCatalog.map((c) => [c.barcode, c]));

    const existingProducts = await db.products.toArray();
    const productByBarcode = new Map<string, (typeof existingProducts)[number]>();
    for (const p of existingProducts) {
      if (p.barcode && !productByBarcode.has(p.barcode)) {
        productByBarcode.set(p.barcode, p);
      }
    }

    const nowIso = new Date().toISOString();
    const catalogToPut: typeof existingCatalog = [];
    const productsToUpdate: typeof existingProducts = [];
    const toSyncToSupabase: typeof existingCatalog = [];

    for (const entry of entries) {
      const prev = catalogByBarcode.get(entry.barcode);
      if (!prev) {
        added++;
      } else if (
        prev.price !== entry.price ||
        prev.cost !== entry.cost ||
        prev.priceC !== entry.priceC
      ) {
        updated++;
      }
      const finalEntry = prev
        ? {
            ...entry,
            name: prev.name || entry.name,
            brand: prev.brand || entry.brand,
            category: prev.category || entry.category,
            subcategory: prev.subcategory || entry.subcategory,
            location: prev.location ?? entry.location,
            department: prev.department || entry.department,
            supplier: prev.supplier || entry.supplier,
          }
        : entry;
      catalogByBarcode.set(entry.barcode, finalEntry);
      catalogToPut.push(finalEntry);
      const needsSync =
        !prev ||
        prev.price !== finalEntry.price ||
        prev.cost !== finalEntry.cost ||
        prev.priceC !== finalEntry.priceC ||
        prev.name !== finalEntry.name ||
        prev.inactive !== finalEntry.inactive;
      if (needsSync) {
        toSyncToSupabase.push(finalEntry);
      }

      const product = productByBarcode.get(entry.barcode);
      if (product && typeof entry.price === "number") {
        productsToUpdate.push({
          ...product,
          price: entry.price,
          priceC: entry.priceC ?? product.priceC,
          updatedAt: nowIso,
        });
      }
    }

    await db.transaction("rw", db.catalog, db.products, async () => {
      const CHUNK = 1000;
      for (let i = 0; i < catalogToPut.length; i += CHUNK) {
        await db.catalog.bulkPut(catalogToPut.slice(i, i + CHUNK));
      }
      if (productsToUpdate.length > 0) {
        await db.products.bulkPut(productsToUpdate);
      }
    });

    await setKv("lastCatalogUpdate", nowIso);

    void (async () => {
      try {
        if (toSyncToSupabase.length === 0) return;
        const result = await pushFullCatalog(toSyncToSupabase);
        console.info(
          `[vigia] catálogo subido a Supabase: ${result.subidos} productos` +
            (result.errores > 0 ? ` (${result.errores} errores)` : ""),
        );
      } catch (err) {
        console.warn("[vigia] no se pudo subir catálogo a Supabase:", err);
      }
    })();

    await get().refresh();
    return { added, updated };
  },

  catalogStats: async () => {
    const db = getDb();
    const total = await db.catalog.count();
    const lastUpdate = await getKv<string | null>("lastCatalogUpdate", null);
    return { total, lastUpdate };
  },

  searchCatalog: async (keywords) => {
    if (!keywords.some((word) => word.trim().length >= 3)) return [];
    const index = await getCatalogSearchIndex();
    return index.search(keywords).map((entry) => ({
      barcode: entry.barcode, name: entry.name, brand: entry.brand,
      price: entry.price, priceC: entry.priceC,
      department: entry.department, category: entry.category,
    }));
  },

  findCatalogMatches: async (query) => {
    if (!query.trim()) return [];
    const index = await getCatalogSearchIndex();
    return index.find(query, 10).map((entry) => ({
      barcode: entry.barcode, name: entry.name, brand: entry.brand,
      price: entry.price, priceC: entry.priceC, cost: entry.cost,
    }));
  },

  updateSettings: async (patch) => {
    const next = { ...get().settings, ...patch };
    await saveSettings(next);
    set({ settings: next });
    void persistAlertSnapshot(get().products, next);
  },

  clearDemo: async () => {
    const db = getDb();
    await db.products.clear();
    await db.history.clear();
    await setKv("seeded", false);
    await get().refresh();
    set({ demo: false });
  },

  resetAll: async () => {
    const db = getDb();
    // 1) Borrar todo lo relacionado al usuario local
    await db.products.clear();
    await db.history.clear();
    await setKv("seeded", false);
    await saveSettings(DEFAULT_SETTINGS);
    // NO borramos catalog (es compartido) ni apiCache (es caché)
    // 2) Sincronizar: subir los cambios (los productos borrados localmente
    //    se borran en Supabase porque ya no están en Dexie... pero eso
    //    requiere un paso explícito de delete en Supabase).
    await get().refresh();
    set({ demo: false, settings: DEFAULT_SETTINGS });
  },

  fireOpenAlerts: async () => {
    const { products, settings } = get();
    if (!settings.notifyOnOpen) return;
    const alerts = computeAlerts(products, settings);
    if (!alerts.length) return;
    await persistAlertSnapshot(products, settings);
    await dispatchAlerts(alerts, settings, { viaNotification: true });
  },
}));

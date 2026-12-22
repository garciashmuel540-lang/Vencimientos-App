import Dexie from "dexie";
import { getDb } from "./db";
import { createSearchIndex } from "./search-index";

type SearchIndex = ReturnType<typeof createSearchIndex<Awaited<ReturnType<ReturnType<typeof getDb>["catalog"]["toArray"]>>[number]>>;

let snapshot: SearchIndex | null = null;
let loading: Promise<SearchIndex> | null = null;
let dirty = false;
let watching = false;

function rebuild(): Promise<SearchIndex> {
  if (loading) return loading;
  dirty = false;
  loading = getDb()
    .catalog.toArray()
    .then((entries) => {
      const next = createSearchIndex(entries);
      snapshot = next;
      return next;
    })
    .finally(() => {
      loading = null;
      if (dirty) void rebuild().catch(() => {});
    });
  return loading;
}

export function getCatalogSearchIndex(): Promise<SearchIndex> {
  if (!watching) {
    const db = getDb();
    const prefix = `idb://${db.name}/catalog/`;
    Dexie.on("storagemutated", (parts) => {
      if (!Object.keys(parts).some((part) => part.startsWith(prefix))) return;
      if (snapshot) {
        dirty = true;
        if (!loading) void rebuild().catch(() => {});
      } else {
        dirty = true;
      }
    });
    db.on("close", () => {
      snapshot = null;
      loading = null;
      dirty = false;
    });
    watching = true;
  }
  if (Dexie.currentTransaction) {
    return getDb().catalog.toArray().then(createSearchIndex);
  }
  if (snapshot) return Promise.resolve(snapshot);
  return rebuild();
}

export function warmCatalogSearchIndex(): void {
  if (!snapshot && !loading) {
    void getCatalogSearchIndex().catch(() => {});
  }
}

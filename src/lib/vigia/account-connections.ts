// Only populated from Vigía Auth, never by a Workspace or RITMO response.
type ConnectionOwner = { id: string; isAdmin: boolean; storeNumber?: string };
let active: ConnectionOwner | null = null;

export function connectionOwner() {
  return active;
}

export function setConnectionOwner(user: { id: string; app_metadata?: Record<string, unknown> } | null) {
  const previous = active;
  const store = user?.app_metadata?.rmh_store;
  active = user ? {
    id: user.id,
    isAdmin: user.app_metadata?.vigia_role === "admin",
    storeNumber: typeof store === "string" ? /^(?:AMPM|PM|A)?([0-9]{1,4})$/i.exec(store.trim())?.[1] : undefined,
  } : null;
  if (previous && previous.id !== active?.id) {
    // Temporary connections end on logout/switch. Explicitly remembered ones
    // stay on this device and are unavailable until their own Vigía login.
    for (const key of ["vigia-ritmo-session-v1", "vigia-workspace-price-session"]) {
      removeConnection("sessionStorage", key, previous.id);
    }
  }
}

export type StorageName = "sessionStorage" | "localStorage";
export const connectionLocations = ["sessionStorage", "localStorage"] as const;

function read(name: StorageName, key: string, owner: string): Record<string, unknown> | null {
  try {
    const raw = window[name].getItem(key);
    const saved = raw ? JSON.parse(raw) : null;
    return saved && typeof saved === "object" && saved.owner === owner ? saved : null;
  } catch {
    return null;
  }
}

function scoped(key: string, owner: string) {
  return `${key}:${encodeURIComponent(owner)}`;
}

export function readConnection(name: StorageName, key: string, owner: string) {
  return read(name, scoped(key, owner), owner) ?? read(name, key, owner);
}

export function writeConnection<T extends { owner: string }>(name: StorageName, key: string, entry: T) {
  try {
    window[name].setItem(scoped(key, entry.owner), JSON.stringify(entry));
    if (read(name, key, entry.owner)) window[name].removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export function removeConnection(name: StorageName, key: string, owner: string) {
  try {
    window[name].removeItem(scoped(key, owner));
    if (read(name, key, owner)) window[name].removeItem(key);
  } catch {
    // Storage can be blocked on some devices.
  }
}

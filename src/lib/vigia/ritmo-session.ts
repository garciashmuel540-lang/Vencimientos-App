import type { RitmoConnection } from "./ritmo";

const key = "vigia-ritmo-session-v1";
const locations = ["sessionStorage", "localStorage"] as const;
type Location = (typeof locations)[number];

export interface SavedRitmoSession extends RitmoConnection {
  owner: string;
  location: Location;
  store?: string;
}

function read(location: Location) {
  try {
    const raw = window[location].getItem(key);
    if (!raw) return null;
    const saved: unknown = JSON.parse(raw);
    if (
      !saved ||
      typeof saved !== "object" ||
      !("owner" in saved) ||
      typeof saved.owner !== "string" ||
      !("email" in saved) ||
      typeof saved.email !== "string" ||
      !("refreshToken" in saved) ||
      typeof saved.refreshToken !== "string" ||
      !saved.owner ||
      !saved.email ||
      !saved.refreshToken
    ) {
      return null;
    }
    return {
      owner: saved.owner, email: saved.email, refreshToken: saved.refreshToken, location,
      store: "store" in saved && typeof saved.store === "string" ? saved.store : undefined,
    };
  } catch {
    // Browser privacy settings may make storage unavailable.
    return null;
  }
}

function write(owner: string, { email, refreshToken }: RitmoConnection, location: Location, store?: string) {
  try {
    window[location].setItem(key, JSON.stringify({ owner, email, refreshToken, store }));
    return { owner, email, refreshToken, location, store };
  } catch {
    return null;
  }
}

export function readRitmoSession(owner: string): SavedRitmoSession | null {
  for (const location of locations) {
    const saved = read(location);
    if (saved?.owner === owner) return saved;
  }
  return null;
}

export function disconnectRitmoSession(owner?: string, expectedToken?: string) {
  for (const location of locations) {
    if (owner !== undefined) {
      const saved = read(location);
      if (saved?.owner !== owner) continue;
      if (expectedToken !== undefined && saved.refreshToken !== expectedToken) continue;
    }
    try {
      window[location].removeItem(key);
    } catch {
      // Clear the other storage area if this one is unavailable.
    }
  }
}

export function saveRitmoSession(
  owner: string,
  connection: RitmoConnection,
  rememberOnDevice: boolean,
) {
  disconnectRitmoSession(owner);
  return (
    (rememberOnDevice ? write(owner, connection, "localStorage") : null) ??
    write(owner, connection, "sessionStorage")
  );
}

export function replaceRitmoSession(previous: SavedRitmoSession, connection: RitmoConnection) {
  const current = read(previous.location);
  if (
    current?.owner !== previous.owner ||
    current.email !== previous.email ||
    current.refreshToken !== previous.refreshToken
  ) {
    return null;
  }
  return write(previous.owner, connection, previous.location, current.store);
}

// The caller must first verify this store against the RITMO account's current assignments.
export function selectRitmoSessionStore(owner: string, store: string) {
  const current = readRitmoSession(owner);
  if (current) write(owner, current, current.location, store);
}

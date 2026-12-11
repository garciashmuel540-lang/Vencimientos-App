import type { RitmoConnection } from "./ritmo";

import {
  connectionLocations as locations, connectionOwner, readConnection, removeConnection, writeConnection,
  type StorageName as Location,
} from "./account-connections.ts";

const key = "vigia-ritmo-session-v1";


export interface SavedRitmoSession extends RitmoConnection {
  owner: string;
  location: Location;
  store?: string;
}

function read(location: Location, owner: string) {
  const saved = readConnection(location, key, owner);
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
}

function write(owner: string, { email, refreshToken }: RitmoConnection, location: Location, store?: string) {
  return writeConnection(location, key, { owner, email, refreshToken, store })
    ? { owner, email, refreshToken, location, store }
    : null;
}

export function readRitmoSession(owner: string): SavedRitmoSession | null {
  const active = connectionOwner();
  if (active?.id !== owner || !active.isAdmin) return null;
  for (const location of locations) {
    const saved = read(location, owner);
    if (saved?.owner === owner) return saved;
  }
  return null;
}

export function disconnectRitmoSession(owner = connectionOwner()?.id, expectedToken?: string) {
  if (!owner || connectionOwner()?.id !== owner) return;
  for (const location of locations) {
    if (expectedToken === undefined || read(location, owner)?.refreshToken === expectedToken)
      removeConnection(location, key, owner);
  }
}

export function saveRitmoSession(
  owner: string,
  connection: RitmoConnection,
  rememberOnDevice: boolean,
) {
  const active = connectionOwner();
  if (active?.id !== owner || !active.isAdmin) return null;
  if (rememberOnDevice) {
    const saved = write(owner, connection, "localStorage");
    if (saved) {
      removeConnection("sessionStorage", key, owner);
      return saved;
    }
  }
  const saved = write(owner, connection, "sessionStorage");
  if (saved) removeConnection("localStorage", key, owner);
  return saved;
}

export function replaceRitmoSession(previous: SavedRitmoSession, connection: RitmoConnection) {
  const active = connectionOwner();
  if (active?.id !== previous.owner || !active.isAdmin) return null;
  const current = read(previous.location, previous.owner);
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

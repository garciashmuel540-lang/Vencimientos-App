const sessionKey = "vigia-workspace-price-session";

type StorageName = "sessionStorage" | "localStorage";

function storage(name: StorageName): Storage | undefined {
  try {
    return typeof window === "undefined" ? undefined : window[name];
  } catch {
    // Some browser modes block storage entirely.
    return undefined;
  }
}

function read(name: StorageName): string | null {
  try {
    return storage(name)?.getItem(sessionKey) || null;
  } catch {
    return null;
  }
}

function remove(name: StorageName) {
  try {
    storage(name)?.removeItem(sessionKey);
  } catch {
    // Still clear the other storage area if this one is unavailable.
  }
}

function write(name: StorageName, token: string): boolean {
  try {
    const target = storage(name);
    if (!target) return false;
    target.setItem(sessionKey, token);
    return true;
  } catch {
    return false;
  }
}

export function workspacePriceSession() {
  return read("sessionStorage") ?? read("localStorage");
}

export function disconnectWorkspacePrices(expectedToken?: string) {
  for (const name of ["sessionStorage", "localStorage"] as const) {
    if (expectedToken === undefined || read(name) === expectedToken) remove(name);
  }
}

export function saveWorkspacePriceSession(token: string, rememberOnDevice: boolean) {
  disconnectWorkspacePrices();
  // Store only the server-issued session token, never the login credentials.
  return (rememberOnDevice && write("localStorage", token)) || write("sessionStorage", token);
}

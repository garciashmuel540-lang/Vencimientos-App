import { workspaceRecordId, type WorkspaceNoticeAccount } from "./workspace-notices.ts";

const sessionKey = "vigia-workspace-price-session";
const agentSessionKey = "vigia-workspace-expiry-agent";

type WorkspaceStoreAccess = { workspaceRole?: string; username?: string; zoneId?: string };
type BoundWorkspaceAccount = WorkspaceNoticeAccount & WorkspaceStoreAccess;
type StorageName = "sessionStorage" | "localStorage";
export type WorkspaceExpiryAgentSession = { token: string; storeCode: string };

function storage(name: StorageName): Storage | undefined {
  try {
    return typeof window === "undefined" ? undefined : window[name];
  } catch {
    // Some browser modes block storage entirely.
    return undefined;
  }
}

function sessionEntry(name: StorageName): { token: string; account?: BoundWorkspaceAccount } | null {
  try {
    const value = storage(name)?.getItem(sessionKey);
    if (!value) return null;
    if (!value.startsWith("{")) return { token: value };
    const saved = JSON.parse(value);
    if (typeof saved.token !== "string" || !saved.token) return null;
    const workspaceUserId = workspaceRecordId(saved.workspaceUserId);
    return {
      token: saved.token,
      ...(workspaceUserId && typeof saved.owner === "string" && saved.owner && {
        account: {
          token: saved.token, owner: saved.owner, workspaceUserId,
          ...(typeof saved.workspaceRole === "string" && { workspaceRole: saved.workspaceRole }),
          ...(typeof saved.username === "string" && { username: saved.username }),
          ...(typeof saved.zoneId === "string" && { zoneId: saved.zoneId }),
        },
      }),
    };
  } catch {
    return null;
  }
}

function read(name: StorageName) {
  return sessionEntry(name)?.token ?? null;
}

export function workspaceNoticeAccount(owner: string) {
  const entry = sessionEntry("sessionStorage") ?? sessionEntry("localStorage");
  return entry?.account?.owner === owner ? entry.account : null;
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

export function saveWorkspacePriceSession(
  token: string,
  rememberOnDevice: boolean,
  account?: { owner: string; workspaceUserId: string } & WorkspaceStoreAccess,
) {
  disconnectWorkspacePrices();
  // Store the server-issued token and account binding, never login credentials.
  const value = account ? JSON.stringify({ token, ...account }) : token;
  return (rememberOnDevice && write("localStorage", value)) || write("sessionStorage", value);
}

function readAgentSession() {
  try {
    const raw = storage("localStorage")?.getItem(agentSessionKey);
    if (!raw) return null;
    const saved: unknown = JSON.parse(raw);
    if (
      saved && typeof saved === "object" &&
      "owner" in saved && typeof saved.owner === "string" && saved.owner &&
      "token" in saved && typeof saved.token === "string" && saved.token &&
      "storeCode" in saved && typeof saved.storeCode === "string" && /^AMPM\d+$/.test(saved.storeCode)
    ) {
      return { owner: saved.owner, token: saved.token, storeCode: saved.storeCode };
    }
  } catch {
    // Invalid or unavailable storage is equivalent to being disconnected.
  }
  return null;
}

export function workspaceExpiryAgentSession(owner: string): WorkspaceExpiryAgentSession | null {
  const saved = readAgentSession();
  return saved?.owner === owner ? { token: saved.token, storeCode: saved.storeCode } : null;
}

export function saveWorkspaceExpiryAgent(owner: string, { token, storeCode }: WorkspaceExpiryAgentSession) {
  try {
    const local = storage("localStorage");
    if (!local) return false;
    local.setItem(agentSessionKey, JSON.stringify({ owner, token, storeCode }));
    return true;
  } catch {
    return false;
  }
}

export function disconnectWorkspaceExpiryAgent(expectedToken?: string) {
  if (expectedToken !== undefined && readAgentSession()?.token !== expectedToken) return;
  try {
    storage("localStorage")?.removeItem(agentSessionKey);
  } catch {
    // Local storage may be unavailable.
  }
}

export class WorkspaceAgentSessionExpired extends Error {
  constructor() {
    super("Venció la sesión de agente de Workspace. Volvé a conectarte.");
  }
}

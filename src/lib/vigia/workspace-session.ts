import { workspaceAccessFor, type WorkspaceAccess } from "./workspace-access.ts";
import { workspaceRecordId, type WorkspaceNoticeAccount } from "./workspace-notices.ts";

const sessionKey = "vigia-workspace-price-session";
const agentSessionKey = "vigia-workspace-expiry-agent";

type WorkspaceStoreAccess = { access?: WorkspaceAccess; workspaceRole?: string; username?: string; zoneId?: string };
type BoundWorkspaceAccount = Omit<WorkspaceNoticeAccount, "workspaceUserId"> & WorkspaceStoreAccess & { workspaceUserId?: string };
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
    if (!value.startsWith("{")) return null;
    const saved = JSON.parse(value);
    if (typeof saved.token !== "string" || !saved.token || !saved.owner ||
        (saved.access !== "administrator" && saved.access !== "employee") ||
        typeof saved.workspaceRole !== "string" || typeof saved.username !== "string" ||
        workspaceAccessFor(saved.access === "administrator", saved.workspaceRole, saved.username) !== saved.access)
      return null;
    const workspaceUserId = workspaceRecordId(saved.workspaceUserId);
    return {
      token: saved.token,
      ...(typeof saved.owner === "string" && saved.owner && {
        account: {
          token: saved.token, owner: saved.owner, access: saved.access, ...(workspaceUserId && { workspaceUserId }),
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

export function workspaceStoreAccount(owner: string) {
  const entry = sessionEntry("sessionStorage") ?? sessionEntry("localStorage");
  return entry?.account?.owner === owner ? entry.account : null;
}

export function workspaceNoticeAccount(owner: string): WorkspaceNoticeAccount | null {
  const account = workspaceStoreAccount(owner);
  return account?.access === "administrator" && account.workspaceUserId ? {
    owner: account.owner, token: account.token, workspaceUserId: account.workspaceUserId,
  } : null;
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
  account?: Omit<BoundWorkspaceAccount, "token">,
) {
  // Keep the previous connection if writing the new one fails. Never save credentials.
  if (!account?.access) return false;
  const value = JSON.stringify({ token, ...account });
  if (rememberOnDevice && write("localStorage", value)) {
    remove("sessionStorage");
    return workspacePriceSession() === token;
  }
  if (!write("sessionStorage", value)) return false;
  remove("localStorage");
  return true;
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

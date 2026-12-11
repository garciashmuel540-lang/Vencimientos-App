import {
  connectionLocations, connectionOwner, readConnection, removeConnection, writeConnection,
  type StorageName,
} from "./account-connections.ts";
import { workspaceAccessFor, type WorkspaceAccess } from "./workspace-access.ts";
import { workspaceRecordId, type WorkspaceNoticeAccount } from "./workspace-notices.ts";

const sessionKey = "vigia-workspace-price-session";
const agentSessionKey = "vigia-workspace-expiry-agent";

type WorkspaceStoreAccess = { access?: WorkspaceAccess; workspaceRole?: string; username?: string; zoneId?: string };
type BoundWorkspaceAccount = Omit<WorkspaceNoticeAccount, "workspaceUserId"> & WorkspaceStoreAccess & { workspaceUserId?: string };
export type WorkspaceExpiryAgentSession = { token: string; storeCode: string };

function sessionEntry(name: StorageName, owner: string): BoundWorkspaceAccount | null {
  const saved = readConnection(name, sessionKey, owner);
  if (!saved || typeof saved.token !== "string" || !saved.token ||
      (saved.access !== "administrator" && saved.access !== "employee") ||
      typeof saved.workspaceRole !== "string" || typeof saved.username !== "string" ||
      workspaceAccessFor(saved.access === "administrator", saved.workspaceRole, saved.username) !== saved.access)
    return null;
  const workspaceUserId = workspaceRecordId(saved.workspaceUserId);
  return {
    token: saved.token, owner, access: saved.access,
    workspaceRole: saved.workspaceRole, username: saved.username,
    ...(workspaceUserId && { workspaceUserId }),
    ...(typeof saved.zoneId === "string" && { zoneId: saved.zoneId }),
  };
}

function matchesActiveAccount(account: BoundWorkspaceAccount) {
  const active = connectionOwner();
  if (!active || account.owner !== active.id ||
      account.access !== (active.isAdmin ? "administrator" : "employee")) return false;
  return active.isAdmin || !active.storeNumber ||
    account.username?.trim().toUpperCase() === "PM" + active.storeNumber;
}

export function workspaceStoreAccount(owner: string) {
  if (connectionOwner()?.id !== owner) return null;
  for (const name of connectionLocations) {
    const account = sessionEntry(name, owner);
    if (account && matchesActiveAccount(account)) return account;
  }
  return null;
}

export function workspaceNoticeAccount(owner: string): WorkspaceNoticeAccount | null {
  const account = workspaceStoreAccount(owner);
  return account?.access === "administrator" && account.workspaceUserId ? {
    owner: account.owner, token: account.token, workspaceUserId: account.workspaceUserId,
  } : null;
}

export function workspacePriceSession() {
  const owner = connectionOwner()?.id;
  return owner ? workspaceStoreAccount(owner)?.token ?? null : null;
}

export function disconnectWorkspacePrices(expectedToken?: string) {
  const owner = connectionOwner()?.id;
  if (!owner) return;
  for (const name of connectionLocations) {
    if (expectedToken === undefined || sessionEntry(name, owner)?.token === expectedToken)
      removeConnection(name, sessionKey, owner);
  }
}

export function saveWorkspacePriceSession(
  token: string,
  rememberOnDevice: boolean,
  account?: Omit<BoundWorkspaceAccount, "token">,
) {
  // Keep the previous connection if writing the new one fails. Never save credentials.
  if (!account?.access) return false;
  const value = { ...account, token };
  if (!matchesActiveAccount(value)) return false;
  if (rememberOnDevice && writeConnection("localStorage", sessionKey, value)) {
    removeConnection("sessionStorage", sessionKey, account.owner);
    return workspacePriceSession() === token;
  }
  if (!writeConnection("sessionStorage", sessionKey, value)) return false;
  removeConnection("localStorage", sessionKey, account.owner);
  return true;
}

export function workspaceExpiryAgentSession(owner: string): WorkspaceExpiryAgentSession | null {
  if (connectionOwner()?.id !== owner) return null;
  const saved = readConnection("localStorage", agentSessionKey, owner);
  return saved && typeof saved.token === "string" && saved.token &&
    typeof saved.storeCode === "string" && /^AMPM\d+$/.test(saved.storeCode)
    ? { token: saved.token, storeCode: saved.storeCode }
    : null;
}

export function saveWorkspaceExpiryAgent(owner: string, { token, storeCode }: WorkspaceExpiryAgentSession) {
  return connectionOwner()?.id === owner &&
    writeConnection("localStorage", agentSessionKey, { owner, token, storeCode });
}

export function disconnectWorkspaceExpiryAgent(expectedToken?: string) {
  const owner = connectionOwner()?.id;
  if (!owner || (expectedToken !== undefined && workspaceExpiryAgentSession(owner)?.token !== expectedToken)) return;
  removeConnection("localStorage", agentSessionKey, owner);
}

export class WorkspaceAgentSessionExpired extends Error {
  constructor() {
    super("Venció la sesión de agente de Workspace. Volvé a conectarte.");
  }
}

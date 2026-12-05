import type { ChatHistoryMsg } from "./types";

export const SOM_DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.appdata";
const identityScope = "https://www.googleapis.com/auth/userinfo.email";
const api = "https://www.googleapis.com/drive/v3";
const upload = "https://www.googleapis.com/upload/drive/v3/files";
const maxMessages = 24;
const maxText = 1400;
const maxBackup = 110_000;
const credentialWords = /\b(?:contrase(?:ña|na)|password|access[_ -]?token|refresh[_ -]?token|credenciales?|api[_ -]?key|c[oó]digo de verificaci[oó]n|otp|pin de acceso)\b/iu;
type Turn = ChatHistoryMsg & { localSchedule?: boolean; workspaceScope?: unknown };
export type DriveMemory = { fileId: string | null; saved: ChatHistoryMsg[] };
export type DriveGrant = { token: string; expiresAt: number };

export function somDriveTurns(turns: Turn[]): ChatHistoryMsg[] {
  const safe: ChatHistoryMsg[] = [];
  let skipAnswer = false;
  for (const turn of turns) {
    if (!turn || typeof turn.text !== "string" || (turn.role !== "user" && turn.role !== "model")) continue;
    if (turn.role === "user") skipAnswer = Boolean(turn.localSchedule || turn.workspaceScope || credentialWords.test(turn.text));
    if (skipAnswer || turn.localSchedule || turn.workspaceScope || credentialWords.test(turn.text) || !turn.text.trim()) continue;
    safe.push({ role: turn.role, text: turn.text.slice(0, maxText) });
  }
  return safe.slice(-maxMessages);
}

export type ReconciledDriveMemory = { kind: "same" | "import" | "upload" | "conflict"; turns: ChatHistoryMsg[] };
const encoded = (items: ChatHistoryMsg[]) => JSON.stringify(items);
export function reconcileDriveMemory(local: ChatHistoryMsg[], remote: ChatHistoryMsg[]): ReconciledDriveMemory {
  if (encoded(local) === encoded(remote)) return { kind: "same", turns: local };
  if (!local.length) return { kind: "import", turns: remote };
  if (!remote.length) return { kind: "upload", turns: local };
  // Only update when we can prove this chat follows the saved one. Don't silently replace a different thread.
  const extension = (older: ChatHistoryMsg[], newer: ChatHistoryMsg[]) => {
    const overlap = Math.min(older.length, newer.length);
    for (let n = overlap; n >= Math.min(2, older.length); n--) {
      if (encoded(older.slice(-n)) === encoded(newer.slice(0, n))) return true;
    }
    return false;
  };
  if (extension(remote, local)) return { kind: "upload", turns: local };
  if (extension(local, remote)) return { kind: "import", turns: remote };
  return { kind: "conflict", turns: local };
}

type GISResult = { access_token?: string; expires_in?: number; scope?: string; error?: string };
type GIS = {
  initTokenClient: (config: {
    client_id: string; scope: string; hint: string; include_granted_scopes: boolean;
    callback: (result: GISResult) => void; error_callback: () => void;
  }) => { requestAccessToken: (options: { prompt: string }) => void };
};
const oauth = () => (window as Window & { google?: { accounts?: { oauth2?: GIS } } }).google?.accounts?.oauth2;
let loading: Promise<void> | undefined;
export function loadDriveConsent(): Promise<void> {
  if (oauth()) return Promise.resolve();
  return loading ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.onload = () => oauth() ? resolve() : reject(new Error("Google no pudo abrir la autorización."));
    script.onerror = () => { script.remove(); reject(new Error("Google no cargó. Volvé a intentar.")); };
    document.head.append(script);
  }).catch(error => { loading = undefined; throw error; });
}

export function requestDriveGrant(clientId: string, email: string): Promise<DriveGrant> {
  return new Promise((resolve, reject) => {
    const google = oauth();
    if (!google) return reject(new Error("Google no está listo. Volvé a intentar."));
    google.initTokenClient({
      client_id: clientId,
      scope: `${SOM_DRIVE_SCOPE} ${identityScope}`,
      hint: email,
      include_granted_scopes: false,
      error_callback: () => reject(new Error("No se completó la autorización de Google.")),
      callback: result => {
        if (result.error || !result.access_token || !result.scope?.split(" ").includes(SOM_DRIVE_SCOPE))
          return reject(new Error("Drive no quedó autorizado."));
        resolve({ token: result.access_token, expiresAt: Date.now() + (Number(result.expires_in) || 300) * 1000 });
      },
    }).requestAccessToken({ prompt: "select_account" });
  });
}

async function authorized(url: string, token: string, signal: AbortSignal, init: RequestInit = {}) {
  const response = await fetch(url, {
    ...init, cache: "no-store", redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
    headers: { ...init.headers, Authorization: `Bearer ${token}` },
  });
  if (response.status === 401) throw new Error("La autorización de Drive venció. Volvé a conectar.");
  if (!response.ok) throw new Error("No pude acceder a la carpeta de Vigía en Drive.");
  return response;
}

export async function verifyDriveIdentity(email: string, token: string, signal: AbortSignal) {
  const response = await authorized("https://www.googleapis.com/oauth2/v3/userinfo", token, signal);
  const identity = await response.json() as { email?: string; email_verified?: boolean };
  if (!identity.email_verified || identity.email?.toLowerCase() !== email.trim().toLowerCase())
    throw new Error("Elegí en Google el mismo correo con el que iniciaste sesión en Vigía.");
}

async function fileName(owner: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(owner));
  return `vigia-som-${[...new Uint8Array(digest)].map(n => n.toString(16).padStart(2, "0")).join("")}.json`;
}

export async function readDriveMemory(owner: string, token: string, signal: AbortSignal): Promise<DriveMemory> {
  const name = await fileName(owner);
  const filter = new URLSearchParams({
    spaces: "appDataFolder", q: `name = '${name}' and trashed = false`,
    fields: "nextPageToken,files(id,size)", orderBy: "modifiedTime desc", pageSize: "2",
  });
  const listing = await (await authorized(`${api}/files?${filter}`, token, signal)).json() as { files?: { id: string; size?: string }[]; nextPageToken?: string };
  if (listing.nextPageToken || (listing.files?.length ?? 0) > 1)
    throw new Error("Hay más de una copia de la memoria. No voy a sobrescribir ninguna.");
  const file = listing.files?.[0];
  if (!file) return { fileId: null, saved: [] };
  if (!/^[\w-]{6,200}$/.test(file.id) || Number(file.size) > maxBackup)
    throw new Error("La copia de Drive no se pudo validar.");
  const raw = await (await authorized(`${api}/files/${file.id}?alt=media`, token, signal)).text();
  if (raw.length > maxBackup) throw new Error("La copia de Drive es demasiado grande.");
  const backup = JSON.parse(raw) as { owner?: string; v?: number; turns?: Turn[] };
  if (backup?.owner !== owner || backup.v !== 1 || !Array.isArray(backup.turns))
    throw new Error("La copia no pertenece a esta cuenta de Vigía.");
  return { fileId: file.id, saved: somDriveTurns(backup.turns) };
}

export async function writeDriveMemory(
  owner: string, token: string, expected: DriveMemory, turns: ChatHistoryMsg[], signal: AbortSignal,
): Promise<DriveMemory> {
  const current = await readDriveMemory(owner, token, signal);
  if (current.fileId !== expected.fileId || encoded(current.saved) !== encoded(expected.saved))
    throw new Error("Otra sesión modificó la copia de Drive. Volvé a conectar para revisar el hilo.");
  const saved = somDriveTurns(turns);
  if (!saved.length) return current;
  const body = JSON.stringify({ v: 1, owner, turns: saved });
  if (current.fileId) {
    await authorized(`${upload}/${current.fileId}?uploadType=media`, token, signal, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body,
    });
    return { fileId: current.fileId, saved };
  }

  const boundary = `vigia_${crypto.randomUUID()}`;
  const metadata = JSON.stringify({ name: await fileName(owner), parents: ["appDataFolder"], mimeType: "application/json" });
  const payload = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n${body}\r\n--${boundary}--\r\n`;
  const response = await authorized(`${upload}?uploadType=multipart&fields=id`, token, signal, {
    method: "POST", headers: { "Content-Type": `multipart/related; boundary=${boundary}` }, body: payload,
  });
  const file = await response.json() as { id?: string };
  if (!file.id || !/^[\w-]{6,200}$/.test(file.id)) throw new Error("No pude confirmar la copia de Drive.");
  return { fileId: file.id, saved };
}

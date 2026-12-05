export type WorkspaceNotice = Readonly<{
  id: string;
  storeId: string;
  text: string;
  createdAt: string;
}>;

export type WorkspaceNoticeAccount = Readonly<{
  owner: string;
  token: string;
  workspaceUserId: string;
}>;

export type WorkspaceNoticeChoice = Readonly<{
  notice: WorkspaceNotice;
  account: WorkspaceNoticeAccount;
  preparedAt: number;
}>;

export function workspaceRecordId(value: unknown): string | null {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return String(value);
  return typeof value === "string" &&
    /^(?:[0-9]{1,20}|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})$/i.test(value)
    ? value
    : null;
}

export function noticeSeenIntent(question: string): "latest" | "single" | "choose" | number | null {
  const text = question.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "")
    .trim().replace(/[.!]+$/, "");
  if (!/^(?:(?:por favor|som)[, ]+)*(?:(?:quiero que|puedes|podes|podrias) )?marc(?:a(?:lo|la|los|las|me)?|ar|as|es)\b/.test(text)) return null;
  if (!/\b(?:como )?(?:vist[oa]s?|leid[oa]s?)\b/.test(text)) return null;
  if (/\b(todos?|todas?|varios?|lotes?)\b/.test(text) || /marc(a|e)(los|las)\b/.test(text)) return "choose";
  if (/\b(?:ultimo|reciente) aviso\b/.test(text)) return "latest";
  const selected = /\b(?:aviso|numero|nro)\s+(\d{1,2})\b/.exec(text);
  if (selected) return Number(selected[1]);
  return "single";
}

export function selectWorkspaceNotice(
  intent: Exclude<ReturnType<typeof noticeSeenIntent>, null>,
  recent: readonly WorkspaceNotice[],
): WorkspaceNotice | null {
  if (intent === "choose") return null;
  if (typeof intent === "number") return recent[intent - 1] ?? null;
  if (intent === "latest") return recent[0] ?? null;
  return recent.length === 1 ? recent[0] : null;
}

export function workspaceNoticeLabel(notice: WorkspaceNotice) {
  const text = notice.text.replace(/\s+/g, " ").trim();
  const snippet = text.length > 140 ? text.slice(0, 137) + "…" : text;
  const time = new Date(notice.createdAt);
  const when = Number.isNaN(+time) ? "" : new Intl.DateTimeFormat("es-NI", {
    dateStyle: "short", timeStyle: "short", timeZone: "America/Managua",
  }).format(time);
  return `Marcar como visto en Workspace: «${snippet}»${when ? ` · ${when}` : ""}`;
}

type WorkspaceNoticeRequest = <T>(
  table: string, query: URLSearchParams, token: string, rows?: unknown[],
) => Promise<T>;

export async function confirmWorkspaceNotice(
  choice: WorkspaceNoticeChoice,
  getAccount: () => Promise<WorkspaceNoticeAccount | null>,
  request: WorkspaceNoticeRequest,
  now = Date.now(),
): Promise<"marked" | "already-seen"> {
  const { notice, account } = choice;
  if (now < choice.preparedAt || now - choice.preparedAt > 120_000) {
    throw new Error("La confirmación venció. Volvé a pedir que marque el aviso.");
  }
  if (![notice.id, notice.storeId, account.workspaceUserId].every(workspaceRecordId)) {
    throw new Error("No pude comprobar qué aviso debe marcarse.");
  }

  async function assertAccount() {
    const current = await getAccount();
    if (!current || current.owner !== account.owner ||
        current.token !== account.token || current.workspaceUserId !== account.workspaceUserId) {
      throw new Error("Cambió la sesión de Vigía o Workspace. Volvé a pedir la acción.");
    }
  }

  await assertAccount();
  const rows = await request<{ id: unknown; texto?: string; created_at?: string }[]>(
    "pizarra", new URLSearchParams({
      select: "id,texto,created_at",
      id: `eq.${notice.id}`, activa: "eq.true", limit: "2",
    }), account.token,
  );
  if (rows.length !== 1 || workspaceRecordId(rows[0].id) !== notice.id ||
      rows[0].texto !== notice.text || rows[0].created_at !== notice.createdAt) {
    throw new Error("El aviso cambió o ya no está disponible. No marqué nada.");
  }

  const matches = await request<{ id: unknown }[]>("pizarra_notificaciones", new URLSearchParams({
    select: "id", pizarra_id: `eq.${notice.id}`, tienda_id: `eq.${notice.storeId}`, limit: "2",
  }), account.token);
  const notification = matches.length === 1 ? workspaceRecordId(matches[0].id) : null;
  if (!notification) {
    throw new Error("Workspace no ofrece una notificación única para ese aviso y esa tienda. No marqué nada.");
  }

  const seen = async () => (await request<unknown[]>("pizarra_vistas", new URLSearchParams({
    select: "notificacion_id", notificacion_id: `eq.${notification}`,
    usuario_id: `eq.${account.workspaceUserId}`, limit: "1",
  }), account.token)).length === 1;
  if (await seen()) return "already-seen";
  await assertAccount();

  try {
    await request("pizarra_vistas", new URLSearchParams(), account.token, [{
      notificacion_id: notification, usuario_id: account.workspaceUserId,
    }]);
  } catch {
    // A timeout or another device marking the same item can look like a failed write.
    // Check the result, but do not send the write a second time.
  }
  if (await seen().catch(() => false)) return "marked";
  throw new Error("Workspace no confirmó que se marcara el aviso. Revisalo en la Pizarra antes de reintentar.");
}

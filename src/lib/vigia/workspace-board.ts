// Only the caller's existing store and zone filters are used for this read.
const PAGE = 100;
const MAX_PAGES = 8;
const MAX_BODY = 48_000;
const imageOrigin = "https://ezjofbioyuodoblrujmm.supabase.co";
const imagePath = "/storage/v1/object/public/workspace-images/";

export type WorkspaceBoardRow = {
  id?: unknown;
  texto?: string | null;
  created_at: string;
  imagen_url?: string | null;
  tag?: string | null;
};

export type WorkspaceBoardDetail = Readonly<{
  number: number;
  date: string;
  body: string;
  source: string;
  image: string | null;
  hasAttachment: boolean;
  clipped: boolean;
  comments?: readonly string[];
  commentsPartial?: boolean;
}>;

type BoardReader = <T>(table: string, filters: Record<string, string>) => Promise<T[]>;

export async function readWorkspaceBoard(
  read: BoardReader,
  store: string,
  zone: string | null,
  signal?: AbortSignal,
  visibleStoreCode?: string,
) {
  async function readScope(filter: Record<string, string>, label: string) {
    const entries: { row: WorkspaceBoardRow; source: string }[] = [];
    for (let page = 0; page < MAX_PAGES; page++) {
      signal?.throwIfAborted();
      const rows = await read<WorkspaceBoardRow>("pizarra", {
        ...filter,
        select: "id,texto,created_at,imagen_url,tag",
        order: "created_at.desc,id.desc",
        activa: "eq.true",
        offset: String(page * PAGE), limit: String(PAGE),
      });
      entries.push(...rows.map((row) => ({ row, source: label })));
      if (rows.length < PAGE) return { entries, partial: false };
    }
    return { entries, partial: true };
  }
  const [own, zonal] = await Promise.all([
    readScope({ tienda_id: store }, "Pizarra de tienda"),
    zone ? readScope({ zona_id: zone }, "Pizarra de zona") : Promise.resolve({ entries: [], partial: false }),
  ]);
  signal?.throwIfAborted();
  const valid = [...own.entries, ...zonal.entries].filter(({ row }) => row &&
    typeof row.created_at === "string" && Number.isFinite(Date.parse(row.created_at)) &&
    (typeof row.texto === "string" && row.texto.trim() || typeof row.imagen_url === "string" && row.imagen_url));
  // Workspace's own zone board hides turn handovers addressed to a different store.
  const scoped = valid.filter(({ row }) => {
    const recipient = (row.texto ?? "").match(/^⚠️ (?:Entrega de turno inconforme en|El turno AM de) (AMPM\d+)/i)?.[1];
    return !recipient || recipient.toUpperCase() === visibleStoreCode;
  });
  const unique = new Map(scoped.map((entry) => {
    const { row } = entry;
    const key = typeof row.id === "string" || typeof row.id === "number"
      ? String(row.id) : [row.created_at, row.texto, row.imagen_url].join(":");
    return [key, entry];
  }));
  return {
    entries: [...unique.values()].sort((a, b) =>
      Date.parse(b.row.created_at) - Date.parse(a.row.created_at)),
    partial: own.partial || zonal.partial,
  };
}

const normalize = (s: string) => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
const stops = new Set([
  "aviso", "avisos", "busca", "buscame", "completo", "completa", "completos", "comunicado", "comunicados",
  "cual", "cuales", "cuanto", "cuantos", "cuantas", "dame", "datos", "del", "detalle", "detalles", "dice", "encontra", "entero", "entera", "hay", "hoy", "informa", "informacion", "mas",
  "lee", "leer", "los", "las", "mejor", "mostra", "mostrame", "muestra", "muestrame", "pizarra",
  "publicado", "que", "quiero", "reciente", "recientes", "sobre", "tema", "toda", "todo", "todos", "todas",
  "un", "una", "ultima", "ultimas", "ultimo", "ultimos", "ver", "zona", "workspace",
]);

export function rankWorkspaceBoard<T extends { row: WorkspaceBoardRow }>(entries: T[], question: string) {
  const words = [...new Set(normalize(question).match(/[a-z0-9]{2,}/g) ?? [])]
    .filter(word => !stops.has(word) && (word.length >= 3 || /\d/.test(word)));
  if (!words.length) return entries;
  const scores = entries.map((entry) => {
    const body = new Set(normalize(entry.row.texto ?? "").match(/[a-z0-9]{2,}/g) ?? []);
    return { entry, rank: words.reduce((score, word) => score + (body.has(word) ? 1 : 0), 0) };
  });
  return scores.filter(({ rank }) => rank > 0).sort((a, b) => b.rank - a.rank).map(({ entry }) => entry);
}

export function workspaceBoardLines(text: string) {
  return text.replace(/[^\S\r\n]*(?=[•▪]\s)/g, "\n").split(/\r?\n/)
    .map(line => line.trim().replace(/^[•▪]\s*/, "")).filter(Boolean);
}

export function hotDogBoardTargets<T extends { row: WorkspaceBoardRow }>(entries: T[], store: string) {
  const matched = /^AMPM(\d{1,4})$/.exec(store);
  if (!matched) return [];
  const matchesStore = new RegExp(`^(?:[-–—*]\\s*)?(?:a|ampm)\\s*-?\\s*${matched[1]}(?!\\d)`, "i");
  // A number in historical sales or a mention of another store is not a promo target.
  const target = /\b(?:promos?|promociones|meta|cuota|objetivo|estimad[oa]s?|proyectad[oa]s?)\b/;
  const count = /\d[\d.,]*\s+hot[\s-]*dogs?\b/i;
  const seen = new Set<string>();
  return entries.flatMap(entry => {
    const text = entry.row.texto ?? "";
    const lines = workspaceBoardLines(text);
    const publishContext = target.test(normalize(lines.slice(0, 4).join(" ")));
    return lines.flatMap((line, index) => {
      if (!matchesStore.test(line)) return [];
      // Line wrapping can move quantities to the next line; never include a different store.
      const next = lines[index + 1];
      const continuation = next && !/^(?:[aA](?:[mM][pP][mM])?\s*-?\s*\d+|total\b)/i.test(next) ? next : "";
      const ownLine = line.split(/[,;]\s*(?=(?:a|ampm)\s*-?\s*\d+\b)/i)[0];
      const candidate = !count.test(ownLine) && continuation ? `${ownLine} ${continuation}` : ownLine;
      if (candidate.length > 750 || !count.test(candidate) ||
          (!publishContext && !target.test(normalize(candidate)))) return [];
      const key = normalize(candidate);
      if (seen.has(key)) return [];
      seen.add(key);
      return [{ entry, line: candidate }];
    });
  });
}

export function workspaceBoardDetail(
  entry: { row: WorkspaceBoardRow; source: string },
  number: number,
): WorkspaceBoardDetail {
  const { row } = entry;
  let image: string | null = null;
  if (row.imagen_url) {
    try {
      const parsed = new URL(row.imagen_url);
      if (parsed.origin === imageOrigin && parsed.pathname.startsWith(imagePath) && !parsed.search && !parsed.hash) {
        image = parsed.href;
      }
    } catch { /* Only Workspace-hosted board images are loaded. */ }
  }
  const body = (row.texto ?? "").trim();
  return {
    number, body: body.slice(0, MAX_BODY), source: entry.source, image,
    hasAttachment: Boolean(row.imagen_url), clipped: body.length > MAX_BODY,
    date: new Date(row.created_at).toLocaleString("es-NI", {
      timeZone: "America/Managua", dateStyle: "medium", timeStyle: "short",
    }),
  };
}

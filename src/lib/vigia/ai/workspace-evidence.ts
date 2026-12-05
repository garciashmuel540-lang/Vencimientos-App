const paths = {
  asistencia: "/localizacion", pizarra: "/dashboard", "pizarra-hot-dog": "/dashboard",
  chat: "/dashboard", precios: "/cambios-precio", promos: "/promos-tienda", checklist: "/checklist",
  inventario: "/inventory", semaforo: "/semaforo-agentes", "semaforo-negro": "/checklist",
  "hot-dog": "/food-service/plan_hot_dog.html", "food-service": "/food-service",
  quejas: "/quejas", comprobantes: "/comprobantes", planimetria: "/planimetria-tienda",
} as const;

export type WorkspaceEvidence = {
  section: keyof typeof paths;
  title: string;
  path: typeof paths[keyof typeof paths];
  store: string;
  readAt: string;
  text: string;
  partial: boolean;
};

export function workspaceEvidence(
  section: WorkspaceEvidence["section"], title: string, store: string, readAt: string, body: string,
): WorkspaceEvidence | null {
  // The response comes from the app's source reader, not from a model. Decode its
  // simple display formatting only; nothing from Workspace is rendered as HTML.
  const text = body.trim().replace(/^#{1,6}\s*/gm, "").replace(/(?<!\\)\*\*/g, "")
    .replace(/^[^\S\n]*- +/gm, "• ").replace(/\\([\\`*_\[\]~|#+.!()\-])/g, "$1")
    .replace(/&(amp|lt|gt);/g, (_, entity) => entity === "amp" ? "&" : entity === "lt" ? "<" : ">")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "");
  if (!text) return null;
  const limit = 2400;
  const partial = text.length > limit;
  const cut = partial ? Math.max(text.lastIndexOf("\n", limit), text.lastIndexOf(" ", limit)) : -1;
  return {
    section, title, path: paths[section], store, readAt, partial,
    text: partial ? `${text.slice(0, cut > limit / 2 ? cut : limit).trimEnd()}…` : text,
  };
}

export function wrapWorkspaceEvidence(
  text: string, measure: (value: string) => number, maxWidth: number, maxLines = 34,
): { lines: string[]; clipped: boolean } {
  const lines: string[] = [];
  for (const paragraph of text.split(/\n/)) {
    if (!paragraph.trim()) { if (lines.at(-1)) lines.push(""); continue; }
    let line = "";
    for (const word of paragraph.trim().split(/\s+/)) {
      const joined = line ? `${line} ${word}` : word;
      if (measure(joined) <= maxWidth) { line = joined; continue; }
      if (line) lines.push(line);
      line = "";
      for (const char of word) {
        if (line && measure(line + char) > maxWidth) { lines.push(line); line = ""; }
        line += char;
      }
    }
    if (line) lines.push(line);
  }
  return { lines: lines.slice(0, maxLines), clipped: lines.length > maxLines };
}

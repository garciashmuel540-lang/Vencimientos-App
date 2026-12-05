// The server and the providers accept fixed labels only, never the question or Workspace records.
export const workspaceRoutingTopics = [
  "asistencia", "pizarra", "chat", "precios", "promos", "checklist", "inventario",
  "semaforo", "food-service", "quejas", "comprobantes", "planimetria",
] as const;
export type WorkspaceRoutingTopic = typeof workspaceRoutingTopics[number];

const aliases: Record<WorkspaceRoutingTopic, RegExp> = {
  asistencia: /\b(fichajes?|entradas?|llegadas?|puntualidad)\b/,
  pizarra: /\b(anuncios?|recordatorios?|circulares?|publicaciones?|notificaciones?)\b/,
  chat: /\b(mensajitos?|mensajes?|conversaciones?|respondieron)\b/,
  precios: /\b(tarifas?|etiquetas?|costos?|abarato|encarecio)\b/,
  promos: /\b(descuentos?|rebajados?|combos?|ofertaron)\b/,
  checklist: /\b(pendientes?|asignaciones?|actividades?|por hacer)\b/,
  inventario: /\b(stock|existencias?|agotados?|faltantes?)\b/,
  semaforo: /\b(cumplimiento|puntajes?|puntaje|resultados de los agentes)\b/,
  "food-service": /\b(comida preparada|alimentos preparados|cocina)\b/,
  quejas: /\b(inconformidades?|insatisfaccion|molestias?)\b/,
  comprobantes: /\b(recibos?|justificantes?)\b/,
  planimetria: /\b(estantes?|estanterias?|distribucion de estantes|exhibiciones?)\b/,
};

export function workspaceRoutingHints(question: string): WorkspaceRoutingTopic[] {
  const text = question.slice(0, 1000).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  // Preserve the caller's order but never pass the matched words or neighboring text.
  return workspaceRoutingTopics.flatMap((topic) => {
    const index = text.search(aliases[topic]);
    return index < 0 ? [] : [{ topic, index }];
  }).sort((a, b) => a.index - b.index).slice(0, 5).map(({ topic }) => topic);
}

export function parseWorkspaceRoute(output: string, candidates: WorkspaceRoutingTopic[]) {
  try {
    const parsed = JSON.parse(output.trim().replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/gi, "")) as
      { topics?: unknown } | null;
    if (!Array.isArray(parsed?.topics) || parsed.topics.length < 1 || parsed.topics.length > candidates.length)
      return null;
    const topics = parsed.topics as WorkspaceRoutingTopic[];
    if (!topics.every((topic) => candidates.includes(topic)) || new Set(topics).size !== topics.length)
      return null;
    return topics;
  } catch {
    return null;
  }
}

export const SPEECH_SEGMENT_LENGTH = 360;

export function splitSpeech(
  text: string,
  limit = SPEECH_SEGMENT_LENGTH,
  firstLimit = limit,
): string[] {
  const segments: string[] = [];
  let remaining = text.trim();
  // Keep short answers in one clip. Longer answers get a smaller opening clip.
  while (remaining.length > (segments.length === 0 ? Math.min(limit, firstLimit + 45) : limit)) {
    const segmentLimit = segments.length === 0 ? Math.min(limit, firstLimit) : limit;
    const window = remaining.slice(0, segmentLimit + 1);
    const sentenceEnd = [...window.matchAll(/[.!?;](?=\s)/g)].at(-1)?.index;
    const boundary =
      sentenceEnd !== undefined && sentenceEnd >= segmentLimit / 2
        ? sentenceEnd + 1
        : window.lastIndexOf(" ");
    const cut = boundary > 0 ? Math.min(boundary, segmentLimit) : segmentLimit;
    segments.push(remaining.slice(0, cut).trim());
    remaining = remaining.slice(cut).trimStart();
  }
  if (remaining) segments.push(remaining);
  return segments;
}

const normalizeLabel = (text: string) =>
  text.toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "");

const spokenDate = new Intl.DateTimeFormat("es-NI", {
  day: "numeric",
  month: "long",
  timeZone: "UTC",
  year: "numeric",
});

function sayDate(value: string) {
  const iso = /^(\d{4})\s*-\s*(\d{1,2})\s*-\s*(\d{1,2})$/.exec(value);
  const local = /^(\d{1,2})\s*[/-]\s*(\d{1,2})\s*[/-]\s*(\d{4})$/.exec(value);
  const parts = iso ? iso.slice(1) : local && [local[3], local[2], local[1]];
  if (!parts) return value;
  const [year, month, day] = parts;
  const date = new Date(`${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}T00:00:00Z`);
  return date.getUTCDate() === Number(day) ? spokenDate.format(date) : value;
}

function narrateTable(table: HTMLTableElement): string {
  const headers = Array.from(table.tHead?.rows[0]?.cells ?? [], (cell) => cell.textContent?.trim() ?? "");
  const labels = headers.map(normalizeLabel);
  const product = labels.findIndex((label) => /\b(producto|nombre|articulo|descripcion|lote)\b/.test(label));
  const quantity = labels.findIndex((label) => /^(cantidad|unidades?|cant\b|stock|existencias?)/.test(label));
  const expires = labels.findIndex((label) => /\b(vencimiento|caducidad|vence|vencen|expira|expiracion|vto)\b/.test(label));
  const date = expires === -1 ? labels.indexOf("fecha") : expires;
  const status = labels.indexOf("estado");
  const rows = Array.from(table.tBodies).flatMap((body) => Array.from(body.rows));
  return rows.map((row) => {
    const values = Array.from(row.cells, (cell) => {
      const value = cell.textContent?.trim() ?? "";
      return /^(?:[-–—]+|n\/d|n\/a)$/i.test(value) ? "" : value;
    });
    const name = values[product];
    const amount = values[quantity];
    const state = normalizeLabel(values[status] ?? "");
    const expired = /^(?:expired|vencid[oa]s?|caducad[oa]s?)\b/.test(state);
    const isExpiry = expires !== -1 || (date !== -1 && /^(?:soon|expired|vencid|por vencer|proxim)/.test(state));
    if (isExpiry && name && values[date]) {
      const singular = /^1(?:[.,]0+)?(?:\s|$)/.test(amount ?? "");
      const count = /^\d+(?:[.,]\d+)?$/.test(amount ?? "")
        ? `${amount} ${singular ? "unidad" : "unidades"}` : amount;
      const verb = expired ? (singular || !count ? "venció" : "vencieron") : (singular || !count ? "vence" : "vencen");
      const when = sayDate(values[date]);
      const timing = /^(hoy|ayer|manana|(?:hace|en)\s)\b/.test(normalizeLabel(when)) ? when : `el ${when}`;
      return count ? `Tenés ${count} de ${name} que ${verb} ${timing}.` : `${name} ${verb} ${timing}.`;
    }
    const subject = product === -1 ? 0 : product;
    const details = values.flatMap((value, index) => {
      if (index === subject || !value) return [];
      if (index === quantity && /^\d+(?:[.,]\d+)?$/.test(value)) {
        return [`${value} ${/^1(?:[.,]0+)?$/.test(value) ? "unidad" : "unidades"}`];
      }
      if (labels[index] === "precio") return [`a ${value}`];
      return [headers[index] ? `${headers[index].toLowerCase()}: ${value}` : value];
    });
    return values[subject] || details.length ? `${[values[subject], ...details].filter(Boolean).join(", ")}.` : "";
  }).filter(Boolean).join(" ");
}

export function speechText(root: HTMLElement): string {
  function read(node: Node): string {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? "";
    if (!(node instanceof HTMLElement)) return "";
    if (node.tagName === "TABLE") {
      return `${narrateTable(node as HTMLTableElement)} `;
    }
    if (node.tagName === "BR") return " ";
    const text = Array.from(node.childNodes, read).join("");
    if (/^(?:P|LI|H[1-6]|BLOCKQUOTE|PRE)$/.test(node.tagName)) {
      return `${text.trim().replace(/([^.!?…:])$/, "$1.")} `;
    }
    return text;
  }
  return read(root)
    .replace(/[\p{Extended_Pictographic}\p{Emoji_Presentation}\uFE0F\u200D]/gu, "")
    .replace(/(?:^|\s)[•▪*|]+(?=\s|$)/g, " ")
    .replace(/C\$\s*(\d+(?:[.,]\d+)*)/g, "$1 córdobas")
    .replace(/\s+([,.!?])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

export function selectSpanishMaleVoice<
  T extends { lang: string; name: string; localService?: boolean },
>(voices: T[]): T | undefined {
  const score = (voice: T) => {
    const lang = voice.lang.toLowerCase().replace("_", "-");
    const regional =
      lang === "es-ni" ? 40 : /^(es-us|es-mx|es-419)$/.test(lang) ? 30 : lang === "es-es" ? 10 : 20;
    return regional + (/natural|premium|enhanced/i.test(voice.name) ? 7 : 0);
  };
  return voices
    .filter((voice) => {
      if (!/^es(?:[-_]|$)/i.test(voice.lang)) return false;
      // Web Speech exposes names and locales without a gender field.
      const name = voice.name.normalize("NFD").replace(/\p{Diacritic}/gu, "");
      return /\b(male|masculin[oa]|hombre|jorge|diego|juan|carlos|raul|pablo|andres|fernando|miguel|mateo|enrique|alvaro|manuel|daniel|francisco|sergio|felipe|emilio|agustin|rodrigo|angel|antonio|alonso|pedro|gerardo|hector|fabio)\b/i.test(
        name,
      );
    })
    .sort((a, b) => score(b) - score(a))[0];
}

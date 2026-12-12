import { formatRecountCross, recountCrosses, recountCrossCode, recountCrossUnit } from "./recount-cross";
import { loadSavedRecountFont } from "./recount-font";
import { compareRecount, quantity, type Recount, type RecountItem } from "./recounts";

const width = 960;
const height = 1280;
const imageScale = 3;
const numbers = new Intl.NumberFormat("es-NI", { maximumFractionDigits: 6 });
const dates = new Intl.DateTimeFormat("es-NI", { dateStyle: "long", timeZone: "UTC" });

const headings = ["Código", "Descripción", "Sistema", "Físico", "Faltantes", "Sobrantes"];
const columnWidths = [18, 37, 11, 8, 13, 13];

const styles = `
article { position:relative; box-sizing:border-box; width:${width}px; height:${height}px;
  padding:30px 40px 0; background:white; color:#151515;
  font:18px/1.2 VigiaRecountBell,"Latin Modern Roman","Times New Roman",serif;
  --rule:#a3a3a3; --cross-rule:#666; }
.running-head { display:flex; justify-content:space-between; align-items:end; gap:18px;
  border-bottom:1px solid var(--rule); font-size:16px; padding-bottom:3px; }
.running-head span:first-child { font-variant:small-caps; overflow-wrap:anywhere; }
.running-head time { flex:none; }
.report-title { text-align:center; padding:22px 0 21px; }
.report-title h1 { margin:0; font-size:31px; line-height:1.13; text-transform:uppercase;
  overflow-wrap:anywhere; }
.report-title p { margin:3px 0 0; font-size:20px; line-height:1.2; font-style:italic; }

.recount-table { table-layout:fixed; border-collapse:collapse; width:100%;
  margin:0 auto; font-size:18.5px; font-variant-numeric:tabular-nums; }
.recount-table th, .recount-table td { border:1px solid var(--rule); padding:0.5px 8px;
  line-height:20px; vertical-align:middle; text-align:left; overflow-wrap:anywhere; }
.recount-table th { background:#ededed; font-size:18px; font-weight:bold; }
.recount-table td:first-child { padding-right:4px; font-size:17px; }
.recount-table th:nth-child(n+3), .recount-table td:nth-child(n+3) { text-align:center; padding-inline:2px; }
.recount-table .recount-category th { padding:4px 8px; text-align:left; background:#e0e5e9; }
.recount-table .recount-shortage { color:#802425; background:#f9cccf; font-weight:bold; }
.recount-table .recount-surplus { color:#173f18; background:#d5edd1; font-weight:bold; }

.recount-crosses { margin:18px 0 0; }
.recount-table[hidden] + .recount-crosses { margin-top:0; }
.recount-crosses h2 { margin:0 0 10px; font-size:22px; line-height:1.2; }
.recount-crosses ul { margin:0; border:1px solid var(--cross-rule); padding:0; list-style:none; }
.recount-crosses li { display:grid; grid-template-columns:minmax(0,1fr) auto; align-items:center;
  gap:12px; padding:5px 9px; font-size:18px; overflow-wrap:anywhere; }
.recount-crosses li + li { border-top:1px solid var(--cross-rule); }
.cross-result { text-align:right; max-width:160px; }
.cross-result.pending { color:#854d0e; background:#fef3c7; }
.cross-result.shortage { color:#8e2729; }
.cross-result.surplus { color:#245724; }
.cross-check { display:inline-block; width:15px; height:15px; vertical-align:-1px; margin-left:4px; }
.recount-crosses p { margin:6px 0 0; font-size:16px; }

footer { position:absolute; bottom:30px; left:40px; right:40px; text-align:center;
  border-top:1px solid var(--rule); padding-top:6px; font-size:16px; }
`;

function caption(title: string, categories: Set<string>) {
  const name = (title || "").trim().replace(/^(?:reconteo|recuento|conteo)\s+de\s+/i, "");
  if (name && !/^(?:reconteo|recuento|conteo)(?: diario)?$/i.test(name))
    return `Conteo de ${name}`;
  return `Conteo de ${categories.size === 1 ? [...categories][0] : "inventario"}`;
}

function drawPage(ctx: CanvasRenderingContext2D, paper: HTMLElement) {
  const page = paper.getBoundingClientRect();
  ctx.scale(imageScale, imageScale);
  ctx.translate(-page.left, -page.top);
  ctx.fillStyle = "#fff";
  ctx.fillRect(page.left, page.top, page.width, page.height);

  const cells = paper.querySelectorAll("th, td");
  for (const cell of cells) {
    const box = cell.getBoundingClientRect();
    ctx.fillStyle = getComputedStyle(cell).backgroundColor;
    ctx.fillRect(box.left, box.top, box.width, box.height);
  }
  for (const cell of cells) {
    const box = cell.getBoundingClientRect();
    ctx.strokeStyle = getComputedStyle(cell).borderTopColor;
    ctx.strokeRect(box.left, box.top, box.width, box.height);
  }
  for (const element of paper.querySelectorAll(".running-head, footer, .recount-crosses ul, .recount-crosses li + li")) {
    if (!element.getClientRects().length) continue;
    const box = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    const running = element.classList.contains("running-head");
    ctx.strokeStyle = running ? style.borderBottomColor : style.borderTopColor;
    if (element.tagName === "UL") {
      ctx.strokeRect(box.left, box.top, box.width, box.height);
    } else {
      const y = running ? box.bottom - .5 : box.top + .5;
      ctx.beginPath();
      ctx.moveTo(box.left, y);
      ctx.lineTo(box.right, y);
      ctx.stroke();
    }
  }

  // Use the browser's laid-out text fragments so long descriptions wrap exactly
  // as they did during pagination. Paint text directly to keep device fonts in PNGs.
  const range = document.createRange();
  const walker = document.createTreeWalker(paper, NodeFilter.SHOW_TEXT);
  ctx.textBaseline = "middle";
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    const element = node.parentElement;
    if (!element || element.tagName === "STYLE" || !element.getClientRects().length) continue;
    const style = getComputedStyle(element);
    ctx.fillStyle = style.color;
    ctx.font = `${style.fontStyle} ${style.fontVariantCaps === "small-caps" ? "small-caps " : ""}${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    range.selectNodeContents(node);
    const fragments = range.getClientRects();
    if (fragments.length === 1) {
      const box = fragments[0];
      const text = style.textTransform === "uppercase" ? node.data.toLocaleUpperCase("es-NI") : node.data;
      if (box.width) ctx.fillText(text, box.left, box.top + box.height / 2);
      continue;
    }
    let line = "";
    let lineBox: DOMRect | undefined;
    let offset = 0;
    const paintLine = () => {
      if (lineBox) ctx.fillText(line.trimEnd(), lineBox.left, lineBox.top + lineBox.height / 2);
    };
    for (const character of node.data) {
      range.setStart(node, offset);
      offset += character.length;
      range.setEnd(node, offset);
      const box = range.getBoundingClientRect();
      if (!box.width) continue;
      if (lineBox?.top !== box.top) {
        paintLine();
        line = "";
        lineBox = box;
      }
      line += style.textTransform === "uppercase" ? character.toLocaleUpperCase("es-NI") : character;
    }
    paintLine();
  }

  for (const check of paper.querySelectorAll(".cross-check")) {
    if (!check.getClientRects().length) continue;
    const box = check.getBoundingClientRect();
    ctx.save();
    ctx.translate(box.left, box.top);
    ctx.scale(box.width / 16, box.height / 16);
    ctx.strokeStyle = getComputedStyle(check).color;
    ctx.lineWidth = 1.8;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.stroke(new Path2D("M2.5 8.5 6.2 12 13.5 4"));
    ctx.restore();
  }
}

async function renderPage(paper: HTMLElement): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = width * imageScale;
  canvas.height = height * imageScale;
  try {
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("No se pudo preparar el reporte.");
    drawPage(ctx, paper);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("No se pudo crear la imagen."))),
        "image/png",
      ),
    );
  } finally {
    canvas.width = canvas.height = 0;
  }
}

export type CountSheetRow = {
  status: ReturnType<typeof compareRecount>["status"] | "pending";
  cells: string[];
  section?: string;
};

export function recountShareRow(item: Pick<RecountItem, "code" | "name" | "system" | "physical">): CountSheetRow | null {
  const count = quantity(item.physical);
  if (count === null) return null;
  const system = quantity(item.system);
  const { difference, status } = compareRecount(item);
  return {
    status,
    cells: [
      item.code || "",
      item.name,
      system === null ? "—" : numbers.format(system),
      numbers.format(count),
      difference === null ? "—" : numbers.format(Math.max(0, -difference)),
      difference === null ? "—" : numbers.format(Math.max(0, difference)),
    ],
  };
}

export function makeRecountShareCaption(
  items: readonly Pick<RecountItem, "code" | "name" | "system" | "physical">[],
) {
  const crosses = recountCrosses(items);
  const matches = new Map(crosses.filter((cross) => !cross.verifySize).map((cross) => [cross.shortage.code, cross]));
  const lines = items.flatMap((item) => {
    const { status, difference } = compareRecount(item);
    if (status !== "falta" || difference === null) return [];
    const name = item.name.replace(/\s+/g, " ").trim() || item.code.trim() || "Artículo sin nombre";
    const cross = matches.get(recountCrossCode(item.code));
    const amount = cross ? cross.needed - cross.offered : -difference;
    if (amount <= 0) return [];
    const noun = cross ? " " + recountCrossUnit(cross, amount) : "";
    return [`• ${name}: ${amount === 1 ? "falta" : "faltan"} ${numbers.format(amount)}${noun}`];
  });
  return {
    text: lines.length ? ["Faltantes", ...lines].join("\n") : "",
    needsSizeCheck: crosses.some((cross) => cross.verifySize),
  };
}

function completeCheck() {
  const marker = document.createElement("span");
  marker.className = "cross-check";
  marker.setAttribute("aria-hidden", "true");
  return marker;
}

export async function makeRecountImages(doc: Recount): Promise<File[]> {
  const rows: CountSheetRow[] = [];
  const categories = new Set<string>();
  for (const item of doc.items) {
    const row = recountShareRow(item);
    if (!row) continue;
    rows.push(row);
    const category = item.category?.trim();
    if (category && category !== "Documento") categories.add(category);
  }
  return makeCountSheetImages({
    rows,
    date: doc.date,
    title: caption(doc.title, categories),
    fileStem: `recuento-${doc.date}`,
    crosses: recountCrosses(doc.items),
  });
}

export async function makeCountSheetImages({
  rows,
  date: isoDate,
  title,
  fileStem,
  crosses = [],
}: {
  rows: readonly CountSheetRow[];
  date: string;
  title: string;
  fileStem: string;
  crosses?: ReturnType<typeof recountCrosses>;
}): Promise<File[]> {
  if (!rows.length) throw new Error("No hay artículos contados para compartir.");
  const date = new Date(isoDate + "T00:00:00Z");
  if (!Number.isFinite(date.getTime())) throw new Error("Elegí la fecha del recuento.");

  const formattedDate = dates.format(date);
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;left:-10000px;top:0;pointer-events:none";
  host.setAttribute("aria-hidden", "true");
  const root = host.attachShadow({ mode: "open" });
  const paper = document.createElement("article");
  const sheetStyle = document.createElement("style");
  await loadSavedRecountFont();
  sheetStyle.textContent = styles;

  const runningHead = document.createElement("header");
  runningHead.className = "running-head";
  const runningTitle = document.createElement("span");
  runningTitle.textContent = title;
  const runningDate = document.createElement("time");
  runningDate.dateTime = isoDate;
  runningDate.textContent = formattedDate;
  runningHead.append(runningTitle, runningDate);

  const titleBlock = document.createElement("div");
  titleBlock.className = "report-title";
  const heading = document.createElement("h1");
  heading.textContent = title;
  const subtitle = document.createElement("p");
  subtitle.textContent = `Inventario Físico vs. Sistema — ${formattedDate}`;
  titleBlock.append(heading, subtitle);

  const content = document.createElement("div");
  const table = document.createElement("table");
  table.className = "recount-table";
  const columns = document.createElement("colgroup");
  for (const percent of columnWidths) {
    const col = document.createElement("col");
    col.style.width = `${percent}%`;
    columns.append(col);
  }
  table.append(columns);
  const headerRow = table.createTHead().insertRow();
  for (const label of headings) {
    const th = document.createElement("th");
    th.scope = "col";
    th.textContent = label;
    headerRow.append(th);
  }
  const body = table.createTBody();

  const crossSection = document.createElement("section");
  crossSection.className = "recount-crosses";
  const crossTitle = document.createElement("h2");
  crossTitle.textContent = "Cruces del recuento";
  const note = document.createElement("p");
  note.textContent = "* El faltante se conserva hasta verificar el tamaño.";
  const crossList = document.createElement("ul");
  crossSection.append(crossTitle, crossList, note);
  content.append(table, crossSection);

  const footer = document.createElement("footer");
  footer.textContent = "Página 1 de 1";
  paper.append(sheetStyle, runningHead, titleBlock, content, footer);
  root.append(paper);
  document.body.append(host);

  type Sheet = { rows: HTMLTableRowElement[]; crosses: HTMLLIElement[] };
  const sheets: Sheet[] = [];
  let sheet: Sheet = { rows: [], crosses: [] };

  function updateVisibility() {
    table.hidden = sheet.rows.length === 0;
    crossSection.hidden = sheet.crosses.length === 0;
    note.hidden = !sheet.crosses.some((row) => row.dataset.verifySize);
  }

  function startNextSheet() {
    sheets.push(sheet);
    sheet = { rows: [], crosses: [] };
    body.replaceChildren();
    crossList.replaceChildren();
  }

  function place<T extends HTMLTableRowElement | HTMLLIElement>(
    node: T, target: HTMLElement, entries: (page: Sheet) => T[],
    prefix: (page: Sheet) => T[] = () => [],
  ) {
    function append() {
      const batch = [...prefix(sheet), node];
      const pageEntries = entries(sheet);
      pageEntries.push(...batch);
      target.append(...batch);
      updateVisibility();
      if (content.getBoundingClientRect().bottom <= footer.getBoundingClientRect().top - 20) return true;
      pageEntries.splice(-batch.length);
      for (const element of batch) element.remove();
      return false;
    }
    if (append()) return;
    if (sheet.rows.length || sheet.crosses.length) {
      startNextSheet();
      if (append()) return;
    }
    throw new Error("Una entrada supera el alto de la hoja. Revisá las descripciones.");
  }

  try {
    await Promise.all([
      document.fonts.load('18.5px "Latin Modern Roman"'),
      document.fonts.load('bold 31px "Latin Modern Roman"'),
      document.fonts.load('italic 20px "Latin Modern Roman"'),
    ]).catch(() => {});
    for (const { cells, status, section } of rows) {
      const row = document.createElement("tr");
      if (section) row.dataset.section = section;
      cells.forEach((value, index) => {
        const cell = row.insertCell();
        cell.textContent = value;
        if (status === "falta" && index === 4) cell.className = "recount-shortage";
        if (status === "sobra" && index === 5) cell.className = "recount-surplus";
      });
      place(row, body, (page) => page.rows, (page) => {
        if (!section || page.rows.at(-1)?.dataset.section === section) return [];
        const header = document.createElement("tr");
        header.className = "recount-category";
        const label = document.createElement("th");
        label.colSpan = headings.length;
        label.textContent = section;
        header.append(label);
        return [header];
      });
    }
    for (const cross of crosses) {
      const { detail, result } = formatRecountCross(cross);
      const entry = document.createElement("li");
      const explanation = document.createElement("span");
      const label = document.createElement("strong");
      label.textContent = "Cruce:";
      explanation.append(label, " " + detail);

      const outcome = document.createElement("strong");
      const balance = cross.offered - cross.needed;
      outcome.className = cross.verifySize ? "cross-result pending" : balance === 0 ? "cross-result" : `cross-result ${balance < 0 ? "shortage" : "surplus"}`;
      outcome.textContent = result;
      if (!cross.verifySize && balance === 0) outcome.append(completeCheck());
      entry.append(explanation, outcome);
      if (cross.verifySize) entry.dataset.verifySize = "true";
      place(entry, crossList, (page) => page.crosses);
    }
    sheets.push(sheet);

    const files: File[] = [];
    for (const [index, page] of sheets.entries()) {
      sheet = page;
      body.replaceChildren(...page.rows);
      crossList.replaceChildren(...page.crosses);
      updateVisibility();
      footer.textContent = `Página ${index + 1} de ${sheets.length}`;
      const blob = await renderPage(paper);
      const suffix = sheets.length > 1 ? `-${index + 1}` : "";
      files.push(new File([blob], `${fileStem}${suffix}.png`, { type: "image/png" }));
    }
    return files;
  } finally {
    host.remove();
  }
}

export async function makeRecountDocument(files: readonly File[], date: string): Promise<File> {
  const { PDFDocument } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  pdf.setTitle("Recuento de inventario");
  for (const file of files) {
    const image = await pdf.embedPng(await file.arrayBuffer());
    const page = pdf.addPage([540, 540 * image.height / image.width]);
    const { width, height } = page.getSize();
    page.drawImage(image, { x: 0, y: 0, width, height });
    // Release decoded image pixels before moving on to the next report page.
    await image.embed();
  }
  const bytes = await pdf.save();
  return new File([new Uint8Array(bytes)], `recuento-${date}.pdf`, { type: "application/pdf" });
}

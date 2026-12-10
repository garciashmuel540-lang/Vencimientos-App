import temml from "temml";
import { describeRecountCross, recountCrosses, recountCrossUnit } from "./recount-cross";
import { recountFontCss } from "./recount-font";
import { compareRecount, quantity, type Recount, type RecountItem } from "./recounts";

const width = 960;
const height = Math.round((width * 297) / 210);
const numbers = new Intl.NumberFormat("es-NI", { maximumFractionDigits: 6 });
const dates = new Intl.DateTimeFormat("es-NI", { dateStyle: "long", timeZone: "UTC" });

// The TeX grid is fixed. Product text is inserted as text nodes, never as TeX or markup.
const grid = String.raw`\begin{array}{|l|l|r|r|r|r|}\hline
\text{Código} & \text{Descripción} & \text{Sistema} & \text{Físico} & \text{Faltantes} & \text{Sobrantes} \\ \hline
\text{x} & \text{x} & \text{x} & \text{x} & \text{x} & \text{x} \\ \hline
\end{array}`;

const styles = `
article { box-sizing:border-box; width:${width}px; padding:52px 40px; background:white;
  color:#151515; font:20px/1.18 VigiaRecountBell,"Bell MT",BellMT,"Times New Roman",serif; }
math { display:block; font:inherit; }
mtable { display:table; table-layout:fixed; width:100%; border-collapse:collapse; font:inherit; }
mtr { display:table-row; }
mtd { display:table-cell; vertical-align:middle; text-align:left; padding:4px 7px !important;
  box-sizing:border-box; border-color:#555 !important; font:inherit; }
mtd:nth-child(1) { width:19%; }
mtd:nth-child(2) { width:33%; }
mtd:nth-child(n+3) { width:12%; text-align:right; }
mtd.recount-shortage { color:#991b1b; background-color:#fee2e2; font-weight:bold; }
mtd.recount-surplus { color:#166534; background-color:#dcfce7; font-weight:bold; }
mtext { display:block; font:inherit; white-space:normal; overflow-wrap:anywhere; }
mtr:first-child, footer div:first-child { font-weight:bold; }
mtr:first-child mtd:nth-child(n+5) mtext { font-size:17px; white-space:nowrap; }
.recount-crosses { margin-top:9px; overflow-wrap:anywhere; }
.recount-crosses h2 { margin:0 0 3px; font-size:20px; }
.recount-crosses p { margin:4px 0 0; color:#404040; font-size:15px; }
.recount-crosses ul { margin:0; padding:0; list-style:none; }
.recount-crosses li { padding:2px 6px; margin-top:2px; border-left:3px solid #a16207;
  background:#fffbeb; font-size:17px; }
.recount-crosses li.cross-complete { border-color:#166534; background:#f0fdf4; }
.recount-crosses li strong { display:block; font-size:19px; line-height:1.18; }
.recount-crosses .cross-check { width:15px; height:15px; vertical-align:-1px; margin-left:4px; }

footer { margin-top:20px; text-align:center; overflow-wrap:anywhere; }
footer div + div { margin-top:4px; }
`;

function caption(title: string, categories: Set<string>) {
  const name = (title || "").trim().replace(/^(?:reconteo|recuento|conteo)\s+de\s+/i, "");
  if (name && !/^(?:reconteo|recuento|conteo)(?: diario)?$/i.test(name))
    return `Conteo de ${name}`;
  return `Conteo de ${categories.size === 1 ? [...categories][0] : "inventario"}`;
}

async function renderPage(paper: HTMLElement): Promise<Blob> {
  const xml = new XMLSerializer().serializeToString(paper);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width * 2}" height="${height * 2}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="white"/><foreignObject width="${width}" height="${height}">${xml}</foreignObject></svg>`;
  const image = new Image();
  image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = width * 2;
  canvas.height = height * 2;
  try {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("No se pudo preparar el reporte.");
    ctx.drawImage(image, 0, 0);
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

export function recountShareRow(item: Pick<RecountItem, "code" | "name" | "system" | "physical">) {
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
  const matches = new Map(crosses.map((cross) => [cross.shortage.code, cross]));
  const lines = items.flatMap((item) => {
    const { status, difference } = compareRecount(item);
    if (status !== "falta" || difference === null) return [];
    const name = item.name.replace(/\s+/g, " ").trim() || item.code.trim() || "Artículo sin nombre";
    const cross = matches.get(item.code.trim().replace(/\s+/g, "").toLowerCase());
    const amount = cross ? cross.needed - cross.offered : -difference;
    if (amount <= 0) return [];
    const noun = cross ? " " + recountCrossUnit(cross, amount) : "";
    return [`• ${name}: ${amount === 1 ? "falta" : "faltan"} ${numbers.format(amount)}${noun}${cross?.verifySize ? "*" : ""}`];
  });
  return {
    text: lines.length ? ["Faltantes", ...lines].join("\n") : "",
    needsSizeCheck: crosses.some((cross) => cross.verifySize),
  };
}

function greenCheck() {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "cross-check");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(svg.namespaceURI, "path");
  path.setAttribute("d", "M2.5 8.5 6.2 12 13.5 4");
  path.setAttribute("fill", "none");
  path.setAttribute("stroke", "#15803d");
  path.setAttribute("stroke-width", "2.6");
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");
  svg.append(path);
  return svg;
}

export async function makeRecountImages(doc: Recount): Promise<File[]> {
  const rows: NonNullable<ReturnType<typeof recountShareRow>>[] = [];
  const categories = new Set<string>();
  for (const item of doc.items) {
    const row = recountShareRow(item);
    if (!row) continue;
    rows.push(row);
    const category = item.category?.trim();
    if (category && category !== "Documento") categories.add(category);
  }
  if (!rows.length) throw new Error("No hay artículos contados para compartir.");
  const date = new Date(doc.date + "T00:00:00Z");
  if (!Number.isFinite(date.getTime())) throw new Error("Elegí la fecha del recuento.");

  const host = document.createElement("div");
  host.style.cssText = "position:fixed;left:-10000px;top:0;pointer-events:none";
  host.setAttribute("aria-hidden", "true");
  const root = host.attachShadow({ mode: "open" });
  const paper = document.createElement("article");
  const sheetStyle = document.createElement("style");
  sheetStyle.textContent = styles + (await recountFontCss());
  const body = document.createElement("div");
  temml.render(grid, body, { throwOnError: true });
  const table = body.querySelector("mtable")!;
  const template = table.lastElementChild!;
  template.remove();
  const footer = document.createElement("footer");
  for (const line of [caption(doc.title, categories), dates.format(date)]) {
    const text = document.createElement("div");
    text.textContent = line;
    footer.append(text);
  }
  const crossSection = document.createElement("section");
  crossSection.className = "recount-crosses";
  crossSection.hidden = true;
  const crossTitle = document.createElement("h2");
  crossTitle.textContent = "Cruces del recuento";
  const note = document.createElement("p");
  note.textContent = "* Válido si el tamaño coincide.";
  note.hidden = true;
  const crossList = document.createElement("ul");
  crossSection.append(crossTitle, crossList, note);
  paper.append(sheetStyle, body, crossSection, footer);
  root.append(paper);
  document.body.append(host);
  const pages: Blob[] = [];
  const header = table.firstElementChild!;
  async function finishPage() {
    body.hidden = table.children.length === 1;
    crossSection.hidden = crossList.children.length === 0;
    pages.push(await renderPage(paper));
    table.replaceChildren(header);
    crossList.replaceChildren();
    note.hidden = true;
    crossSection.hidden = true;
  }
  try {
    for (const { cells: values, status } of rows) {
      const row = template.cloneNode(true) as Element;
      const cells = row.querySelectorAll("mtext");
      values.forEach((value, i) => {
        cells[i].textContent = value;
      });
      if (status === "falta") row.children.item(4)?.classList.add("recount-shortage");
      if (status === "sobra") row.children.item(5)?.classList.add("recount-surplus");
      table.append(row);
      if (paper.offsetHeight > height && row.previousElementSibling !== header) {
        row.remove();
        await finishPage();
        table.append(row);
      }
      if (paper.offsetHeight > height)
        throw new Error("Una fila supera el alto de la hoja. Revisá el código y la descripción.");
    }
    for (const cross of recountCrosses(doc.items)) {
      const entry = document.createElement("li");
      if (!cross.verifySize && cross.offered === cross.needed) entry.className = "cross-complete";
      const title = document.createElement("strong");
      title.textContent = describeRecountCross(cross);
      if (cross.offered === cross.needed) title.append(greenCheck());
      entry.append(title);
      if (cross.verifySize) entry.dataset.verifySize = "true";
      const appendCross = () => {
        crossList.append(entry);
        crossSection.hidden = false;
        if (cross.verifySize) note.hidden = false;
      };
      appendCross();
      if (paper.offsetHeight > height) {
        entry.remove();
        note.hidden = !crossList.querySelector("[data-verify-size]");
        if (table.children.length > 1 || crossList.children.length) await finishPage();
        body.hidden = true;
        appendCross();
      }
      if (paper.offsetHeight > height)
        throw new Error("Un cruce supera el alto de la hoja. Revisá las descripciones.");
    }
    await finishPage();
    return pages.map(
      (blob, i) =>
        new File([blob], `recuento-${doc.date}${pages.length > 1 ? `-${i + 1}` : ""}.png`, {
          type: "image/png",
        }),
    );
  } finally {
    host.remove();
  }
}

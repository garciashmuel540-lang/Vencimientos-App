import { useEffect, useState } from "react";
import { WorkspacePortalLink } from "@/components/workspace-portal-link";
import { wrapWorkspaceEvidence, type WorkspaceEvidence } from "@/lib/vigia/ai/workspace-evidence";

function evidencePng(evidence: WorkspaceEvidence) {
  const canvas = document.createElement("canvas");
  let ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const width = 760, pad = 44, lineHeight = 35;
  const font = "25px system-ui, sans-serif";
  ctx.font = font;
  const { lines, clipped } = wrapWorkspaceEvidence(evidence.text, (line) => ctx!.measureText(line).width, width - 2 * pad);
  canvas.width = width * 2;
  const height = 226 + lineHeight * lines.length + (clipped || evidence.partial ? 45 : 0);
  canvas.height = height * 2;
  ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.scale(2, 2);
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = "#f4f1ff";
  ctx.fillRect(0, 0, width, 139);
  ctx.fillStyle = "#5b39ab";
  ctx.fillRect(0, 0, width, 8);
  ctx.textBaseline = "top";
  ctx.font = "700 21px system-ui, sans-serif";
  ctx.fillText("WORKSPACE  /  FICHA DE CONSULTA", pad, 31);
  ctx.fillStyle = "#221c36";
  ctx.font = "700 33px system-ui, sans-serif";
  ctx.fillText(evidence.title, pad, 69, width - 2 * pad);
  ctx.fillStyle = "#514963";
  ctx.font = "20px system-ui, sans-serif";
  ctx.fillText(`${evidence.store}  ·  Consulta: ${evidence.readAt} (Managua)`, pad, 110, width - 2 * pad);
  ctx.fillStyle = "#221c36";
  ctx.font = font;
  for (const [index, line] of lines.entries()) {
    // Width is limited when wrapping, including long barcodes with no spaces.
    ctx.fillText(line, pad, 161 + index * lineHeight, width - 2 * pad);
  }
  if (clipped || evidence.partial) {
    ctx.fillStyle = "#6c4c15";
    ctx.font = "20px system-ui, sans-serif";
    ctx.fillText("Extracto. Abrí la fuente para ver el resto.", pad, height - 82);
  }
  ctx.fillStyle = "#514963";
  ctx.font = "18px system-ui, sans-serif";
  ctx.fillText("Ficha generada en Vigía. No es una captura del portal.", pad, height - 40);
  return canvas.toDataURL("image/png");
}

function WorkspaceEvidenceCard({ evidence }: { evidence: WorkspaceEvidence }) {
  const [image, setImage] = useState<{ evidence: WorkspaceEvidence; data: string } | null>(null);
  useEffect(() => {
    try {
      const data = evidencePng(evidence);
      setImage(data ? { evidence, data } : null);
    } catch {
      setImage(null);
    }
  }, [evidence]);
  const png = image?.evidence === evidence ? image.data : null;
  return (
    <figure className="mt-3 w-full max-w-sm overflow-hidden rounded-xl border border-border bg-background">
      {png ? <img src={png} alt={`Ficha de Workspace: ${evidence.title}, ${evidence.store}. ${evidence.text}`}
        className="block h-auto w-full" /> : (
        <div className="p-3">
          <p className="font-semibold">{evidence.title} · {evidence.store}</p>
          <p className="whitespace-pre-wrap break-words">{evidence.text}</p>
        </div>
      )}
      <figcaption className="border-t px-3 py-2 text-xs text-muted-foreground">
        Ficha generada con los datos consultados de Workspace.
        <div className="mt-1 flex flex-wrap gap-x-4">
          <WorkspacePortalLink path={evidence.path} className="min-h-9 content-center font-medium text-primary underline">
            Abrir fuente en Workspace
          </WorkspacePortalLink>
          {png && <a href={png} download={`workspace-${evidence.section}.png`}
            className="min-h-9 content-center font-medium text-primary underline">Descargar imagen</a>}
        </div>
      </figcaption>
    </figure>
  );
}

export function WorkspaceEvidenceCards({ cards }: { cards: WorkspaceEvidence[] }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <section aria-label="Evidencia visual de Workspace">
      {(expanded ? cards : cards.slice(0, 1)).map((card, index) =>
        <WorkspaceEvidenceCard key={`${card.section}:${index}`} evidence={card} />)}
      {cards.length > 1 && (
        <button type="button" className="mt-1 min-h-10 px-2 text-xs font-medium text-primary underline"
          aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>
          {expanded ? "Ocultar fichas adicionales" : `Ver ${cards.length - 1} fichas adicionales`}
        </button>
      )}
    </section>
  );
}

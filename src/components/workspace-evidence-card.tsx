import { useEffect, useState, useSyncExternalStore } from "react";
import { WorkspacePortalLink } from "@/components/workspace-portal-link";
import type { WorkspaceEvidence } from "@/lib/vigia/ai/workspace-evidence";
import {
  requestWorkspaceCrop,
  subscribeWorkspaceCrop,
  workspaceCropNotReady,
  workspaceCropReady,
} from "@/lib/vigia/workspace-crop";

function WorkspaceSource({ evidence }: { evidence: WorkspaceEvidence }) {
  const nativeCrop = useSyncExternalStore(subscribeWorkspaceCrop, workspaceCropReady, workspaceCropNotReady);
  const [image, setImage] = useState<string | null>();
  const [isVisible, setVisible] = useState(false);
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const { capture, path } = evidence;

  useEffect(() => {
    if (!container || isVisible || !nativeCrop || !capture) return;
    // Avoid opening a WebView for old replies above the visible chat.
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) setVisible(true);
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [container, isVisible, nativeCrop, capture]);

  useEffect(() => {
    if (!nativeCrop || !capture || !isVisible) return;
    return requestWorkspaceCrop(path, capture, setImage);
  }, [capture, path, nativeCrop, isVisible]);

  return (
    <div ref={setContainer} className="mt-3 grid gap-2">
      {image ? (
        <figure className="max-w-sm overflow-hidden rounded-xl border bg-background">
          <img src={image} alt={`Recorte de Workspace · ${evidence.title}`} className="block h-auto w-full" />
          <figcaption className="px-3 py-2 text-xs text-muted-foreground">Recorte de Workspace</figcaption>
        </figure>
      ) : (
        <p role="status" className="text-xs text-muted-foreground">
          {nativeCrop && capture && image === undefined
            ? "Buscando el recorte en Workspace…"
            : "No hay un recorte disponible para esta consulta."}
        </p>
      )}
      <WorkspacePortalLink path={path} className="min-h-11 content-center text-xs font-medium text-primary underline">
        Abrir fuente en Workspace
      </WorkspacePortalLink>
    </div>
  );
}

export function WorkspaceEvidenceCards({ cards }: { cards: WorkspaceEvidence[] }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <section aria-label="Fuentes de Workspace">
      {cards.slice(0, expanded ? cards.length : 1).map((card, index) => (
        <WorkspaceSource key={`${card.section}:${index}`} evidence={card} />
      ))}
      {cards.length > 1 && (
        <button type="button" className="mt-1 min-h-11 px-2 text-xs font-medium text-primary underline"
          aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>
          {expanded ? "Ocultar fuentes adicionales" : `Ver ${cards.length - 1} fuentes adicionales`}
        </button>
      )}
    </section>
  );
}

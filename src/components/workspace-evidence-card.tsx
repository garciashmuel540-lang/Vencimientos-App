import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { WorkspacePortalLink } from "@/components/workspace-portal-link";
import type { WorkspaceEvidence } from "@/lib/vigia/ai/workspace-evidence";
import {
  openWorkspaceCrop,
  subscribeWorkspaceCrop,
  workspaceCropNotReady,
  workspaceCropReady,
} from "@/lib/vigia/workspace-crop";

function WorkspaceSource({ evidence }: { evidence: WorkspaceEvidence }) {
  const nativeCrop = useSyncExternalStore(subscribeWorkspaceCrop, workspaceCropReady, workspaceCropNotReady);
  const [image, setImage] = useState<string | null>(null);
  const [error, setError] = useState("");
  const request = useRef<(() => void) | undefined>(undefined);
  const file = useRef<HTMLInputElement>(null);

  useEffect(() => () => { request.current?.(); }, []);
  useEffect(() => () => {
    if (image?.startsWith("blob:")) URL.revokeObjectURL(image);
  }, [image]);

  function crop() {
    request.current?.();
    setError("");
    request.current = openWorkspaceCrop(evidence.path, (result) => {
      if (result) setImage(result);
    });
  }

  return (
    <div className="mt-3 grid gap-2">
      {image && (
        <figure className="max-w-sm overflow-hidden rounded-xl border bg-background">
          <img src={image} alt={`Recorte de Workspace · ${evidence.title}`} className="block h-auto w-full" />
          <figcaption className="px-3 py-2 text-xs text-muted-foreground">Recorte de Workspace</figcaption>
        </figure>
      )}
      <div className="flex flex-wrap gap-x-3">
        <WorkspacePortalLink path={evidence.path} className="min-h-9 content-center text-xs font-medium text-primary underline">
          Abrir fuente en Workspace
        </WorkspacePortalLink>
        <button type="button" className="min-h-9 text-xs font-medium text-primary underline"
          onClick={() => nativeCrop ? crop() : file.current?.click()}>
          {nativeCrop ? "Recortar en Workspace" : "Adjuntar recorte"}
        </button>
        <input type="file" accept="image/png,image/jpeg,image/webp" hidden ref={file}
          onChange={(event) => {
            const picked = event.target.files?.[0];
            event.target.value = "";
            if (!picked) return;
            if (!["image/png", "image/jpeg", "image/webp"].includes(picked.type) || picked.size > 8_000_000) {
              setError("Elegí una imagen PNG, JPEG o WebP de hasta 8 MB.");
              return;
            }
            setError("");
            setImage(URL.createObjectURL(picked));
          }} />
      </div>
      {error && <p role="status" className="text-xs text-bad">{error}</p>}
    </div>
  );
}

export function WorkspaceEvidenceCards({ cards }: { cards: WorkspaceEvidence[] }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <section aria-label="Fuentes de Workspace">
      {cards.map((card, index) => (
        <div key={`${card.section}:${index}`} hidden={!expanded && index > 0}>
          <WorkspaceSource evidence={card} />
        </div>
      ))}
      {cards.length > 1 && (
        <button type="button" className="mt-1 min-h-10 px-2 text-xs font-medium text-primary underline"
          aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>
          {expanded ? "Ocultar fuentes adicionales" : `Ver ${cards.length - 1} fuentes adicionales`}
        </button>
      )}
    </section>
  );
}

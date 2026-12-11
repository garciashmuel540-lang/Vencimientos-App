import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { collaboratorWorkspaceOrigin, createIsolatedWorkspaceFrame } from "@/lib/vigia/workspace-collaborator-portal";

export function WorkspaceCollaboratorPortal({
  path, onClose,
}: { path: string; onClose: () => void }) {
  const [mount,setMount] = useState<HTMLDivElement | null>(null);
  const [available, setAvailable] = useState<boolean>();

  useEffect(() => {
    const host = mount;
    if (!host) return;
    const frame = createIsolatedWorkspaceFrame(document, path);
    setAvailable(!!frame);
    if (!frame) return;
    host.replaceChildren(frame);
    return () => frame.remove();
  }, [path,mount]);

  return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
    <DialogContent className="flex h-[90dvh] max-w-5xl flex-col gap-2 px-3 pb-3 pt-4">
      <DialogHeader>
        <DialogTitle>Workspace de colaboradores</DialogTitle>
        <DialogDescription>Iniciá sesión en el portal con tu usuario de colaborador.</DialogDescription>
      </DialogHeader>
      {available === false && (
        <p role="alert" className="text-sm">
          Este navegador no permite separar la sesión. Para entrar sin reutilizar otra cuenta,
          abrí <span className="break-all font-medium">{collaboratorWorkspaceOrigin}</span> en una pestaña de incógnito.
        </p>
      )}
      <div className={available === false ? "hidden" : "min-h-0 flex-1 overflow-hidden rounded-md"} ref={setMount} />
    </DialogContent>
  </Dialog>;
}

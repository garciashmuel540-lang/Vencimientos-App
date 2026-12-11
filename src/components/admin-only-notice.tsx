import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export function AdminOnlyNotice({ section, onClose }: { section: string; onClose: () => void }) {
  return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{section}</DialogTitle>
        <DialogDescription>Este apartado es solo para administración. Tu cuenta de colaborador no puede abrirlo.</DialogDescription>
      </DialogHeader>
      <Button type="button" variant="outline" className="justify-self-start" onClick={onClose}>Entendido</Button>
    </DialogContent>
  </Dialog>;
}

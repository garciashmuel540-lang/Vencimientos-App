import { useRef, useState } from "react";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-header";
import { useSidebarStore } from "@/lib/vigia/sidebar";
import { Scanner } from "@/components/scanner";
import { ProductForm, emptyDraft } from "@/components/product-form";
import { lookupCatalogPhoto, lookupProduct } from "@/lib/vigia/lookup";
import { useVigiaStore } from "@/lib/vigia/store";
import type { ProductDraft } from "@/lib/vigia/store";

export function ScanPage() {
  const setSidebarOpen = useSidebarStore((s) => s.setOpen);
  const upsert = useVigiaStore((s) => s.upsertProduct);
  const [lookingUp, setLookingUp] = useState(false);
  const [quickLot, setQuickLot] = useState(false);
  const [draft, setDraft] = useState<ProductDraft | null>(null);
  const [catalogPhoto, setCatalogPhoto] = useState<string | null>();
  const photoRequest = useRef<Promise<string | null> | null>(null);
  const registering = useRef(false);

  function reset() {
    registering.current = false;
    photoRequest.current = null;
    setCatalogPhoto(undefined);
    setDraft(null);
    setQuickLot(false);
  }

  async function handleCode(code: string) {
    if (registering.current) return;
    registering.current = true;
    setLookingUp(true);
    const fallback = emptyDraft(code);
    try {
      const result = await lookupProduct(code);
      const recognized = result.found && Boolean(result.name.trim());
      setQuickLot(recognized);
      setDraft({
        ...fallback,
        barcode: result.barcode,
        name: result.name,
        brand: result.brand,
        presentation: result.presentation,
        category: result.category,
        subcategory: result.subcategory,
        expiresAt: recognized ? "" : fallback.expiresAt,
        location: result.location ?? "estante",
        image: result.image,
        source: result.source,
        price: result.price,
        priceC: result.priceC,
      });
      if (recognized && !result.image) {
        const pendingPhoto = lookupCatalogPhoto(result.barcode).catch(() => null);
        photoRequest.current = pendingPhoto;
        void pendingPhoto.then((image) => {
          if (photoRequest.current === pendingPhoto) setCatalogPhoto(image);
        });
      }
      if (!recognized) {
        toast.message("Completá los datos del producto para guardarlo en el catálogo.");
      }
    } catch {
      setDraft(fallback);
      toast.error("Sin conexión a los catálogos. Podés registrarlo a mano.");
    } finally {
      setLookingUp(false);
      window.scrollTo(0, 0);
    }
  }

  const registeringLot = lookingUp || Boolean(draft);
  return (
    <main className="relative">
      <PageHeader
        onMenuClick={() => setSidebarOpen(true)}
        mood={lookingUp ? "thinking" : "happy"}
        eyebrow={registeringLot ? "Inventario" : "Cámara"}
        title={registeringLot ? "Registrar lote" : "Escanear"}
        description={registeringLot ? undefined : "Escaneá el código de barras del producto."}
      />
      <div className={registeringLot ? "invisible absolute inset-x-0 top-0 px-4" : "px-4"} inert={registeringLot}>
        <Scanner onDetect={(code) => void handleCode(code)} paused={registeringLot} />
      </div>
      {lookingUp && <p role="status" className="p-4 text-sm">Consultando el catálogo…</p>}
      {draft && (
        <section className="px-4 pb-4">
          <ProductForm
            initial={draft}
            catalogPhoto={catalogPhoto}
            quickLot={quickLot}
            scanPlacement
            submitLabel="Guardar en inventario"
            onCancel={reset}
            onSubmit={async (next) => {
              const matchingPhoto = next.barcode === draft.barcode ? photoRequest.current : null;
              await upsert(next, undefined, matchingPhoto ?? undefined);
              toast.success("Lote guardado en el inventario.");
              reset();
            }}
          />
        </section>
      )}
    </main>
  );
}

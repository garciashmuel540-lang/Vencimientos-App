import { playInterfaceSound } from "@/lib/vigia/interface-sound";
import { editPrices, readPrices } from "@/lib/vigia/price-input";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Camera, ChevronDown, LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  CATEGORY_LABEL,
  LOCATION_LABEL,
  inferCategory,
  type ProductCategory,
  type StoreLocation,
} from "@/lib/vigia/types";
import type { ProductDraft } from "@/lib/vigia/store";
import { isoDate, todayStart } from "@/lib/vigia/dates";
import {
  CATEGORY_EMOJI,
  LOCATION_EMOJI,
  suggestProductPlacement,
} from "@/lib/vigia/product-placement";
import { cn } from "@/lib/utils";

const CATEGORIES = Object.keys(CATEGORY_LABEL) as ProductCategory[];
const LOCATIONS = Object.keys(LOCATION_LABEL) as StoreLocation[];

async function compressImage(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const max = 480;
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas");
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.72);
}

export function emptyDraft(barcode = ""): ProductDraft {
  return {
    barcode,
    name: "",
    brand: "",
    presentation: "",
    category: "otros",
    expiresAt: isoDate(todayStart()),
    quantity: 1,
    location: "estante",
    notes: "",
    image: null,
    source: "manual",
    subcategory: "",
  };
}

export function ProductForm({
  initial,
  lookingUp,
  foundFromApi,
  submitLabel,
  onSubmit,
  onCancel,
  showPrices = false,
  scanPlacement = false,
  quickLot = false,
  catalogPhoto,
}: {
  initial: ProductDraft;
  lookingUp?: boolean;
  foundFromApi?: boolean;
  submitLabel: string;
  onSubmit: (draft: ProductDraft) => Promise<void> | void;
  onCancel?: () => void;
  showPrices?: boolean;
  scanPlacement?: boolean;
  quickLot?: boolean;
  catalogPhoto?: string | null;
}) {
  const [draft, setDraft] = useState<ProductDraft>(initial);
  const [quantityInput, setQuantityInput] = useState(() => String(initial.quantity ?? 1));
  const [prices, setPrices] = useState(() => editPrices(initial));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const image = draft.image ?? (draft.barcode === initial.barcode ? catalogPhoto ?? null : null);
  const overrides = useRef({ category: false, location: false });

  // Solo resetear el draft si el initial cambia REALMENTE (por identidad de contenido)
  // Esto evita que se resetee cuando el padre re-renderiza
  const lastInitialRef = useRef(initial);
  useEffect(() => {
    if (lastInitialRef.current !== initial) {
      lastInitialRef.current = initial;
      overrides.current = { category: false, location: false };
      setDraft(initial);
      setPrices(editPrices(initial));
      setQuantityInput(String(initial.quantity ?? 1));
    }
  }, [initial]);

  function patch<K extends keyof ProductDraft>(key: K, value: ProductDraft[K]) {
    setDraft((d) => ({ ...d, [key]: value }));
  }

  function updateScanPlacement(changes: Partial<Pick<ProductDraft, "name" | "subcategory">>) {
    const { category: categorySet, location: locationSet } = overrides.current;
    setDraft((current) => {
      const next = { ...current, ...changes };
      const suggested = suggestProductPlacement({
        name: next.name,
        subcategory: next.subcategory,
        category: categorySet ? next.category : undefined,
      });
      return {
        ...next,
        category: categorySet ? next.category : suggested.category,
        location: locationSet ? next.location : suggested.location,
      };
    });
  }

  async function handleImage(file: File | undefined) {
    if (!file) return;
    try {
      patch("image", await compressImage(file));
    } catch {
      setError("No se pudo leer la foto. Prueba con otra.");
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!draft.barcode.trim()) {
      if (detailsRef.current) detailsRef.current.open = true;
      setError("Escribe el código de barras.");
      return;
    }
    if (!draft.name.trim()) {
      if (detailsRef.current) detailsRef.current.open = true;
      setError("Escribe el nombre del producto.");
      return;
    }
    if (!draft.expiresAt) {
      setError("Elige la fecha de vencimiento.");
      return;
    }
    const quantity = Number(quantityInput);
    if (!Number.isSafeInteger(quantity) || quantity < 1) {
      setError("La cantidad debe ser un número entero mayor que cero.");
      return;
    }
    setSaving(true);
    try {
      await onSubmit({ ...draft, ...(showPrices ? readPrices(prices) : {}), image, quantity });
      void playInterfaceSound("saved");
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo guardar.");
      setSaving(false);
    }
  }

  const productFields = (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Código de barras" htmlFor="barcode">
        <Input
          id="barcode"
          inputMode="numeric"
          autoComplete="off"
          value={draft.barcode}
          onChange={(e) => {
            const barcode = e.target.value.replace(/\D/g, "");
            setDraft((current) => ({
              ...current, barcode,
              image: quickLot && current.image === initial.image ? null : current.image,
            }));
          }}
          required={!quickLot}
        />
      </Field>
      <Field label="Nombre" htmlFor="name">
        <Input
          id="name"
          value={draft.name}
          onChange={(e) => {
            const name = e.target.value;
            if (scanPlacement && !initial.name) updateScanPlacement({ name });
            else patch("name", name);
          }}
          placeholder="Ej. Leche entera"
          required={!quickLot}
        />
      </Field>
      <Field label="Marca" htmlFor="brand">
        <Input
          id="brand"
          value={draft.brand}
          onChange={(e) => patch("brand", e.target.value)}
          placeholder="Opcional"
        />
      </Field>
      <Field label="Presentación" htmlFor="presentation">
        <Input
          id="presentation"
          value={draft.presentation}
          onChange={(e) => patch("presentation", e.target.value)}
          placeholder="Ej. 500 ml, 1 kg"
        />
      </Field>
      <Field label="Categoría">
        <Select
          value={draft.category}
          onValueChange={(v) => {
            overrides.current.category = true;
            patch("category", v as ProductCategory);
          }}
        >
          <SelectTrigger aria-label="Categoría">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CATEGORIES.map((c) => (
              <SelectItem key={c} value={c}>
                {scanPlacement && <span aria-hidden="true">{CATEGORY_EMOJI[c]} </span>}
                {CATEGORY_LABEL[c]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field label="Subcategoría (del catálogo)" htmlFor="subcategory">
        <Input
          id="subcategory"
          value={draft.subcategory ?? ""}
          onChange={(e) => {
            const v = e.target.value;
            if (scanPlacement) {
              updateScanPlacement({ subcategory: v });
              return;
            }
            patch("subcategory", v);
            if (v.trim()) {
              patch("category", inferCategory(v));
            }
          }}
          placeholder="Ej. Gaseosas, Cervezas, Gomitas"
        />
      </Field>
      <Field label="Ubicación">
        <Select
          value={draft.location}
          onValueChange={(v) => {
            overrides.current.location = true;
            patch("location", v as StoreLocation);
          }}
        >
          <SelectTrigger aria-label="Ubicación">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {LOCATIONS.map((c) => (
              <SelectItem key={c} value={c}>
                {scanPlacement && <span aria-hidden="true">{LOCATION_EMOJI[c]} </span>}
                {LOCATION_LABEL[c]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
    </div>
  );
  const lotFields = (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Fecha de vencimiento" htmlFor="expiresAt">
        <Input
          id="expiresAt"
          type="date"
          value={draft.expiresAt}
          onChange={(e) => patch("expiresAt", e.target.value)}
          required
        />
      </Field>
      <Field label="Cantidad" htmlFor="quantity">
        <div className="space-y-1.5">
          <Input
            id="quantity"
            type="number"
            min={1}
            step={1}
            inputMode="numeric"
            value={quantityInput}
            onChange={(e) => setQuantityInput(e.target.value)}
            aria-describedby={quickLot ? undefined : "quantity-hint"}
          />
          {!quickLot && <p id="quantity-hint" className="text-xs text-muted-foreground">
            Registra cuántas unidades tiene este lote.
          </p>}
        </div>
      </Field>
    </div>
  );
  const extras = (
    <>
        <Field label="Notas" htmlFor="notes">
          <Textarea
            id="notes"
            value={draft.notes}
            onChange={(e) => patch("notes", e.target.value)}
            placeholder="Lote, proveedor, o lo que quieras recordar"
          />
        </Field>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className={cn(
              "flex size-16 items-center justify-center overflow-hidden rounded-md border border-dashed border-border bg-muted text-muted-foreground",
            )}
            aria-label="Tomar o elegir foto del producto"
          >
            {image ? (
              <img src={image} alt="" className="size-full object-cover" referrerPolicy="no-referrer" />
            ) : (
              <Camera className="size-5" />
            )}
          </button>
          <div className="text-sm text-muted-foreground">
            Foto opcional. Puedes usar la cámara del celular.
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => void handleImage(e.target.files?.[0])}
          />
        </div>
    </>
  );

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      {foundFromApi && !quickLot ? (
        <p className="rounded-md bg-ok-soft px-3 py-2 text-sm text-ok">
          {scanPlacement
            ? "Producto identificado. Revisá la categoría y ubicación sugeridas antes de guardar."
            : "Encontramos este producto. Revisa los datos y agrega la fecha de vencimiento."}
        </p>
      ) : lookingUp ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <LoaderCircle className="size-4 animate-spin" />
          Buscando el código en catálogos…
        </p>
      ) : null}

      {quickLot ? (
        <>
          <div className="flex items-center gap-3 rounded-lg border bg-card p-3">
            {image && <img src={image} alt="" className="size-14 shrink-0 rounded-md object-contain" referrerPolicy="no-referrer" />}
            <div className="min-w-0">
              <p className="font-display text-lg font-semibold wrap-break-word">{draft.name || initial.name}</p>
              {!image && draft.barcode === initial.barcode && (
                <p role="status" className="mt-1 text-xs text-muted-foreground">
                  {catalogPhoto === undefined ? "Buscando foto del catálogo…" : "Foto de catálogo no disponible"}
                </p>
              )}
            </div>
          </div>
          {lotFields}
          <details ref={detailsRef} className="group rounded-lg border border-border bg-card px-3">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-primary [&::-webkit-details-marker]:hidden">
              Editar datos del producto
              <ChevronDown className="size-4 group-open:rotate-180" aria-hidden="true" />
            </summary>
            <div className="grid gap-4 pb-3">
              {productFields}
              {extras}
            </div>
          </details>
        </>
      ) : (
        <>
          {productFields}
          {lotFields}
          {extras}
        </>
      )}

      {showPrices ? (
        <>
          <Field label="Precio interno (sin IVA)" htmlFor="product-price">
            <Input
              id="product-price"
              inputMode="decimal"
              placeholder="0.00"
              value={prices.price}
              onChange={(e) => setPrices({ ...prices, price: e.target.value })}
            />
          </Field>
          <Field label="Precio al consumidor (con IVA)" htmlFor="product-priceC">
            <Input
              id="product-priceC"
              inputMode="decimal"
              placeholder="0.00"
              value={prices.priceC}
              onChange={(e) => setPrices({ ...prices, priceC: e.target.value })}
            />
          </Field>
          <Field label="Costo interno (C$)" htmlFor="product-cost">
            <Input
              id="product-cost"
              inputMode="decimal"
              placeholder="0.00"
              value={prices.cost}
              onChange={(e) => setPrices({ ...prices, cost: e.target.value })}
            />
          </Field>
        </>
      ) : null}

      {error ? <p className="text-sm text-bad">{error}</p> : null}

      <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
        {onCancel ? (
          <Button type="button" variant="outline" data-ui-sound="close" onClick={onCancel}>
            Cancelar
          </Button>
        ) : null}
        <Button data-own-feedback type="submit" disabled={saving || lookingUp} size="lg">
          {saving ? "Guardando…" : submitLabel}
        </Button>
      </div>
    </form>
  );
}

function Field({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
    </div>
  );
}

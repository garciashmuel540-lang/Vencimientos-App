import { useEffect, useRef, useState, type FormEvent } from "react";
import { liveQuery } from "dexie";
import { Download, Minus, Plus, ScanBarcode, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-header";
import { Scanner } from "@/components/scanner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useSupabaseAuth } from "@/lib/auth/supabase-auth";
import { getCatalogSearchIndex } from "@/lib/vigia/catalog-search";
import { getDb } from "@/lib/vigia/db";
import {
  editSaleDraft,
  formatSaleDate,
  formatSaleMoney,
  markOfflineSalePosted,
  offlineSalesCsv,
  rememberedSalesOwner,
  salePayments,
  saleTotal,
  saveOfflineSale,
  type OfflineSale,
  type SaleLine,
  type SalePayment,
} from "@/lib/vigia/offline-sales";
import { readPrices } from "@/lib/vigia/price-input";
import { useSidebarStore } from "@/lib/vigia/sidebar";
import type { CatalogEntry } from "@/lib/vigia/types";

export function OfflineSalesPage() {
  const { user, loading } = useSupabaseAuth();
  const [savedOwner, setSavedOwner] = useState<string | null>(null);
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const update = () => {
      setSavedOwner(rememberedSalesOwner());
      setOnline(navigator.onLine);
    };
    update();
    window.addEventListener("storage", update);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("storage", update);
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, [user?.id]);
  if (loading && (!savedOwner || online)) return <p className="p-4">Abriendo el facturador…</p>;
  const owner = user?.id ?? (online ? null : savedOwner);
  if (!owner)
    return (
      <main className="grid gap-3 p-4">
        <h1 className="font-display text-2xl">Facturador sin luz</h1>
        <p>Iniciá sesión con conexión en este dispositivo para preparar el facturador.</p>
        <Button asChild>
          <a href="/login">Iniciar sesión</a>
        </Button>
      </main>
    );
  return <SalesWorkspace key={owner} owner={owner} />;
}

function SalesWorkspace({ owner }: { owner: string }) {
  const openMenu = useSidebarStore((store) => store.setOpen);
  const [entries, setEntries] = useState<OfflineSale[] | null>(null);
  const [readError, setReadError] = useState(false);
  const [working, setWorking] = useState(false);
  const mutation = useRef(false);
  const request = useRef(0);
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<CatalogEntry[]>();
  const [searching, setSearching] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [manual, setManual] = useState<{
    id?: string;
    barcode: string;
    name: string;
    price: string;
    quantity?: number;
  }>();
  const [payment, setPayment] = useState<SalePayment>("Efectivo");
  const [confirming, setConfirming] = useState<OfflineSale>();
  const [reference, setReference] = useState("");
  const [showPosted, setShowPosted] = useState(false);
  const [offlineReady, setOfflineReady] = useState<boolean>();

  useEffect(() => {
    const subscription = liveQuery(() =>
      getDb().sales.where("owner").equals(owner).toArray(),
    ).subscribe({
      next: (rows) => setEntries(rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt))),
      error: () => setReadError(true),
    });
    return () => {
      request.current++;
      subscription.unsubscribe();
    };
  }, [owner]);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const channel = new MessageChannel();
    channel.port1.onmessage = (event) => setOfflineReady(event.data === true);
    let active = true;
    void navigator.serviceWorker.ready.then((registration) => {
      if (active) registration.active?.postMessage({ type: "PREPARE_FACTURADOR" }, [channel.port2]);
    });
    return () => {
      active = false;
      channel.port1.close();
    };
  }, []);

  const lines = entries?.find((sale) => sale.state === "draft")?.lines ?? [];
  const sales = entries?.filter((sale) => sale.state !== "draft") ?? [];
  const pending = sales.filter((sale) => sale.state === "pending");
  const visibleSales = showPosted ? sales : pending;
  const disabled = working || readError || entries === null;

  async function run(action: () => Promise<void>) {
    if (mutation.current || disabled) return;
    mutation.current = true;
    setWorking(true);
    try {
      await action();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "No se pudo guardar en este dispositivo.",
      );
    } finally {
      mutation.current = false;
      setWorking(false);
    }
  }

  function addLine(barcode: string, name: string, price: number, quantity = 1, editingId?: string) {
    return run(async () => {
      const unitCents = Math.round(price * 100);
      await editSaleDraft(owner, (current) => {
        if (editingId)
          return current.map((line) =>
            line.id === editingId ? { id: line.id, barcode, name, unitCents, quantity } : line,
          );
        const matching = current.find(
          (line) => line.barcode === barcode && line.name === name && line.unitCents === unitCents,
        );
        return matching
          ? current.map((line) =>
              line.id === matching.id ? { ...line, quantity: line.quantity + quantity } : line,
            )
          : [...current, { id: crypto.randomUUID(), barcode, name, quantity, unitCents }];
      });
      setManual(undefined);
      setMatches(undefined);
      setQuery("");
    });
  }

  function choose(product: CatalogEntry) {
    if (
      !product.name.trim() ||
      typeof product.priceC !== "number" ||
      !Number.isFinite(product.priceC) ||
      product.priceC < 0
    ) {
      setManual({ barcode: product.barcode, name: product.name, price: "", quantity: 1 });
      return;
    }
    void addLine(product.barcode, product.name, product.priceC);
  }

  async function search(event: FormEvent) {
    event.preventDefault();
    if (!query.trim() || disabled) return;
    const version = ++request.current;
    setSearching(true);
    try {
      const found = (await getCatalogSearchIndex()).findProducts(query, 21);
      if (request.current === version) setMatches(found);
    } catch {
      if (request.current === version) toast.error("No se pudo consultar el catálogo guardado.");
    } finally {
      if (request.current === version) setSearching(false);
    }
  }

  async function scan(barcode: string) {
    setScanning(false);
    try {
      const item = await getDb().catalog.get(barcode);
      if (item) choose(item);
      else setManual({ barcode, name: "", price: "", quantity: 1 });
    } catch {
      toast.error("No se pudo consultar el producto guardado.");
    }
  }

  function exportSales() {
    const objectUrl = URL.createObjectURL(
      new Blob([offlineSalesCsv(visibleSales)], { type: "text/csv;charset=utf-8" }),
    );
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = "ventas-contingencia-vigia.csv";
    link.click();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 30_000);
  }

  return (
    <main>
      <PageHeader title="Facturador sin luz" onMenuClick={() => openMenu(true)} />
      <div className="grid gap-4 px-4 pb-4">
        <p className="text-sm text-muted-foreground">
          Guardá cada venta en este dispositivo y copiala al sistema central cuando vuelva.
          {offlineReady === true && (
            <span className="ml-1 font-medium text-ok">Listo sin internet.</span>
          )}
        </p>
        {readError && (
          <p role="alert" className="rounded-lg bg-bad-soft p-3 text-sm text-bad">
            No se pudo abrir el registro local. Volvé a abrir Vigía para reintentar.
          </p>
        )}
        <section aria-label="Venta en curso" className="neu-panel grid gap-3 rounded-xl p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">Venta en curso</h2>
            <Button
              type="button"
              variant="outline"
              disabled={disabled}
              onClick={() => setScanning(true)}
            >
              <ScanBarcode /> Escanear
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Podés ajustar los precios guardados antes de registrar la venta.
          </p>
          <form className="flex gap-2" onSubmit={(event) => void search(event)}>
            <Input
              aria-label="Buscar producto para la venta"
              placeholder="Nombre, código o últimos 4"
              value={query}
              onChange={(event) => {
                request.current++;
                setSearching(false);
                setMatches(undefined);
                setQuery(event.target.value);
              }}
            />
            <Button
              type="submit"
              variant="secondary"
              disabled={disabled || searching || !query.trim()}
            >
              Buscar
            </Button>
          </form>
          {matches &&
            (matches.length ? (
              <ul className="max-h-64 space-y-1 overflow-y-auto">
                {matches.slice(0, 20).map((item) => (
                  <li key={item.barcode}>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={disabled}
                      onClick={() => choose(item)}
                      className="h-auto min-h-11 w-full justify-between gap-3 whitespace-normal px-3 py-2 text-left"
                    >
                      <span className="min-w-0 break-words">
                        {item.name || item.barcode}
                        <span className="block text-xs text-muted-foreground">{item.barcode}</span>
                      </span>
                      <span className="shrink-0 tabular-nums">
                        {typeof item.priceC === "number"
                          ? formatSaleMoney(Math.round(item.priceC * 100))
                          : "Sin precio"}
                      </span>
                    </Button>
                  </li>
                ))}
                {matches.length > 20 && (
                  <li className="text-xs text-muted-foreground">
                    Escribí más del nombre o del código para afinar la búsqueda.
                  </li>
                )}
              </ul>
            ) : (
              <p role="status" className="text-sm text-muted-foreground">
                No encontré ese producto en el catálogo local.
              </p>
            ))}
          <Button
            type="button"
            variant="ghost"
            className="justify-self-start px-0 text-primary"
            disabled={disabled}
            onClick={() =>
              setManual({
                name: "",
                barcode: /^\d{6,14}$/.test(query.trim()) ? query.trim() : "",
                price: "",
                quantity: 1,
              })
            }
          >
            <Plus /> Agregar a mano
          </Button>
          {lines.length > 0 && (
            <ul className="divide-y">
              {lines.map((line) => (
                <li
                  key={line.id}
                  className="grid gap-1 py-2 sm:grid-cols-[1fr_auto] sm:items-center"
                >
                  <div className="min-w-0">
                    <p className="break-words font-medium">{line.name}</p>
                    <Button
                      type="button"
                      variant="link"
                      className="h-10 px-0 text-xs"
                      disabled={disabled}
                      aria-label={`Editar precio y cantidad de ${line.name}`}
                      onClick={() =>
                        setManual({
                          id: line.id,
                          barcode: line.barcode,
                          name: line.name,
                          quantity: line.quantity,
                          price: (line.unitCents / 100).toFixed(2),
                        })
                      }
                    >
                      {line.barcode && `${line.barcode} · `}
                      {formatSaleMoney(line.unitCents)} por unidad
                    </Button>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button
                      size="icon"
                      variant="ghost"
                      disabled={disabled || line.quantity === 1}
                      aria-label={`Restar una unidad de ${line.name}`}
                      onClick={() =>
                        void run(() =>
                          editSaleDraft(owner, (rows) =>
                            rows.map((row) =>
                              row.id === line.id ? { ...row, quantity: row.quantity - 1 } : row,
                            ),
                          ),
                        )
                      }
                    >
                      <Minus />
                    </Button>
                    <span className="min-w-6 text-center tabular-nums">{line.quantity}</span>
                    <Button
                      size="icon"
                      variant="ghost"
                      disabled={disabled || line.quantity >= 9999}
                      aria-label={`Sumar una unidad de ${line.name}`}
                      onClick={() =>
                        void run(() =>
                          editSaleDraft(owner, (rows) =>
                            rows.map((row) =>
                              row.id === line.id ? { ...row, quantity: row.quantity + 1 } : row,
                            ),
                          ),
                        )
                      }
                    >
                      <Plus />
                    </Button>
                    <span className="ml-auto font-semibold tabular-nums">
                      {formatSaleMoney(line.unitCents * line.quantity)}
                    </span>
                    <Button
                      size="icon"
                      variant="ghost"
                      disabled={disabled}
                      aria-label={`Quitar ${line.name}`}
                      onClick={() =>
                        void run(() =>
                          editSaleDraft(owner, (rows) => rows.filter((row) => row.id !== line.id)),
                        )
                      }
                    >
                      <Trash2 />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-end justify-between gap-3 border-t pt-3">
            <label className="grid gap-1 text-sm">
              Forma de pago
              <select
                value={payment}
                onChange={(event) => setPayment(event.target.value as SalePayment)}
                className="h-11 rounded-md border border-input bg-background px-3"
              >
                {salePayments.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
            </label>
            <p className="text-right text-sm">
              Total{" "}
              <strong className="block text-xl tabular-nums">
                {formatSaleMoney(saleTotal(lines))}
              </strong>
            </p>
          </div>
          <Button
            disabled={disabled || !lines.length}
            onClick={() =>
              void run(async () => {
                if (await saveOfflineSale(owner, payment))
                  toast.success("Venta guardada como pendiente.");
              })
            }
          >
            Guardar venta
          </Button>
        </section>

        <section aria-label="Ventas guardadas" className="grid gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">Ventas guardadas</h2>
            <Button
              type="button"
              variant="outline"
              disabled={!visibleSales.length}
              onClick={exportSales}
            >
              <Download /> Descargar CSV
            </Button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              aria-pressed={!showPosted}
              variant={showPosted ? "outline" : "default"}
              onClick={() => setShowPosted(false)}
            >
              Pendientes ({pending.length})
            </Button>
            <Button
              type="button"
              aria-pressed={showPosted}
              variant={showPosted ? "default" : "outline"}
              onClick={() => setShowPosted(true)}
            >
              Todas ({sales.length})
            </Button>
          </div>
          {entries && !visibleSales.length && (
            <p className="rounded-lg border p-3 text-sm text-muted-foreground">
              No hay ventas {showPosted ? "guardadas" : "pendientes"}.
            </p>
          )}
          {visibleSales.map((sale) => (
            <details key={sale.id} className="rounded-lg border bg-card p-3">
              <summary className="cursor-pointer py-1 font-semibold">
                {formatSaleDate(sale.createdAt)} · {formatSaleMoney(saleTotal(sale.lines))}
                <span className="mt-1 block text-xs font-normal text-muted-foreground">
                  {sale.state === "posted" ? "Ingresada" : "Pendiente"} · {sale.payment} ·{" "}
                  {sale.id.slice(0, 8)}
                </span>
              </summary>
              <ul className="my-2 divide-y">
                {sale.lines.map((line) => (
                  <li key={line.id} className="flex justify-between gap-4 py-2 text-sm">
                    <span className="min-w-0 break-words">
                      {line.quantity} × {line.name}
                      {line.barcode && (
                        <span className="block text-xs text-muted-foreground">{line.barcode}</span>
                      )}
                    </span>
                    <span className="shrink-0 text-right tabular-nums">
                      {formatSaleMoney(line.unitCents * line.quantity)}
                      <span className="block text-xs text-muted-foreground">
                        {formatSaleMoney(line.unitCents)} por unidad
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
              {sale.state === "pending" ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={disabled}
                  onClick={() => {
                    setReference("");
                    setConfirming(sale);
                  }}
                >
                  Marcar ingresada
                </Button>
              ) : (
                sale.reference && (
                  <p className="break-words text-xs text-muted-foreground">
                    Referencia central · {sale.reference}
                  </p>
                )
              )}
            </details>
          ))}
        </section>
      </div>

      <Dialog open={scanning} onOpenChange={setScanning}>
        <DialogContent className="max-h-[85dvh] overflow-auto">
          <DialogHeader>
            <DialogTitle>Escanear producto</DialogTitle>
            <DialogDescription>
              Seleccioná el producto del catálogo local para agregarlo a la venta.
            </DialogDescription>
          </DialogHeader>
          {scanning && (
            <Scanner
              compact
              showSamples={false}
              showBatchToggle={false}
              onDetect={(code) => void scan(code)}
            />
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={Boolean(manual)}
        onOpenChange={(open) => {
          if (!open) setManual(undefined);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{manual?.id ? "Editar producto" : "Agregar producto"}</DialogTitle>
            <DialogDescription>Ingresá el precio que vas a cobrar por unidad.</DialogDescription>
          </DialogHeader>
          {manual && (
            <form
              className="grid gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                try {
                  const { priceC } = readPrices({ priceC: manual.price, price: "", cost: "" });
                  if (priceC === undefined || !manual.name.trim())
                    throw new Error("Ingresá el nombre y el precio.");
                  void addLine(
                    manual.barcode.trim(),
                    manual.name.trim(),
                    priceC,
                    manual.quantity,
                    manual.id,
                  );
                } catch (error) {
                  toast.error(error instanceof Error ? error.message : "Revisá el precio.");
                }
              }}
            >
              <label className="grid gap-1 text-sm">
                Producto
                <Input
                  required
                  maxLength={240}
                  value={manual.name}
                  onChange={(event) => setManual({ ...manual, name: event.target.value })}
                />
              </label>
              <label className="grid gap-1 text-sm">
                Código (opcional)
                <Input
                  maxLength={64}
                  value={manual.barcode}
                  onChange={(event) => setManual({ ...manual, barcode: event.target.value })}
                />
              </label>
              <label className="grid gap-1 text-sm">
                Precio por unidad (C$)
                <Input
                  required
                  inputMode="decimal"
                  maxLength={14}
                  value={manual.price}
                  onChange={(event) => setManual({ ...manual, price: event.target.value })}
                />
              </label>
              <label className="grid gap-1 text-sm">
                Cantidad
                <Input
                  type="number"
                  required
                  min={1}
                  max={9999}
                  value={manual.quantity ?? ""}
                  placeholder="1"
                  onChange={(event) =>
                    setManual({
                      ...manual,
                      quantity: event.target.value ? Number(event.target.value) : undefined,
                    })
                  }
                />
              </label>
              <Button type="submit" disabled={disabled}>
                {manual.id ? "Guardar cambios" : "Agregar a la venta"}
              </Button>
            </form>
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={Boolean(confirming)}
        onOpenChange={(open) => {
          if (!open) setConfirming(undefined);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>¿Ya ingresaste esta venta?</DialogTitle>
            <DialogDescription>
              Marcala solo después de registrarla en el sistema central.
            </DialogDescription>
          </DialogHeader>
          {confirming && (
            <form
              className="grid gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                void run(async () => {
                  const changed = await markOfflineSalePosted(owner, confirming.id, reference);
                  setConfirming(undefined);
                  if (changed) toast.success("Venta marcada como ingresada.");
                });
              }}
            >
              <label className="grid gap-1 text-sm">
                Número de comprobante central (opcional)
                <Input
                  maxLength={80}
                  value={reference}
                  onChange={(event) => setReference(event.target.value)}
                />
              </label>
              <Button type="submit" disabled={disabled}>
                Ya la ingresé
              </Button>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </main>
  );
}

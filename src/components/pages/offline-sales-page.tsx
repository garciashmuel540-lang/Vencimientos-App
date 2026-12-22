import {
  deleteRegisterSale, dropVerifiedLocalSale, importRegisterSales, listRegisterSales,
  markRegisterSalePosted, saveRegisterSale,
} from "@/lib/vigia/register-sales";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Settings, Download, Minus, Plus, ScanBarcode, Trash2, Upload } from "lucide-react";
import { getRmhBridgeState, openRmhConfig, subscribeRmhBridge } from "@/lib/vigia/rmh-bridge";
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
  calculateSaleCash,
  formatCashReceived,
  formatSaleDate,
  formatSaleMoney,
  offlineSalesCsv,
  parseCashCents,
  readSaleRate,
  saleRateKey,
  saleTotal,
  readSaleDraft,
  persistSaleDraft,
  updateSaleRate,
  type CashCurrency,
  type OfflineSale,
  type SaleLine,
} from "@/lib/vigia/offline-sales";
import { isRmhBridgeAvailable, submitPendingSalesBatch } from "@/lib/vigia/rmh-holds";
import { useVigiaStore } from "@/lib/vigia/store";
import { saleLineTotal, salePromotion, withoutExpiredPromos, type SalePromotion } from "@/lib/vigia/sale-promotions";
import { offlineSalesStatus, offlineSalesTitle } from "@/lib/vigia/offline-sales-status";
import { readPrices } from "@/lib/vigia/price-input";
import { useSidebarStore } from "@/lib/vigia/sidebar";
import type { CatalogEntry } from "@/lib/vigia/types";

function PromoLabel({ promo, quantity }: { promo?: SalePromotion; quantity?: number }) {
  if (!promo) return null;
  const missing = promo.minimum - (quantity ?? 0);
  return (
    <span className="block text-xs font-semibold text-primary">
      Promo · {promo.minimum > 1 && `${promo.minimum} por `}{formatSaleMoney(promo.totalCents)}
      {promo.review ? ` · Verificá y ajustá a mano: ${promo.review}` : quantity !== undefined && (
        missing > 0 ? ` · ${missing === 1 ? "Falta 1" : "Faltan " + missing}` :
        ` · Aplicada${quantity % promo.minimum ? " + " + quantity % promo.minimum + " a precio normal" : ""}`
      )}
    </span>
  );
}

async function findPromo(barcode: string, cents: number) {
  const offer = await useVigiaStore.getState().getActivePromotion(barcode);
  return salePromotion(offer, cents);
}

function OfflineStatusLight({ state, label }: { state: ReturnType<typeof offlineSalesStatus>["state"]; label: string }) {
  const paint = state === "ready" ? "bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.65)]" :
    state === "problem" ? "bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.65)]" : "bg-muted-foreground";
  return (
    <span className="inline-flex shrink-0 items-center" role="status" title={label}>
      <span aria-hidden="true" className={`size-2.5 rounded-full ${paint}`} data-offline-status={state} />
      <span className="sr-only">{label}</span>
    </span>
  );
}

export function OfflineSalesPage() {
  const { user, loading, isAdmin } = useSupabaseAuth();
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const update = () => {
      setOnline(navigator.onLine);
    };
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, [user?.id]);
  if (loading) return <p className="p-4">Abriendo el facturador…</p>;
  const owner = user?.id;
  if (!owner)
    return (
      <main className="grid gap-3 p-4">
        <div className="flex items-center gap-2">
          <h1 className="font-display text-2xl">{offlineSalesTitle}</h1>
          <OfflineStatusLight state="problem" label="Iniciá sesión para preparar el facturador." />
        </div>
        <p>Iniciá sesión con conexión para acceder a tus ventas en Supabase.</p>
        <Button asChild>
          <a href="/login">Iniciar sesión</a>
        </Button>
      </main>
    );
  return <SalesWorkspace key={owner} owner={owner} canEditRate={isAdmin} online={online} />;
}

function SalesWorkspace({
  owner,
  canEditRate,
  online,
}: {
  owner: string;
  canEditRate: boolean;
  online: boolean;
}) {
  const openMenu = useSidebarStore((store) => store.setOpen);
  const [entries, setEntries] = useState<OfflineSale[] | null>(null);
  const [readError, setReadError] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [legacyWarning, setLegacyWarning] = useState(false);
  const [draft, setDraft] = useState<OfflineSale>();
  const [localState, setLocalState] = useState<"loading" | "ready" | "error">("loading");
  const [localAttempt, setLocalAttempt] = useState(0);
  const [now, setNow] = useState(Date.now);
  const pendingSave = draft?.checkout;
  const [deleting, setDeleting] = useState<OfflineSale>();
  const [rmhState, setRmhState] = useState(getRmhBridgeState);
useEffect(() => subscribeRmhBridge(() => setRmhState(getRmhBridgeState())), []);
useEffect(() => { if (!rmhState.available || !rmhState.configured || rmhState.store || rmhState.error) return; const bridge = window.VigiaRmhBridge; if (bridge) void bridge.detectStore().catch(() => {}); }, [rmhState.available, rmhState.configured, rmhState.store, rmhState.error]);

  const [working, setWorking] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const mutation = useRef(false);
  const request = useRef(0);
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<(CatalogEntry & { promo?: SalePromotion })[]>();
  const [searching, setSearching] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [continuous, setContinuous] = useState(false);
  const productsPanel = useRef<HTMLDetailsElement>(null);
  const [scanStatus, setScanStatus] = useState({ count: 0, id: "" });
  const [manual, setManual] = useState<{
    id?: string;
    barcode: string;
    name: string;
    price: string;
    quantity?: number;
  }>();
  const [currency, setCurrency] = useState<CashCurrency>("NIO");
  const [received, setReceived] = useState("");
  const [rate, setRate] = useState(readSaleRate);
  const [rateInput, setRateInput] = useState<string>();

  const [confirming, setConfirming] = useState<OfflineSale>();
  const [reference, setReference] = useState("");
  const [showPosted, setShowPosted] = useState(false);
  useEffect(() => {
    let active = true;
    setLocalState("loading");
    void readSaleDraft(owner).then((saved) => {
      if (!active) return;
      setDraft(saved);
      if (saved?.checkout) {
        setReceived((saved.checkout.cash.receivedCents / 100).toFixed(2));
        setCurrency(saved.checkout.cash.currency);
      }
      setNow(Date.now());
      setLocalState("ready");
    }).catch(() => { if (active) setLocalState("error"); });
    return () => { active = false; };
  }, [owner, localAttempt]);

  useEffect(() => {
    if (pendingSave) return;
    const deadline = Math.min(...[...(draft?.lines ?? []), ...(matches ?? [])]
      .map(row => row.promo?.expiresAt ?? Infinity).filter(end => end > now));
    if (!Number.isFinite(deadline)) return;
    const tick = () => setNow(Date.now());
    const timer = window.setTimeout(tick, Math.min(2_147_483_647, Math.max(0, deadline - Date.now())));
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [draft, matches, now, pendingSave]);

  useEffect(() => {
    if (!online) {
      setEntries(null);
      return;
    }
    let active = true;
    setReadError(false);
    void (async () => {
      let migrationFailed = false;
      await importRegisterSales(owner).catch(() => {
        migrationFailed = true;
        return undefined;
      });
      const sales = await listRegisterSales(owner);
      if (!active) return;
      setLegacyWarning(migrationFailed);
      setEntries(sales);
    })().catch(() => { if (active) setReadError(true); });
    return () => { active = false; };
  }, [owner, online, loadAttempt]);

  useEffect(() => () => { request.current++; }, []);

  useEffect(() => {
    const refresh = (event: StorageEvent) => {
      if (event.key === saleRateKey || event.key === null) setRate(readSaleRate());
    };
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, []);

  const status = offlineSalesStatus({ storageReady: entries !== null, offlineReady: online ? entries !== null ? true : undefined : false, storageError: readError || localState === "error", saveError });

  const products = draft?.lines ?? [];
  const lines = pendingSave ? products : withoutExpiredPromos(products, now);
  const total = saleTotal(lines);
  const savings = lines.reduce((sum, line) => sum + line.unitCents * line.quantity, 0) - total;
  const scanned = lines.find(line => line.id === scanStatus.id);
  const receivedCents = parseCashCents(received);
  const cash = pendingSave?.cash ?? (
    receivedCents === undefined
      ? undefined
      : calculateSaleCash({ currency, receivedCents }, total, rate));
  const sales = entries?.filter((sale) => sale.state !== "draft") ?? [];
  const pending = sales.filter((sale) => sale.state === "pending");
  const visibleSales = showPosted ? sales : pending;
  const cloudDisabled = !online || working || readError || entries === null;
  const disabled = localState !== "ready" || working || Boolean(pendingSave);

  async function editDraft(change: (lines: SaleLine[]) => SaleLine[]) {
    if (pendingSave) throw new Error("Primero confirmá la venta pendiente tocando Guardar venta de nuevo.");
    const current = withoutExpiredPromos(products);
    const saved = await persistSaleDraft(owner, draft, change(current));
    setNow(Date.now());
    setDraft(saved);
  }

  async function saveCurrentSale() {
    if (!draft || !cash || !lines.length || cash.changeCents < 0 || cloudDisabled) return;
    if (!pendingSave && withoutExpiredPromos(lines) !== lines) {
      setNow(Date.now());
      throw new Error("Venció una promo. Revisá el total antes de guardar.");
    }
    const checkout = pendingSave ?? { id: crypto.randomUUID(), createdAt: new Date().toISOString(), cash };
    const frozen = pendingSave ? draft : await persistSaleDraft(owner, draft, lines, checkout);
    if (!frozen) return;
    setDraft(frozen);
    const saved = await saveRegisterSale({ ...checkout, owner, state: "pending", payment: "Efectivo", lines });
    await dropVerifiedLocalSale(frozen);
    setDraft(undefined);
    setEntries((all) => [saved, ...(all ?? []).filter((entry) => entry.id !== saved.id)]);
    setReceived("");
    setCurrency("NIO");
    toast.success("Venta guardada en Supabase.");
  }

  async function run(action: () => Promise<void>) {
    if (mutation.current || working) return;
    mutation.current = true;
    setWorking(true);
    try {
      await action();
      setSaveError(false);
    } catch (error) {
      setSaveError(true);
      toast.error(
        error instanceof Error ? error.message : "No se pudo completar la operación.",
      );
    } finally {
      mutation.current = false;
      setWorking(false);
    }
  }

  async function writeLine(
    barcode: string,
    name: string,
    price: number,
    quantity = 1,
    manualEntry = false,
    editingId?: string,
  ) {
    const unitCents = Math.round(price * 100);
    const existing = lines.find(row => row.id === editingId);
    const samePrice = existing && existing.barcode === barcode && existing.unitCents === unitCents;
    const manualPrice = samePrice ? existing.manualPrice : manualEntry;
    const matching = !editingId && lines.find(line =>
      line.barcode === barcode && line.name === name && line.unitCents === unitCents &&
      Boolean(line.manualPrice) === Boolean(manualPrice));
    const id = editingId || (matching && matching.id) || crypto.randomUUID();
    let promo = samePrice ? existing.promo : matching ? matching.promo : undefined;
    if (!promo && !manualPrice && barcode) {
      promo = await findPromo(barcode, unitCents).catch(() => {
        toast.error("No se pudo verificar la promo. Revisá el precio normal.");
        return undefined;
      });
    }
    const next = { id, barcode, name, unitCents, manualPrice, promo,
      quantity: quantity + (matching ? matching.quantity : 0) };
    await editDraft(current => {
      const rows = editingId || matching
        ? current.map(line => line.id === id ? next : line)
        : [...current, next];
      return withoutExpiredPromos(rows);
    });
    if (productsPanel.current) productsPanel.current.open = true;
    request.current++;
    setSearching(false);
    setManual(undefined);
    setMatches(undefined);
    setQuery("");
    return id;
  }

  function catalogSalePrice(product: CatalogEntry | undefined) {
    const price = product?.priceC;
    return product?.name?.trim() &&
      typeof price === "number" &&
      Number.isFinite(price) &&
      price >= 0
      ? price
      : undefined;
  }

  function choose(product: CatalogEntry) {
    const price = catalogSalePrice(product);
    if (price === undefined)
      setManual({ barcode: product.barcode, name: product.name ?? "", price: "", quantity: 1 });
    else void run(async () => { await writeLine(product.barcode, product.name, price); });
  }

  async function search(event: FormEvent) {
    event.preventDefault();
    if (!query.trim() || disabled) return;
    const version = ++request.current;
    setSearching(true);
    try {
      const found = (await getCatalogSearchIndex()).findProducts(query, 21);
      if (request.current !== version) return;
      setMatches(found);
      const results = await Promise.all(found.map(async item => {
        const price = catalogSalePrice(item);
        if (price === undefined) return item;
        const promo = await findPromo(item.barcode, Math.round(price * 100)).catch(() => undefined);
        return { ...item, promo };
      }));
      if (request.current === version) {
        setNow(Date.now());
        setMatches(results);
      }
    } catch {
      if (request.current === version) toast.error("No se pudo consultar el catálogo guardado.");
    } finally {
      if (request.current === version) setSearching(false);
    }
  }

  function scan(barcode: string) {
    void run(async () => {
      if (!continuous) setScanning(false);
      const item = await getDb().catalog.get(barcode);
      const price = catalogSalePrice(item);
      if (!item || price === undefined) {
        setScanning(false);
        setManual({ barcode, name: item?.name ?? "", price: "", quantity: 1 });
        return;
      }
      const id = await writeLine(barcode, item.name, price);
      setScanStatus((current) => ({ count: current.count + 1, id }));
    });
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
      <PageHeader title={offlineSalesTitle} titleAdornment={<OfflineStatusLight {...status} />} onMenuClick={() => openMenu(true)} />
      <div className="grid gap-4 px-4 pb-4">
        {localState === "error" && (
          <div role="alert" className="text-sm text-bad">
            No se pudo abrir el borrador de este dispositivo.
            <Button variant="ghost" onClick={() => setLocalAttempt(n => n + 1)}>Reintentar</Button>
          </div>
        )}
        {!online && <p role="status" className="text-sm text-warn">Sin conexión · Usando las promos guardadas. Podés armar la venta y guardarla en Supabase cuando vuelva internet.</p>}
        {readError && online && (
          <div role="alert" className="rounded-lg bg-bad-soft p-3 text-sm text-bad">
            No se pudo cargar el registro en Supabase.
            <Button type="button" variant="ghost" onClick={() => setLoadAttempt((n) => n + 1)}>Reintentar</Button>
          </div>
        )}
        {legacyWarning && online && (
          <div className="rounded-lg bg-warn-soft p-3 text-sm text-warn">
            Quedaron ventas anteriores sin verificar. No se borraron del dispositivo.
            <Button type="button" variant="ghost" onClick={() => setLoadAttempt((n) => n + 1)}>Reintentar copia</Button>
          </div>
        )}
        <section aria-label="Venta en curso" className="neu-panel grid gap-3 rounded-xl p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">Venta en curso</h2>
            <Button
              type="button"
              variant="outline"
              disabled={disabled}
              onClick={() => {
                setScanStatus({ count: 0, id: "" });
                setScanning(true);
              }}
            >
              <ScanBarcode /> Escanear
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            {lines.length ? "Borrador guardado en este dispositivo." : "Podés ajustar los precios antes de registrar la venta."}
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
                {withoutExpiredPromos(matches, now).slice(0, 20).map((item) => (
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
                        <PromoLabel promo={item.promo} />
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
          {lines !== products && <p role="alert" className="text-sm text-warn">Venció una promo. Revisá el nuevo total.</p>}
          <details ref={productsPanel} open={lines.length > 0} key={draft?.createdAt ?? "sin-venta"} className="rounded-lg border bg-card px-3">
            <summary className="min-h-11 cursor-pointer py-2.5 text-sm font-medium">
              Productos ({lines.length})
              {lines.some(line => line.promo) && <span className="ml-2 text-xs text-primary">Con promo</span>}
            </summary>
            {lines.length === 0 && (
              <p className="pb-3 text-sm text-muted-foreground">Todavía no agregaste productos.</p>
            )}
            {lines.length > 0 && (
              <ul className="divide-y border-t">
                {lines.map((line) => (
                  <li
                    key={line.id}
                    className="grid gap-1 py-2 sm:grid-cols-[1fr_auto] sm:items-center"
                  >
                    <div className="min-w-0">
                      <p className="break-words font-medium">{line.name}</p>
                      <PromoLabel promo={line.promo} quantity={line.quantity} />
                      <Button
                        type="button"
                        variant="link"
                        className="h-auto min-h-11 max-w-full whitespace-normal break-all px-0 text-xs"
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
                        {formatSaleMoney(line.unitCents)} {line.promo ? "precio normal" : "por unidad"}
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
                            editDraft((rows) =>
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
                            editDraft((rows) =>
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
                        {formatSaleMoney(saleLineTotal(line))}
                      </span>
                      <Button
                        size="icon"
                        variant="ghost"
                        disabled={disabled}
                        aria-label={`Quitar ${line.name}`}
                        onClick={() =>
                          void run(() =>
                            editDraft((rows) => rows.filter((row) => row.id !== line.id)),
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
          </details>
          <div className="grid gap-3 border-t pt-3">
            {savings > 0 && <p role="status" className="text-sm font-medium text-primary">Ahorro en promos · {formatSaleMoney(savings)}</p>}
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="font-medium">Efectivo</h3>
              <p className="text-sm">
                Total{" "}
                <strong className="ml-1 text-xl tabular-nums">{formatSaleMoney(total)}</strong>
              </p>
            </div>
            <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-2">
              <label className="grid gap-1 text-sm">
                Moneda
                <select
                  value={currency}
                  disabled={Boolean(pendingSave)}
                  onChange={(event) => {
                    setCurrency(event.target.value as CashCurrency);
                    setReceived("");
                  }}
                  className="h-11 rounded-md border border-input bg-background px-2"
                >
                  <option value="NIO">Córdobas (C$)</option>
                  <option value="USD">Dólares (US$)</option>
                </select>
              </label>
              <label className="grid min-w-0 gap-1 text-sm">
                Efectivo recibido
                <Input
                  inputMode="decimal"
                  className="min-w-0 tabular-nums"
                  maxLength={18}
                  value={received}
                  disabled={Boolean(pendingSave)}
                  onChange={(event) => setReceived(event.target.value)}
                  placeholder="0.00"
                />
              </label>
            </div>
            <div
              className="flex flex-wrap items-baseline justify-between gap-2 rounded-md bg-card px-3 py-2"
              aria-live="polite"
            >
              <span className="text-sm">{cash && cash.changeCents < 0 ? "Falta" : "Vuelto"}</span>
              <strong className="tabular-nums">
                {cash ? formatSaleMoney(Math.abs(cash.changeCents)) : "—"}
              </strong>
            </div>
            {received.trim() && !cash && (
              <p role="status" className="text-xs text-warn">
                Ingresá un importe con hasta dos decimales.
              </p>
            )}
          </div>
          {pendingSave && !working && (
            <p role="status" className="text-sm text-warn">
              No se confirmó el guardado. Reintentá la misma venta sin volver a ingresarla.
            </p>
          )}
          <Button
            disabled={cloudDisabled || localState !== "ready" || (!pendingSave && (!lines.length || !cash || cash.changeCents < 0))}
            onClick={() => void run(saveCurrentSale)}
          >
            Guardar venta
          </Button>
          {canEditRate && (
            <Button
              type="button"
              variant="ghost"
              className="justify-self-end text-xs text-muted-foreground"
              onClick={() => setRateInput((rate / 100).toFixed(2))}
            >
              Tasa USD
            </Button>
          )}
        </section>

        <section aria-label="Ventas guardadas" className="grid gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">Ventas guardadas</h2>
<div className="flex flex-wrap gap-2">
{rmhState.available && (<Button type="button" variant="outline" disabled={working} onClick={() => { void openRmhConfig().then(async (configured) => { if (!configured) return; const store = await window.VigiaRmhBridge?.detectStore(); if (store) { toast.success(`Conectado a RMH: ${store.name || store.storeCode} (${store.storeCode}).`); } }).catch((err) => { toast.error(err instanceof Error ? err.message : "No se pudo conectar con RMH."); }); }}><Settings /> {rmhState.store ? `RMH · ${rmhState.store.storeCode}` : "Configurar RMH"}</Button>)}
<Button
type="button"
variant="outline"
disabled={!pending.length || working}
onClick={() => {
if (!isRmhBridgeAvailable()) {
toast.info("Conecta Vigía al Wi-Fi de tienda (puente RMH en android-vigia) para enviar el lote a ventas en espera.");
return;
}
void run(async () => {
const result = await submitPendingSalesBatch(owner, pending.map((s) => s.id));
toast.success(`Lote enviado a RMH: HOLD-${result.holdId} (${result.postedCount} ventas).`);
setEntries(await listRegisterSales(owner));
});
}}
>
<Upload /> Enviar a RMH
</Button>
            <Button
              type="button"
              variant="outline"
              disabled={!visibleSales.length}
              onClick={exportSales}
            >
              <Download /> Descargar CSV
            </Button>
</div>
          </div>
{rmhState.available && rmhState.store && (<p role="status" className="text-xs font-medium text-emerald-600 dark:text-emerald-400">Conectado a RMH · {rmhState.store.name} ({rmhState.store.storeCode})</p>)}
{rmhState.available && rmhState.error && (<p role="alert" className="text-xs text-bad">RMH: {rmhState.error}</p>)}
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
                 {sale.state === "posted" ? "Ingresada" : sale.state === "void" ? "Anulada" : "Pendiente"}
{sale.rmhHoldId ? ` · HOLD-${sale.rmhHoldId}` : sale.batchId ? ` · Lote ${sale.batchId.slice(0, 6).toUpperCase()}` : ""}
{" · "}{sale.payment} ·{" "}
                  {sale.id.slice(0, 8)} · Productos ({sale.lines.length})
                </span>
{sale.rmhError && (
  <span className="mt-1 block text-xs font-normal text-bad">
    Error RMH: {sale.rmhError}
  </span>
)}
              </summary>
              <ul className="my-2 divide-y">
                {sale.lines.map((line) => (
                  <li key={line.id} className="flex justify-between gap-4 py-2 text-sm">
                    <span className="min-w-0 break-words">
                      {line.quantity} × {line.name}
                      <PromoLabel promo={line.promo} quantity={line.quantity} />
                      {line.barcode && (
                        <span className="block text-xs text-muted-foreground">{line.barcode}</span>
                      )}
                    </span>
                    <span className="shrink-0 text-right tabular-nums">
                      {formatSaleMoney(saleLineTotal(line))}
                      <span className="block text-xs text-muted-foreground">
                        {formatSaleMoney(line.unitCents)} {line.promo ? "precio normal" : "por unidad"}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
              {sale.cash && (
                <p className="mb-3 text-xs text-muted-foreground">
                  Recibido {formatCashReceived(sale.cash.currency, sale.cash.receivedCents)}
                  {" · "}Vuelto {formatSaleMoney(sale.cash.changeCents)}
                </p>
              )}
              {sale.state === "pending" ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={cloudDisabled}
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
              <Button type="button" variant="ghost" className="text-bad" disabled={cloudDisabled}
                onClick={() => setDeleting(sale)}>
                <Trash2 /> Eliminar venta
              </Button>
            </details>
          ))}
        </section>
      </div>

      <Dialog open={!!deleting} onOpenChange={(open) => { if (!open && !working) setDeleting(undefined); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>¿Eliminar esta venta?</DialogTitle>
            <DialogDescription>
              Se eliminará de Vigía y de Supabase. No se puede deshacer.
              {deleting?.state === "posted" && " Si ya se registró en el sistema central, anulala también ahí."}
            </DialogDescription>
          </DialogHeader>
          {deleting && <p className="text-sm font-medium">
            {formatSaleDate(deleting.createdAt)} · {formatSaleMoney(saleTotal(deleting.lines))}
          </p>}
          <Button type="button" variant="outline" disabled={working} onClick={() => setDeleting(undefined)}>
            Cancelar
          </Button>
          <Button type="button" variant="destructive" disabled={cloudDisabled || !deleting}
            onClick={() => {
              if (!deleting) return;
              const id = deleting.id;
              void run(async () => {
                await deleteRegisterSale(id);
                setEntries((all) => (all ?? []).filter((entry) => entry.id !== id));
                setDeleting(undefined);
                toast.success("Venta eliminada de Vigía.");
              });
            }}>
            Eliminar venta
          </Button>
        </DialogContent>
      </Dialog>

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
              continuous={continuous}
              onContinuousChange={setContinuous}
              repeatAfterAbsenceMs={350}
              capturePaused={working}
              onDetect={scan}
            />
          )}
          {continuous && (
            <div className="grid gap-2">
              <span aria-live="polite" className="max-h-36 overflow-y-auto break-words text-sm text-muted-foreground">
                {scanned && <>{scanStatus.count} · {scanned.name} · {formatSaleMoney(saleLineTotal(scanned))}</>}
                {lines.filter(row => row.promo).sort((a,b) => Number(b === scanned) - Number(a === scanned)).map(row => (
                  <span key={row.id} className="mt-1 block break-words">
                    {row.name} × {row.quantity}
                    <PromoLabel promo={row.promo} quantity={row.quantity} />
                  </span>
                ))}
              </span>
              <Button
                type="button"
                variant="outline"
                disabled={working}
                onClick={() => setScanning(false)}
              >
                Terminar de escanear
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={canEditRate && rateInput !== undefined}
        onOpenChange={(open) => {
          if (!open) setRateInput(undefined);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Tasa USD</DialogTitle>
            <DialogDescription>Córdobas por dólar en este dispositivo.</DialogDescription>
          </DialogHeader>
          <form
            className="grid gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              const newRate = parseCashCents(rateInput ?? "");
              if (!newRate) {
                toast.error("Ingresá una tasa mayor que cero con hasta dos decimales.");
                return;
              }
              void run(async () => {
                await updateSaleRate(owner, newRate);
                setRate(newRate);
                setRateInput(undefined);
                toast.success("Tasa guardada.");
              });
            }}
          >
            <label className="grid gap-1 text-sm">
              Córdobas por US$ 1
              <Input
                value={rateInput ?? ""}
                inputMode="decimal"
                maxLength={12}
                onChange={(event) => setRateInput(event.target.value)}
                required
              />
            </label>
            {!online && (
              <p className="text-xs text-muted-foreground">Conectate para cambiar la tasa.</p>
            )}
            <Button type="submit" disabled={disabled || !online}>
              Guardar tasa
            </Button>
          </form>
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
            <DialogDescription>{lines.find(line => line.id === manual?.id)?.promo
              ? "Si cambiás el precio normal o el código, se quitará la promo. Podés cambiar solo la cantidad."
              : "Ingresá el precio que vas a cobrar por unidad."}</DialogDescription>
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
                  void run(async () => {
                    await writeLine(
                      manual.barcode.trim(),
                      manual.name.trim(),
                      priceC,
                      manual.quantity,
                      true,
                      manual.id,
                    );
                  });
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
                  const changed = await markRegisterSalePosted(owner, confirming.id, reference);
                  setConfirming(undefined);
                  if (changed) {
                    setEntries((all) => (all ?? []).map((entry) => entry.id === changed.id ? changed : entry));
                    toast.success("Venta marcada como ingresada.");
                  } else {
                    setEntries(await listRegisterSales(owner));
                  }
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
              <Button type="submit" disabled={cloudDisabled}>
                Ya la ingresé
              </Button>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </main>
  );
}

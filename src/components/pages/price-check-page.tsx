import { offlineSalesTitle } from "@/lib/vigia/offline-sales-status";
import { WorkspacePortalLink } from "@/components/workspace-portal-link";
import { editPrices, readPrices } from "@/lib/vigia/price-input";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Info, Pencil, Plus, ReceiptText, RefreshCw, ScanBarcode } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-header";
import { useSidebarStore } from "@/lib/vigia/sidebar";
import { PrintPriceLabels } from "@/components/price-label";
import { makePriceLabel, type PriceLabelItem } from "@/lib/vigia/shelf-price";
import { Scanner } from "@/components/scanner";
import { ProductForm, emptyDraft } from "@/components/product-form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  applyConsumerPrices,
  applyWorkspacePriceChanges,
  checkConsumerPrice,
  type ConsumerPriceCheck,
  connectWorkspacePrices,
  readWorkspacePriceChanges,
  watchWorkspacePrices,
  workspacePriceBarcode,
} from "@/lib/vigia/workspace-prices";
import {
  getRecentlyExpiredWorkspacePromotion,
  getWorkspacePromotion,
  refreshWorkspacePromotions,
  workspacePromotionsCheckedAt,
} from "@/lib/vigia/workspace-promotions";
import { workspacePriceSession } from "@/lib/vigia/workspace-session";
import { lookupProduct } from "@/lib/vigia/lookup";
import { takePriceLabels } from "@/lib/vigia/price-label-transfer";
import { useSupabaseAuth } from "@/lib/auth/supabase-auth";
import { useVigiaStore } from "@/lib/vigia/store";
import type { ProductDraft } from "@/lib/vigia/store";
import { formatDate } from "@/lib/vigia/dates";
import type { LookupResult, Promotion } from "@/lib/vigia/types";

const workspaceClock = new Intl.DateTimeFormat("es-NI", {
  timeZone: "America/Managua", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
});

function fmtPrice(n?: number): string {
  if (typeof n !== "number" || Number.isNaN(n)) return "—";
  return `C$ ${n.toFixed(2)}`;
}

function promotionValidity({ startDate, endDate }: Promotion) {
  if (startDate && endDate)
    return `Vigencia · ${formatDate(startDate)} – ${formatDate(endDate)}`;
  if (endDate) return `Vigente hasta el ${formatDate(endDate)}`;
  if (startDate) return `Desde el ${formatDate(startDate)} · Sin fecha de fin`;
  return null;
}

function formatOfferTotal(total: number) {
  return `C$ ${total.toLocaleString("es-NI", {
    minimumFractionDigits: Number.isInteger(total) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

export function PriceCheckPage({ initialCode, importLabels }: { initialCode?: string; importLabels?: boolean }) {
  const { user } = useSupabaseAuth();
  const setSidebarOpen = useSidebarStore((s) => s.setOpen);
  const upsert = useVigiaStore((s) => s.upsertProduct);

  const [code, setCode] = useState<string | null>(null);
  const [result, setResult] = useState<LookupResult | null>(null);
  const [looking, setLooking] = useState(false);
  const [paused, setPaused] = useState(false);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<ProductDraft | null>(null);
  const [connectingWorkspace, setConnectingWorkspace] = useState(false);
  const [updatingWorkspace, setUpdatingWorkspace] = useState(false);
  const [workspaceSummary, setWorkspaceSummary] = useState("");
  const [pricesChecked, setPricesChecked] = useState<number>();
  const [promotionWarning, setPromotionWarning] = useState("");
  const [promotionsChecked, setPromotionsChecked] = useState<number>();
  const [checkingPrices, setCheckingPrices] = useState(false);
  const [consumerCheck, setConsumerCheck] = useState<ConsumerPriceCheck | null>();
  const [checkingPromotion, setCheckingPromotion] = useState(false);
  const [recent, setRecent] = useState<{ barcode: string; name: string }[]>([]);
  const [savingPrice, setSavingPrice] = useState(false);
  const [editingPrice, setEditingPrice] = useState(false);
  const [priceForm, setPriceForm] = useState(() => editPrices({}));
  const [promotion, setPromotion] = useState<Promotion | null>(null);
  const quantityOffer = promotion?.quantityOffer;
  const validity = promotion ? promotionValidity(promotion) : null;
  const [expiredPromoNotice, setExpiredPromoNotice] = useState<string | null>(null);

  const [printing, setPrinting] = useState(false);
  const [continuousVerification, setContinuousVerification] = useState(true);
  const [labels, setLabels] = useState<(PriceLabelItem & { order: number })[]>([]);
  const [reviewing, setReviewing] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [pending, setPending] = useState(0);
  const pendingReads = useRef(0);
  const priceSync = useRef<Promise<void> | null>(null);
  const lookupVersion = useRef(0);
  const checkVersion = useRef(0);
  const currentScan = useRef<{ barcode: string; version: number } | null>(null);
  const priceReadInFlight = useRef<Promise<Map<string, number>> | null>(null);
  const lastPriceUpdate = useRef<Map<string, number> | null>(null);
  const labelCount = labels.reduce((total, row) => total + row.copies, 0);

  function recordLabel(
    product: LookupResult,
    add: boolean,
    order: number,
  ) {
    const item = makePriceLabel(product);
    setLabels((previous) => {
      const existing = previous.find((row) => row.barcode === product.barcode);
      if (!item) return add || !existing ? previous : previous.filter((row) => row !== existing);
      if (existing) {
        const updated = {
          ...existing,
          ...item,
          order: Math.min(existing.order, order),
          copies: existing.copies + (add ? 1 : 0),
        };
        return previous.map((row) => (row === existing ? updated : row)).sort((a, b) => a.order - b.order);
      }
      return add ? [...previous, { ...item, copies: 1, order }].sort((a, b) => a.order - b.order) : previous;
    });
    return item;
  }

  async function handleCode(c: string) {
    if (reviewing || adding || editingPrice || infoOpen) return;
    const version = ++lookupVersion.current;
    const previousPriceUpdate = lastPriceUpdate.current;
    setPending(++pendingReads.current);
    if (!printing) {
      setConsumerCheck(undefined);
      currentScan.current = { barcode: c, version };
      setPaused(!continuousVerification);
      setLooking(true);
      setCheckingPromotion(true);
      setCode(c);
      setPromotion(null);
      setExpiredPromoNotice(null);
      setResult(null);
      // A delayed Workspace reply must never hide the local price or replace
      // the result of a newer scan.
      void useVigiaStore.getState().getActivePromotion(c).then((promo) => {
        if (currentScan.current?.version !== version) return;
        setPromotion(promo);
        setExpiredPromoNotice(promo ? null : getRecentlyExpiredWorkspacePromotion(c));
        setPromotionsChecked(workspacePromotionsCheckedAt());
      }).catch(() => {
        if (currentScan.current?.version === version)
          setPromotionWarning("No se pudo verificar la promoción de este producto.");
      }).finally(() => {
        if (currentScan.current?.version === version) setCheckingPromotion(false);
      });
    }

    try {
      if (printing) await priceReadInFlight.current?.catch(() => undefined);
      const product = await lookupProduct(c);
      const updated = lastPriceUpdate.current;
      const currentPrice = updated !== previousPriceUpdate
        ? updated?.get(workspacePriceBarcode(product.barcode))
        : undefined;
      const item = currentPrice === undefined ? product : { ...product, priceC: currentPrice };
      if (printing) {
        const checked = makePriceLabel(item) ? null : await checkConsumerPrice(c).catch(() => null);
        const printable = checked ? {
          ...item, found: true, name: item.name || checked.name || c, priceC: checked.amount,
        } : item;
        if (!recordLabel(printable, true, version)) {
          toast.message(`${item.name || c}: sin precio al consumidor para imprimir.`);
        }
        return;
      }
      if (currentScan.current?.version !== version) return;
      setResult(item);
      void verifyDisplayedPrice(c, version, item.priceC);
      if (item.found) {
        setRecent((rows) => [{ barcode: c, name: item.name || c }, ...rows.filter((row) => row.barcode !== c)].slice(0, 5));
      }
    } catch {
      if (!printing && currentScan.current?.version !== version) return;
      if (!printing) setPaused(false);
      toast.error(`No se pudo consultar ${c}. Volvé a escanearlo.`);
    } finally {
      setPending(--pendingReads.current);
      if (!printing && currentScan.current?.version === version) setLooking(false);
    }
  }

  async function verifyDisplayedPrice(barcode: string, scanVersion: number, savedAmount?: number) {
    const revision = ++checkVersion.current;
    const token = workspacePriceSession();
    const isCurrent = () => currentScan.current?.version === scanVersion && checkVersion.current === revision;
    const check = await checkConsumerPrice(barcode).catch(() => null);
    if (!isCurrent()) return;
    setConsumerCheck(check);
    if (!check) return;
    setResult((previous) => previous && {
      ...previous, found: true, name: previous.name || check.name || barcode, priceC: check.amount,
    });
    if (check.source === "workspace" && check.amount !== savedAmount && token && workspacePriceSession() === token) {
      const amounts = new Map([[workspacePriceBarcode(barcode), check.amount]]);
      await applyConsumerPrices(amounts, () => isCurrent() && workspacePriceSession() === token).catch(() => undefined);
    }
  }

  const openRequestedCode = useEffectEvent((value: string) => {
    void handleCode(value);
  });
  useEffect(() => {
    if (initialCode) openRequestedCode(initialCode);
  }, [initialCode]);

  useEffect(() => {
    if (!user?.id || !importLabels) return;
    const staged = takePriceLabels(user.id);
    if (!staged.length) return;
    const ordered = staged.map((item) => ({ ...item, order: ++lookupVersion.current }));
    setPrinting(true);
    setLabels((previous) => {
      const byCode = new Map(previous.map((item) => [item.barcode, item]));
      for (const item of ordered) {
        const existing = byCode.get(item.barcode);
        byCode.set(item.barcode, existing ? { ...existing, copies: existing.copies + item.copies } : item);
      }
      return [...byCode.values()];
    });
  }, [importLabels, user?.id]);

  async function updateDisplayedPromotions(force: boolean, token: string) {
    const confirmed = await refreshWorkspacePromotions(force);
    if (workspacePriceSession() !== token) return;
    setPromotionsChecked(workspacePromotionsCheckedAt());
    if (!confirmed) {
      setPromotionWarning("No se pudieron confirmar las promociones con Workspace.");
      return;
    }
    const scan = currentScan.current;
    if (scan) {
      const promo = await getWorkspacePromotion(scan.barcode);
      if (workspacePriceSession() !== token) return;
      if (currentScan.current === scan && promo !== undefined) {
        setPromotion(promo);
        setExpiredPromoNotice(promo ? null : getRecentlyExpiredWorkspacePromotion(scan.barcode));
      }
    }
    setPromotionWarning("");
  }

  function clearWorkspacePromotion() {
    setPromotionsChecked(undefined);
    setPromotionWarning("");
    setPromotion((previous) => previous?.sourceFile === "Workspace" ? null : previous);
    setExpiredPromoNotice(null);
  }

  async function updateFromWorkspace(credentials?: {
    username: string;
    password: string;
    rememberOnDevice: boolean;
  }, automatic = false) {
    if (priceSync.current) return priceSync.current;
    if (!credentials && !workspacePriceSession()) {
      setPricesChecked(undefined);
      clearWorkspacePromotion();
      setWorkspaceSummary("Conectá Workspace para confirmar tus precios y promociones.");
      if (!automatic) setConnectingWorkspace(true);
      return;
    }
    if (!automatic) {
      setUpdatingWorkspace(true);
      setWorkspaceSummary("");
    }
    const sync = async () => {
      try {
        if (credentials) {
          await connectWorkspacePrices(
            credentials.username,
            credentials.password,
            credentials.rememberOnDevice,
          );
          setConnectingWorkspace(false);
        }
        const token = workspacePriceSession();
        if (!token) return;
        // Refresh the two different Workspace feeds independently. A price-history error
        // shouldn't prevent the promotion for the last scan from being refreshed.
        setCheckingPrices(true);
        const priceRead = (async () => {
          const changes = await readWorkspacePriceChanges();
          const sessionIsCurrent = () => workspacePriceSession() === token;
          if (!sessionIsCurrent()) throw new Error("Volvé a conectar Workspace.");
          const updated = await applyWorkspacePriceChanges(changes, sessionIsCurrent);
          if (!sessionIsCurrent()) throw new Error("Volvé a conectar Workspace.");
          lastPriceUpdate.current = updated;
          if (updated.size) await useVigiaStore.getState().refresh();
          setResult((previous) => {
            if (!previous) return previous;
            const priceC = updated.get(workspacePriceBarcode(previous.barcode));
            return priceC === undefined || priceC === previous.priceC ? previous : { ...previous, priceC };
          });
          setLabels((previous) => previous.map((label) => {
            const target = updated.get(workspacePriceBarcode(label.barcode));
            return target === undefined ? label : { ...label, amount: target };
          }));
          const scan = currentScan.current;
          if (scan) void verifyDisplayedPrice(scan.barcode, scan.version);
          setPricesChecked(Date.now());
          setWorkspaceSummary(
            updated.size
              ? `${updated.size} ${updated.size === 1 ? "precio actualizado" : "precios actualizados"}.`
              : "No hubo cambios aplicados al catálogo de Vigía.",
          );
          return updated;
        })().catch((error: unknown) => {
          const message = error instanceof Error ? error.message : "No se pudieron actualizar los precios.";
          setConsumerCheck((check) => check?.source === "catalog" ? check : null);
          setWorkspaceSummary(`${message} Los precios guardados siguen disponibles; no se confirmaron con Workspace.`);
          throw error;
        }).finally(() => {
          priceReadInFlight.current = null;
          setCheckingPrices(false);
        });
        priceReadInFlight.current = priceRead;
        const refreshed = updateDisplayedPromotions(!automatic, token);
        const [priceCheck, promotionCheck] = await Promise.allSettled([priceRead, refreshed]);
        if (!workspacePriceSession()) {
          setPricesChecked(undefined);
          clearWorkspacePromotion();
          throw new Error("La sesión de Workspace venció. Volvé a conectarte.");
        }
        if (promotionCheck.status === "rejected")
          setPromotionWarning("No se confirmaron las promociones con Workspace.");
        if (priceCheck.status === "rejected") throw priceCheck.reason;
      } catch (error) {
        const message = error instanceof Error ? error.message : "No se pudieron actualizar los precios.";
        setWorkspaceSummary(`${message} Los precios guardados siguen disponibles; no se confirmaron con Workspace.`);
        if (!automatic) {
          if (!workspacePriceSession()) setConnectingWorkspace(true);
          toast.error(message);
        }
      } finally {
        if (!automatic) setUpdatingWorkspace(false);
      }
    };
    const request = sync().finally(() => {
      priceSync.current = null;
    });
    priceSync.current = request;
    return request;
  }

  const refreshConnectedPrices = useEffectEvent(() => {
    if (pendingReads.current || reviewing || adding || editingPrice || connectingWorkspace) return;
    void updateFromWorkspace(undefined, true);
  });

  useEffect(() => watchWorkspacePrices(() => refreshConnectedPrices()), []);

  function reset() {
    currentScan.current = null;
    setCheckingPromotion(false);
    setConsumerCheck(undefined);
    setLooking(false);
    setCode(null);
    setResult(null);
    setPaused(false);
    setDraft(null);
    setPromotion(null);
    setExpiredPromoNotice(null);
  }

  function startAdd() {
    const base = emptyDraft(code ?? "");
    const r = result;
    setDraft({
      ...base,
      barcode: code ?? base.barcode,
      name: r?.name ?? base.name,
      brand: r?.brand ?? base.brand,
      presentation: r?.presentation ?? base.presentation,
      category: r?.category ?? base.category,
      subcategory: r?.subcategory ?? "",
      location: r?.location ?? base.location,
      image: r?.image ?? base.image,
      source: r?.source ?? "manual",
    });
    setAdding(true);
  }

  return (
    <main>
      <PageHeader compact mood="thinking" onMenuClick={() => setSidebarOpen(true)} title="Verificar o imprimir precios" />

      <div className="grid gap-2 px-4">
        <section className="flex items-center gap-2" aria-label="Precios de Workspace">
          <Button
            className="min-w-0 flex-1 whitespace-normal px-2"
            variant="outline"
            disabled={updatingWorkspace || checkingPrices || pending > 0 || reviewing || editingPrice}
            onClick={() => void updateFromWorkspace()}
          >
            <RefreshCw className="size-4" />
            {updatingWorkspace ? "Consultando Workspace…" : "Actualizar precios y promos"}
          </Button>
          <span className="sr-only" role="status">{workspaceSummary}</span>
          <Dialog onOpenChange={setInfoOpen}>
            <DialogTrigger asChild>
              <Button type="button" variant="ghost" aria-label="Estado de Workspace" className="px-2">
                {promotionWarning ? "Avisos" : "Estado"}
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Estado de Workspace</DialogTitle>
                <DialogDescription>
                  {checkingPrices ? "Consultando los precios de Workspace…" : workspaceSummary ||
                    "Conectá Workspace para consultar los precios y promociones al abrir esta pantalla."}
                </DialogDescription>
              </DialogHeader>
              {pricesChecked !== undefined && (
                <p className="text-sm text-muted-foreground">Última consulta de precios · {workspaceClock.format(pricesChecked)}</p>
              )}
              {promotionsChecked !== undefined && (
                <p className="text-sm text-muted-foreground">Última consulta de promos · {workspaceClock.format(promotionsChecked)}</p>
              )}
              {promotionWarning && <p className="text-sm text-warn" role="status">{promotionWarning}</p>}
            </DialogContent>
          </Dialog>
          <Button asChild variant="ghost" size="icon" className="shrink-0">
            <a href="/facturador" aria-label={offlineSalesTitle} title={offlineSalesTitle}>
              <ReceiptText />
            </a>
          </Button>
        </section>
        <div className="grid grid-cols-2 gap-2">
          <Button
            variant={printing ? "outline" : "default"}
            className="h-auto min-h-11 whitespace-normal px-2"
            aria-pressed={!printing}
            disabled={pending > 0 || updatingWorkspace}
            onClick={() => {
              if (!printing) return;
              reset();
              setPrinting(false);
            }}
          >
            Verificar precio
          </Button>
          <Button
            variant={printing ? "default" : "outline"}
            className="h-auto min-h-11 whitespace-normal px-2"
            aria-pressed={printing}
            disabled={pending > 0 || updatingWorkspace}
            onClick={() => {
              if (printing) return;
              reset();
              setPrinting(true);
            }}
          >
            <ScanBarcode className="size-4" />
            Escanear para imprimir
          </Button>
        </div>
        {printing && (
          <section
            className="neu-panel grid gap-2 rounded-lg px-3 py-2"
            aria-label="Lista de impresión"
          >
            <div className="flex items-center justify-between gap-2">
              <div role="status" className="min-w-0">
                <h2 className="font-semibold">Lista de impresión</h2>
                <p className="text-sm text-muted-foreground">
                  {labelCount} {labelCount === 1 ? "etiqueta lista" : "etiquetas listas"}
                  {pending > 0 ? " · Consultando…" : ""}
                </p>
              </div>
              {labels.length > 0 && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={pending > 0}
                  onClick={() => setLabels([])}
                >
                  Vaciar lista
                </Button>
              )}
            </div>
            <p className="text-xs text-muted-foreground">Para repetir una etiqueta, apartá el código un instante y volvé a apuntar.</p>
            <PrintPriceLabels
              items={labels}
              pending={pending > 0 || checkingPrices}
              onOpenChange={setReviewing}
              onCopies={(barcode, copies) =>
                setLabels((rows) =>
                  copies
                    ? rows.map((row) => (row.barcode === barcode ? { ...row, copies } : row))
                    : rows.filter((row) => row.barcode !== barcode),
                )
              }
            />
          </section>
        )}
        <Scanner
          compact
          fastPriceScan
          capturePaused={paused}
          showSamples={false}
          onDetect={(c) => void handleCode(c)}
          paused={reviewing || adding || editingPrice || connectingWorkspace || infoOpen}
          continuous={printing || continuousVerification}
          showBatchToggle={!printing}
          onContinuousChange={(enabled) => {
            setContinuousVerification(enabled);
            if (enabled) setPaused(false);
          }}
          repeatAfterAbsenceMs={printing ? 700 : undefined}
          manualSearchScope={printing ? "etiquetas" : "precio"}
          readout={!printing && (looking || result) && (
            <section aria-label="Ficha del producto" className="rounded-lg border border-border bg-card px-3 py-2">
              {looking ? (
                <p role="status" aria-label="Última lectura" className="text-sm text-muted-foreground">Consultando {code}…</p>
              ) : result?.found ? (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="min-w-0 break-words text-base font-semibold leading-tight">{result.name || result.barcode}</h2>
                    <div className="flex shrink-0 items-center">
                      <Dialog onOpenChange={setInfoOpen}>
                        <DialogTrigger asChild>
                          <Button type="button" variant="ghost" size="icon" aria-label="Detalles del producto">
                            <Info />
                          </Button>
                        </DialogTrigger>
                        <DialogContent>
                          <DialogHeader>
                            <DialogTitle>{result.name || result.barcode}</DialogTitle>
                            <DialogDescription>{[result.barcode, result.brand, result.presentation].filter(Boolean).join(" · ")}</DialogDescription>
                          </DialogHeader>
                          {result.image && <img src={result.image} alt="" className="size-16 rounded-lg object-cover" />}
                          {promotion && promotion.priceBefore > 0 && promotion.priceBefore !== promotion.priceNow && (
                            <p className="text-sm">Antes de la promoción {fmtPrice(promotion.priceBefore)}</p>
                          )}
                          {promotion?.subcategory && <p className="text-sm">{promotion.subcategory}</p>}
                        </DialogContent>
                      </Dialog>
                      <Button type="button" variant="ghost" size="icon" aria-label="Editar precio manualmente"
                        className="shrink-0" onClick={() => {
                          setPriceForm(editPrices(result));
                          setEditingPrice(true);
                        }}>
                        <Pencil className="size-4" />
                      </Button>
                    </div>
                  </div>
                  <div role="status" aria-label="Última lectura" className="grid gap-1">
                    <span className="sr-only">{result.name || result.barcode}</span>
                    <dl className="grid grid-cols-2">
                      <div className="min-w-0 pr-2">
                        <dt className="text-xs text-muted-foreground">{consumerCheck ? "Precio al consumidor" : "Precio guardado"}</dt>
                        <dd className="break-words text-xl font-semibold tabular-nums text-primary">{fmtPrice(result.priceC)}</dd>
                        <dd className="text-xs leading-tight text-muted-foreground">
                          {consumerCheck ? `${consumerCheck.source === "catalog" ? "Catálogo RMH" : "Workspace"} · ${workspaceClock.format(consumerCheck.at)}`
                            : consumerCheck === undefined ? "Verificando el precio…" : "Precio vigente sin verificar"}
                        </dd>
                      </div>
                      <div className="min-w-0 border-l border-border pl-3">
                        <dt className="text-xs text-muted-foreground">Promoción</dt>
                        {promotion ? (
                          <>
                            <dd className="break-words text-lg font-bold leading-tight tabular-nums text-warn">
                              <span aria-hidden="true">🏷️</span>{" "}
                              {quantityOffer
                                ? `${quantityOffer.minimum} x ${formatOfferTotal(quantityOffer.total)}`
                                : fmtPrice(promotion.priceNow)}
                            </dd>
                            {quantityOffer && <dd className="text-xs leading-tight text-warn">{fmtPrice(promotion.priceNow)} por unidad</dd>}
                          </>
                        ) : (
                          <dd className="text-sm text-muted-foreground">
                            {checkingPromotion ? "Verificando…" : promotionsChecked === undefined ? "Promoción sin verificar" : "Sin promo registrada"}
                          </dd>
                        )}
                      </div>
                    </dl>
                    {promotion?.dynamic && !quantityOffer && promotion.sourceFile !== "Workspace" && (
                      <p className="text-sm leading-tight text-warn">{promotion.dynamic}</p>
                    )}
                    {validity && <p className="text-xs leading-tight text-warn">{validity}</p>}
                    {expiredPromoNotice && <p className="text-xs font-medium text-bad">{expiredPromoNotice}</p>}
                  </div>
                </>
              ) : result && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-semibold">No está en el catálogo</h2>
                    <p className="text-xs text-muted-foreground">{result.barcode}</p>
                  </div>
                  <Button type="button" variant="secondary" onClick={startAdd}>
                    <Plus className="size-4" />
                    Registrar producto
                  </Button>
                </div>
              )}
              {!looking && result && !continuousVerification && (
                <Button type="button" variant="outline" className="mt-2 w-full" onClick={reset}>
                  <RefreshCw className="size-4" />
                  Escanear otro
                </Button>
              )}
            </section>
          )}
        />
        {!printing && recent.length > 0 && (
          <details className="rounded-lg border border-border px-3 py-1">
            <summary className="min-h-8 cursor-pointer text-sm font-medium">Escaneos recientes</summary>
            <ul className="grid gap-1">
              {recent.map((item) => (
                <li key={item.barcode}>
                  <Button variant="ghost" size="sm" className="h-auto min-h-10 w-full justify-start whitespace-normal text-left"
                    onClick={() => void handleCode(item.barcode)}>
                    {item.name} <span className="text-xs text-muted-foreground">{item.barcode}</span>
                  </Button>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>

      <Sheet open={connectingWorkspace} onOpenChange={setConnectingWorkspace}>
        <SheetContent className="overflow-y-auto">
          <SheetHeader>
            <SheetTitle>Conectar con Workspace</SheetTitle>
            <SheetDescription>
              Usá tu cuenta del{" "}
              <WorkspacePortalLink path="/cambios-precio"
                className="underline"
              >
                portal de cambios de precio
              </WorkspacePortalLink>.
            </SheetDescription>
          </SheetHeader>
          <form
            className="mt-5 grid gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              void updateFromWorkspace({
                username: String(form.get("username") ?? ""),
                password: String(form.get("password") ?? ""),
                rememberOnDevice: form.has("rememberWorkspace"),
              });
            }}
          >
            <Label htmlFor="workspace-username">Usuario</Label>
            <Input id="workspace-username" name="username" autoComplete="username" required />
            <Label htmlFor="workspace-password">Contraseña</Label>
            <Input id="workspace-password" name="password" type="password" autoComplete="current-password" required />
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="rememberWorkspace" className="size-4 accent-primary" />
              Mantener la sesión en este dispositivo de confianza
            </label>
            <Button type="submit" size="lg" disabled={updatingWorkspace}>
              {updatingWorkspace ? "Conectando…" : "Conectar y actualizar"}
            </Button>
          </form>
        </SheetContent>
      </Sheet>

      <Sheet
        open={adding}
        onOpenChange={(v) => {
          if (!v) setDraft(null);
          setAdding(v);
        }}
      >
        <SheetContent className="overflow-y-auto">
          <SheetHeader>
            <SheetTitle>Agregar producto</SheetTitle>
            <SheetDescription>
              Completa los datos para agregarlo a tu inventario.
            </SheetDescription>
          </SheetHeader>
          {draft ? (
            <div className="mt-4">
              <ProductForm
                initial={draft}
                scanPlacement
                showPrices={true}
                submitLabel="Guardar en inventario"
                onCancel={() => {
                  setDraft(null);
                  setAdding(false);
                }}
                onSubmit={async (next) => {
                  await upsert(next);
                  toast.success("Producto agregado al inventario");
                  setDraft(null);
                  setAdding(false);
                  reset();
                }}
              />
            </div>
          ) : null}
        </SheetContent>
      </Sheet>

      <Sheet
        open={editingPrice}
        onOpenChange={(v) => {
          if (!v) setEditingPrice(false);
        }}
      >
        <SheetContent className="overflow-y-auto">
          <SheetHeader>
            <SheetTitle>Actualizar precio</SheetTitle>
            <SheetDescription>
              {result?.name ?? "Producto"}
            </SheetDescription>
          </SheetHeader>
          <div className="mt-5 flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="price-edit">Precio interno (sin IVA)</Label>
              <Input
                id="price-edit"
                type="text"
                inputMode="decimal"
                value={priceForm.price}
                onChange={(e) =>
                  setPriceForm({ ...priceForm, price: e.target.value })
                }
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="priceC-edit">Precio al consumidor (con IVA)</Label>
              <Input
                id="priceC-edit"
                type="text"
                inputMode="decimal"
                value={priceForm.priceC}
                onChange={(e) =>
                  setPriceForm({ ...priceForm, priceC: e.target.value })
                }
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="cost-edit">Costo interno (C$)</Label>
              <Input
                id="cost-edit"
                type="text"
                inputMode="decimal"
                value={priceForm.cost}
                onChange={(e) =>
                  setPriceForm({ ...priceForm, cost: e.target.value })
                }
              />
            </div>
            <div className="mt-2 flex flex-col gap-2">
              <Button
                size="lg"
                disabled={savingPrice}
                onClick={async () => {
                  if (!result || savingPrice) return;
                  setSavingPrice(true);
                  try {
                    const values = readPrices(priceForm);
                    await useVigiaStore.getState().updatePrices(result.barcode, values, {
                      name: result.name,
                      brand: result.brand,
                      category: result.category,
                      presentation: result.presentation,
                    });
                    const updated = { ...result, ...values };
                    recordLabel(updated, false, lookupVersion.current);
                    setResult(updated);
                    checkVersion.current++;
                    setConsumerCheck(null);
                    setEditingPrice(false);
                    toast.success("Precio actualizado");
                  } catch (error) {
                    toast.error(error instanceof Error ? error.message : "No se pudo guardar el precio.");
                  } finally {
                    setSavingPrice(false);
                  }
                }}
              >
                Guardar precio
              </Button>
              <Button
                variant="ghost"
                size="lg"
                onClick={() => setEditingPrice(false)}
              >
                Cancelar
              </Button>
            </div>
          </div>
        </SheetContent>
      </Sheet>
    </main>
  );
}

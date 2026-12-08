import { WorkspacePortalLink } from "@/components/workspace-portal-link";
import { editPrices, readPrices } from "@/lib/vigia/price-input";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Pencil, Plus, RefreshCw, ScanBarcode, Tag } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-header";
import { useSidebarStore } from "@/lib/vigia/sidebar";
import { PrintPriceLabels } from "@/components/price-label";
import { makePriceLabel, type PriceLabelItem } from "@/lib/vigia/shelf-price";
import { Scanner } from "@/components/scanner";
import { ProductForm, emptyDraft } from "@/components/product-form";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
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
  const [expiredPromoNotice, setExpiredPromoNotice] = useState<string | null>(null);

  const [printing, setPrinting] = useState(false);
  const [continuousVerification, setContinuousVerification] = useState(true);
  const [labels, setLabels] = useState<(PriceLabelItem & { order: number })[]>([]);
  const [reviewing, setReviewing] = useState(false);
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
    if (reviewing || adding || editingPrice) return;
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
      <PageHeader
        mood="thinking"
        onMenuClick={() => setSidebarOpen(true)}
        eyebrow="Cámara"
        title="Verificar o imprimir precios"
        description={printing ? "Escaneá una vez por cada etiqueta que necesitás." : "Escaneá un código para consultar el precio del producto."}
      />

      <div className="px-4">
        <section className="neu-panel mb-4 grid gap-2 rounded-lg p-3" aria-label="Precios de Workspace">
          <Button
            variant="outline"
            size="lg"
            disabled={updatingWorkspace || checkingPrices || pending > 0 || reviewing || editingPrice}
            onClick={() => void updateFromWorkspace()}
          >
            <RefreshCw className="size-4" />
            {updatingWorkspace ? "Consultando Workspace…" : "Actualizar precios y promos"}
          </Button>
          <p className="text-sm text-muted-foreground" role="status">
            {checkingPrices ? "Consultando los precios de Workspace…" : workspaceSummary ||
              "Conectá Workspace para consultar los precios y promociones al abrir esta pantalla."}
          </p>
          {pricesChecked !== undefined && (
            <p className="text-xs text-muted-foreground">Última consulta de precios · {workspaceClock.format(pricesChecked)}</p>
          )}
          {promotionsChecked !== undefined && (
            <p className="text-xs text-muted-foreground">Última consulta de promos · {workspaceClock.format(promotionsChecked)}</p>
          )}
          {promotionWarning && <p className="text-sm text-warn" role="status">{promotionWarning}</p>}
        </section>
        <div className="mb-4 grid grid-cols-2 gap-2">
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
            className="neu-panel mb-4 grid gap-3 rounded-lg p-3"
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
            <p className="text-sm text-muted-foreground">
              Para otra etiqueta del mismo producto, apartá el código un instante y volvé a apuntar.
            </p>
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
          paused={reviewing || adding || editingPrice || connectingWorkspace}
          continuous={printing || continuousVerification}
          showBatchToggle={!printing}
          onContinuousChange={(enabled) => {
            setContinuousVerification(enabled);
            if (enabled) setPaused(false);
          }}
          repeatAfterAbsenceMs={printing ? 700 : undefined}
          manualAction={printing ? "Agregar etiqueta" : "Buscar"}
          readout={!printing && (looking || result?.found) && (
            <div role="status" aria-label="Última lectura" className="grid gap-1">
              {looking && <p className="text-sm text-muted-foreground">Consultando {code}…</p>}
              {!looking && result?.found && (
                <div className="grid gap-1 rounded-lg bg-primary/10 px-3 py-2">
                  <p className="font-semibold">{result.name || result.barcode}</p>
                  <p className="text-sm text-muted-foreground">
                    {consumerCheck ? "Precio al consumidor" : "Precio guardado"} <strong className="text-base text-primary">{fmtPrice(result.priceC)}</strong>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {consumerCheck ? `${consumerCheck.source === "catalog" ? "Catálogo RMH" : "Último cambio de Workspace"} · ${workspaceClock.format(consumerCheck.at)}`
                      : consumerCheck === undefined ? "Verificando el precio…" : "Sin verificación del precio vigente"}
                  </p>
                  {promotion && (
                    <p className="text-sm text-warn">
                      Promo <strong>{fmtPrice(promotion.priceNow)}</strong>
                      {promotion.dynamic && ` · ${promotion.dynamic}`}
                    </p>
                  )}
                  {checkingPromotion && <p className="text-xs text-muted-foreground">Verificando si tiene promo…</p>}
                </div>
              )}
            </div>
          )}
        />
        {!printing && recent.length > 0 && (
          <details className="mt-4 rounded-lg border border-border px-3 py-2">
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

      {!looking && result ? (
        <section className="mt-6 px-4 pb-6">
          <Card className="p-5">
            {expiredPromoNotice && (
              <p className="mb-2 text-xs font-medium text-bad">{expiredPromoNotice}</p>
            )}
            {result.found ? (
              <>
                <div className="flex items-start gap-3">
                  {result.image ? (
                    <img
                      src={result.image}
                      alt=""
                      className="size-16 rounded-lg object-cover"
                    />
                  ) : (
                    <div className="flex size-16 items-center justify-center rounded-lg bg-muted">
                      <Tag className="size-6 text-muted-foreground" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="font-display text-lg font-medium leading-tight">
                      {result.name}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {[result.brand, result.presentation].filter(Boolean).join(" · ") ||
                        "Sin marca"}
                    </p>
                  </div>
                </div>

                {promotion ? (
                  <div className="mt-5 rounded-lg neu-well bg-warn-soft p-4">
                    <p className="text-xs font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-400">
                      🎉 Promoción activa
                    </p>
                    <p className="mt-1 font-display text-4xl font-semibold text-amber-900 dark:text-amber-200">
                      {fmtPrice(promotion.priceNow)}
                    </p>
                    {promotion.priceBefore > 0 &&
                    promotion.priceBefore !== promotion.priceNow ? (
                      <p className="text-sm text-amber-700 dark:text-amber-400">
                        Antes:{" "}
                        <span className="line-through">
                          {fmtPrice(promotion.priceBefore)}
                        </span>
                      </p>
                    ) : null}
                    {promotion.dynamic ? (
                      <p className="mt-2 inline-block rounded-full bg-amber-200/70 px-2 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-700/40 dark:text-amber-100">
                        {promotion.dynamic}
                      </p>
                    ) : null}
                    {promotion.startDate || promotion.endDate ? (
                      <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">
                        📅 Vigente:{" "}
                        {promotion.startDate
                          ? formatDate(promotion.startDate)
                          : "hoy"}{" "}
                        →{" "}
                        {promotion.endDate
                          ? formatDate(promotion.endDate)
                          : "hasta agotar"}
                      </p>
                    ) : null}
                    {promotion.subcategory ? (
                      <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
                        {promotion.subcategory}
                      </p>
                    ) : null}
                  </div>
                ) : null}

                <div className="mt-5 flex flex-col gap-2">
                  <Button
                    size="lg"
                    variant="secondary"
                    onClick={() => {
                      setPriceForm(editPrices(result));
                      setEditingPrice(true);
                    }}
                  >
                    <Pencil className="size-4" />
                    Editar precio manualmente
                  </Button>
                  {!continuousVerification && (
                    <Button variant="outline" size="lg" onClick={reset}>
                      <RefreshCw className="size-4" />
                      Escanear otro
                    </Button>
                  )}
                </div>
              </>
            ) : (
              <>
                <p className="font-display text-lg font-medium">
                  No está en el catálogo
                </p>
                <p className="mt-1 text-sm text-muted-foreground">
                  Código: <strong>{result.barcode}</strong>. Puedes registrarlo
                  manualmente.
                </p>
                <div className="mt-5 flex flex-col gap-2">
                  <Button size="lg" onClick={startAdd}>
                    <Plus className="size-4" />
                    Registrar producto
                  </Button>
                  {!continuousVerification && (
                    <Button variant="outline" size="lg" onClick={reset}>
                      <RefreshCw className="size-4" />
                      Escanear otro
                    </Button>
                  )}
                </div>
              </>
            )}
          </Card>
        </section>
      ) : null}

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

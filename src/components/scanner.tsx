import { playInterfaceSound } from "@/lib/vigia/interface-sound";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Flashlight, Keyboard, ScanBarcode, SwitchCamera } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { getCatalogSearchIndex, warmCatalogSearchIndex } from "@/lib/vigia/catalog-search";
import { useSupabaseAuth } from "@/lib/auth/supabase-auth";
import { useVigiaStore } from "@/lib/vigia/store";
import { matchesProductSearch, productSearchTerms } from "@/lib/vigia/search-index";
import { SAMPLE_BARCODES } from "@/lib/vigia/types";
import { cn } from "@/lib/utils";

const BARCODE_VIEW_HEIGHT = 152;

type FocusCapabilities = MediaTrackCapabilities & { focusMode?: string[] };
type FocusSettings = MediaTrackSettings & { focusMode?: string };
type TorchConstraint = MediaTrackConstraintSet & { torch?: boolean };

function supportsTorch(track: MediaStreamTrack) {
  try {
    const capabilities = track.getCapabilities?.() as (MediaTrackCapabilities & { torch?: boolean }) | undefined;
    return capabilities?.torch === true;
  } catch {
    return false;
  }
}

async function configureContinuousFocus(track: MediaStreamTrack | undefined) {
  const capabilities = track?.getCapabilities?.() as FocusCapabilities | undefined;
  if (!track || !capabilities?.focusMode?.includes("continuous")) return;
  const settings = track.getSettings() as FocusSettings;
  if (settings.focusMode === "continuous") return;
  const constraints = track.getConstraints();
  try {
    await track.applyConstraints({
      ...constraints,
      advanced: [
        ...(constraints.advanced ?? []),
        { focusMode: "continuous" } as MediaTrackConstraintSet,
      ],
    });
  } catch {
    // Some cameras report a focus mode they cannot switch to while recording.
  }
}

export type ManualProductMatch = { id?: string; barcode: string; name: string; detail?: string };

const searchLimit = 20;

interface ScannerProps {
  onDetect: (code: string) => void;
  paused?: boolean;
  recount?: boolean;
  showSamples?: boolean;
  compact?: boolean;
  fastPriceScan?: boolean;
  capturePaused?: boolean;
  continuous?: boolean;
  showBatchToggle?: boolean;
  manualSearchScope?: string;
  findManualProducts?: (query: string, limit: number) => ManualProductMatch[];
  onManualProduct?: (product: ManualProductMatch) => void;
  repeatAfterAbsenceMs?: number;
  readout?: ReactNode;
  onContinuousChange?: (enabled: boolean) => void;
}

export function Scanner({
  onDetect,
  paused,
  recount = false,
  showSamples = true,
  compact = false,
  fastPriceScan = false,
  capturePaused = false,
  continuous,
  showBatchToggle = true,
  manualSearchScope,
  findManualProducts,
  onManualProduct,
  repeatAfterAbsenceMs,
  readout,
  onContinuousChange,
}: ScannerProps) {
  const { user, isAdmin } = useSupabaseAuth();
  useEffect(() => {
    if (!findManualProducts) warmCatalogSearchIndex();
  }, [findManualProducts]);
  const hostId = "vigia-reader";
  const cameraTask = useRef(Promise.resolve());
  const lastCode = useRef("");
  const repeatGate = useRef<{ code: string; absentSince: number | null }>({ code: "", absentSince: null });
  const scanFrame = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const [viewportWidth, setViewportWidth] = useState(0);
  const activeTrack = useRef<MediaStreamTrack | null>(null);
  const changingTorch = useRef(false);
  const [torchAvailable, setTorchAvailable] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [torchError, setTorchError] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [manual, setManual] = useState("");
  const [manualResults, setManualResults] = useState<ManualProductMatch[]>([]);
  const [manualStatus, setManualStatus] = useState("");
  const [searching, setSearching] = useState(false);
  const manualRequest = useRef(0);
  const manualPaused = searching || manualResults.length > 0;
  const [localBatch, setLocalBatch] = useState(false);
  const batch = continuous ?? localBatch;
  const cameraMode = fastPriceScan ? undefined : continuous;
  const batchRef = useRef(false);
  const capturePausedRef = useRef(capturePaused);
  capturePausedRef.current = capturePaused || manualPaused;
  const [facing, setFacing] = useState<"environment" | "user">("environment");
  const onDetectRef = useRef(onDetect);
  onDetectRef.current = onDetect;
  batchRef.current = batch;

  function signalRead() {
    void playInterfaceSound("scan");
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    scanFrame.current?.animate(
      [{ opacity: 0.9, transform: "scale(.96)" }, { opacity: 0, transform: "scale(1.02)" }],
      { duration: 320, easing: "cubic-bezier(.2,.8,.2,1)" },
    );
  }

  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const measureWidth = () => setViewportWidth(element.clientWidth);
    measureWidth();
    const observer = new ResizeObserver(measureWidth);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    repeatGate.current = { code: "", absentSince: null };
  }, [continuous, repeatAfterAbsenceMs]);

  useEffect(() => {
    let active = true;
    let scanner: import("html5-qrcode").Html5Qrcode | undefined;
    let singleRead = false;
    let lastSeenAt = 0;
    lastCode.current = "";
    repeatGate.current.absentSince = null;

    async function releaseCamera() {
      const owned = scanner;
      scanner = undefined;
      if (!owned) return;
      try {
        if (owned.isScanning) {
          const video = document.getElementById(hostId)?.querySelector("video");
          if (video && video.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) {
            // The reader can report that it started before its video begins playing.
            await new Promise<void>((resolve) => {
              const done = () => {
                window.clearTimeout(timer);
                video.removeEventListener("playing", done);
                resolve();
              };
              const timer = window.setTimeout(done, 250);
              video.addEventListener("playing", done, { once: true });
            });
          }
          await owned.stop();
        }
        await owned.clear();
      } catch {
        /* La cámara puede haberse desconectado. */
      }
    }

    // Serializar el cierre y la apertura evita compartir la cámara con una sesión anterior.
    cameraTask.current = cameraTask.current.then(async () => {
      if (!active) return;
      setRunning(false);
      setTorchAvailable(false);
      setTorchOn(false);
      setTorchError(false);
      if (paused || viewportWidth < 50) return;
      setCameraError(null);
      try {
        const { Html5Qrcode, Html5QrcodeSupportedFormats: Format } = await import("html5-qrcode");
        if (!active) return;
        scanner = new Html5Qrcode(hostId, {
          formatsToSupport: [
            Format.EAN_13,
            Format.EAN_8,
            Format.UPC_A,
            Format.UPC_E,
            Format.CODE_128,
            Format.QR_CODE,
          ],
          verbose: false,
        });
        await scanner.start(
          { facingMode: facing },
          {
            fps: fastPriceScan ? 20 : 12,
            disableFlip: facing === "environment",
            ...(fastPriceScan && {
              videoConstraints: {
                facingMode: { ideal: facing },
                width: { ideal: 1280 },
                height: { ideal: 720 },
                frameRate: { ideal: 30 },
              },
            }),
            qrbox: (width, height) => ({
              width,
              height: Math.min(BARCODE_VIEW_HEIGHT, height),
            }),
          },
          (decoded) => {
            const code = decoded.replace(/\s/g, "");
            if (!active || singleRead || capturePausedRef.current || !code) return;
            const now = performance.now();
            if (repeatAfterAbsenceMs !== undefined) {
              const gate = repeatGate.current;
              const returned = gate.absentSince !== null && now - gate.absentSince >= repeatAfterAbsenceMs;
              gate.absentSince = null;
              if (code === gate.code && !returned) return;
              gate.code = code;
            } else if (!fastPriceScan || batchRef.current) {
              const heldInView = code === lastCode.current && now - lastSeenAt < 1500;
              lastSeenAt = now;
              if (heldInView) return;
            }
            lastCode.current = code;
            if (!batchRef.current) {
              if (fastPriceScan) capturePausedRef.current = true;
              else singleRead = true;
            }
            signalRead();
            onDetectRef.current(code);
            if (singleRead) {
              cameraTask.current = cameraTask.current.then(releaseCamera);
              setRunning(false);
            }
          },
          () => {
            if (!active || repeatAfterAbsenceMs === undefined) return;
            repeatGate.current.absentSince ??= performance.now();
          },
        );
        if (active && !singleRead) {
          setRunning(true);
          const stream = document.getElementById(hostId)?.querySelector("video")?.srcObject;
          if (stream instanceof MediaStream) {
            const track = stream.getVideoTracks()[0];
            if (track) {
              activeTrack.current = track;
              setTorchAvailable(supportsTorch(track));
              if (fastPriceScan && facing === "environment") {
                void configureContinuousFocus(track).catch(() => undefined);
              }
            }
          }
        }
      } catch (err) {
        if (!active) return;
        const message = err instanceof Error ? err.message : String(err);
        setCameraError(
          /permission|notallowed|denied/i.test(message)
            ? "Necesitamos permiso de cámara. También puedes escribir el código a mano."
            : "La cámara no está disponible aquí. También podés escribir el código.",
        );
      }
    });
    return () => {
      active = false;
      activeTrack.current = null;
      cameraTask.current = cameraTask.current.then(releaseCamera);
    };
  }, [facing, paused, cameraMode, repeatAfterAbsenceMs, fastPriceScan, viewportWidth]);

  async function toggleTorch() {
    const track = activeTrack.current;
    if (!track || changingTorch.current) return;
    changingTorch.current = true;
    setTorchError(false);
    try {
      const next = !torchOn;
      const constraints = track.getConstraints();
      const advanced = (constraints.advanced ?? [])
        .map(({ torch: _torch, ...setting }: TorchConstraint) => setting)
        .filter((setting) => Object.keys(setting).length > 0);
      await track.applyConstraints({
        ...constraints,
        advanced: [...advanced, { torch: next } as MediaTrackConstraintSet],
      });
      if (activeTrack.current === track) {
        const settings = track.getSettings() as MediaTrackSettings & { torch?: boolean };
        setTorchOn(settings.torch ?? next);
      }
    } catch {
      if (activeTrack.current === track) setTorchError(true);
    } finally {
      changingTorch.current = false;
    }
  }

  useEffect(() => {
    manualRequest.current++;
    setSearching(false);
    setManualResults([]);
    setManualStatus("");
    return () => { manualRequest.current++; };
  }, [manualSearchScope]);

  function resetManualSearch() {
    manualRequest.current++;
    setSearching(false);
    setManualResults([]);
    setManualStatus("");
  }

  function acceptManualProduct(product: ManualProductMatch) {
    resetManualSearch();
    if (product.barcode) lastCode.current = product.barcode;
    signalRead();
    if (onManualProduct) onManualProduct(product);
    else onDetect(product.barcode);
    if (continuous) setManual("");
  }

  async function searchCatalog(query: string): Promise<ManualProductMatch[]> {
    const terms = productSearchTerms(query);
    const catalog = (await getCatalogSearchIndex()).findProducts(query, searchLimit + 1);
    const matches = new Map<string, ManualProductMatch>();
    for (const entry of catalog) {
      matches.set(entry.barcode, {
        barcode: entry.barcode, name: entry.name,
        detail: [entry.brand, entry.presentation].filter(Boolean).join(" · "),
      });
    }
    if (user) {
      for (const lot of useVigiaStore.getState().products) {
        if ((!isAdmin && lot.userId !== user.id) || !lot.barcode || matches.has(lot.barcode) ||
            !matchesProductSearch(terms, lot.barcode, lot.name, lot.brand)) continue;
        matches.set(lot.barcode, {
          barcode: lot.barcode, name: lot.name,
          detail: [lot.brand, lot.presentation].filter(Boolean).join(" · "),
        });
      }
    }
    const found = [...matches.values()];
    const exact = found.filter((product) => productSearchTerms(product.barcode).code === terms.code);
    return (!terms.suffix && exact.length ? exact : found).slice(0, searchLimit + 1);
  }

  async function submitManual(query: string) {
    const terms = productSearchTerms(query);
    if (!terms.term) return;
    const request = ++manualRequest.current;
    setManualResults([]);
    setManualStatus("");
    setSearching(true);
    capturePausedRef.current = true;
    try {
      const results = findManualProducts
        ? findManualProducts(query, searchLimit + 1)
        : await searchCatalog(query);
      if (manualRequest.current !== request) return;
      if (results.length === 1) acceptManualProduct(results[0]);
      else if (results.length > 1) setManualResults(results);
      else if (!recount && /^\d{6,14}$/.test(terms.code)) {
        // Only a complete numeric barcode can go to the external exact lookup.
        acceptManualProduct({ barcode: terms.code, name: "" });
      } else {
        setManualStatus(recount ? "No encontré coincidencias en este recuento." : "No encontré coincidencias en el catálogo.");
      }
    } catch {
      if (manualRequest.current === request) {
        if (!recount && /^\d{6,14}$/.test(terms.code)) acceptManualProduct({ barcode: terms.code, name: "" });
        else setManualStatus("No pude consultar el catálogo. Probá de nuevo.");
      }
    } finally {
      if (manualRequest.current === request) setSearching(false);
    }
  }

  const cameraStatus = running && (
    <span className="rounded-full bg-ok px-2 py-0.5 text-[11px] font-medium text-ok-fg">
      {capturePaused || manualPaused ? "Lectura en pausa" : "Cámara lista"}
    </span>
  );

  return (
    <div className={cn("flex flex-col", compact ? "gap-2" : "gap-4")}>
      <div
        ref={viewport}
        className="relative mx-auto w-full max-w-[340px] overflow-hidden rounded-xl bg-foreground"
        style={{ height: BARCODE_VIEW_HEIGHT }}
      >
        {/* Clip the native-ratio video instead of stretching it. The visible
            strip and the decoder sample the same center of the image. */}
        <div className="absolute inset-x-0 top-1/2 -translate-y-1/2">
          <div id={hostId} className="w-full [&_video]:h-auto" />
        </div>
        <div className="pointer-events-none absolute inset-0">
          <div className="relative size-full">
            {running && !capturePaused && !manualPaused && (
              <span aria-hidden="true" className="absolute inset-x-3 inset-y-2 overflow-hidden">
                <span className="vigia-price-scan-line absolute inset-x-0 top-0 h-px bg-primary-foreground shadow-[0_0_12px_currentColor] motion-reduce:hidden" />
              </span>
            )}
            <div ref={scanFrame} aria-hidden="true" className="absolute inset-0 rounded-lg border-2 border-primary bg-primary/10 opacity-0" />
            <span className="absolute left-0 top-0 size-6 rounded-tl-md border-l-2 border-t-2 border-primary-foreground" />
            <span className="absolute right-0 top-0 size-6 rounded-tr-md border-r-2 border-t-2 border-primary-foreground" />
            <span className="absolute bottom-0 left-0 size-6 rounded-bl-md border-b-2 border-l-2 border-primary-foreground" />
            <span className="absolute bottom-0 right-0 size-6 rounded-br-md border-b-2 border-r-2 border-primary-foreground" />
          </div>
        </div>
      </div>

      {readout}

      {cameraError ? (
        <p className={cn("rounded-md bg-warn-soft px-3 py-2 text-warn", compact ? "text-xs" : "text-sm")}>{cameraError}</p>
      ) : !compact && (
        <div className="flex flex-wrap items-start justify-between gap-2">
          <p className="text-sm text-muted-foreground">
            {batch
              ? "Apuntá a cada código de barras, uno tras otro."
              : "Apuntá al código de barras. La lectura se pausa al reconocerlo."}
          </p>
          {cameraStatus}
        </div>
      )}

      <div className={cn("flex flex-wrap items-center justify-between rounded-lg bg-card shadow-[var(--shadow-border)]",
        compact ? "gap-x-2 px-2" : "gap-3 px-3 py-2")}>
        {compact && !cameraError && cameraStatus}
        {!recount && showBatchToggle && (
          <div className="flex items-center gap-2">
            <Switch
              id="batch"
              aria-label={compact ? "Escanear varios seguidos" : undefined}
              checked={batch}
              onCheckedChange={onContinuousChange ?? setLocalBatch}
            />
            <Label htmlFor="batch">{compact ? "Continuo" : "Escanear varios seguidos"}</Label>
          </div>
        )}
        <div className="ml-auto flex gap-1">
          {running && torchAvailable && (
            <Button type="button" variant="ghost" size="icon" aria-label="Linterna"
              aria-pressed={torchOn} onClick={() => void toggleTorch()}>
              <Flashlight className="size-4" />
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Cambiar cámara"
            onClick={() => setFacing((f) => (f === "environment" ? "user" : "environment"))}
          >
            <SwitchCamera className="size-4" />
          </Button>
        </div>
      </div>

      {torchError && <p role="status" className="text-xs text-warn">La linterna no respondió. Podés intentar otra vez.</p>}

      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void submitManual(manual);
        }}
      >
        <div className="relative min-w-0 flex-1">
          <Keyboard className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="pl-10"
            inputMode="search"
            placeholder={compact ? "Nombre, código o últimos 4" : "Nombre o código"}
            value={manual}
            onChange={(e) => {
              resetManualSearch();
              setManual(e.target.value);
            }}
            aria-label="Buscar producto por nombre o código"
          />
        </div>
        <Button data-own-feedback type="submit" variant="secondary" disabled={searching || paused}>
          Buscar
        </Button>
      </form>

      {!compact && <p className="text-xs text-muted-foreground">Usá el nombre, el código completo o los últimos 4 dígitos.</p>}
      {(searching || manualStatus) && <p role="status" className="text-sm text-muted-foreground">
        {searching ? "Buscando productos…" : manualStatus}
      </p>}
      {manualResults.length > 0 && (
        <section aria-label="Coincidencias de productos" className="grid gap-2 rounded-lg border border-border bg-card p-3">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm font-medium">Elegí el producto</p>
            <Button variant="ghost" type="button" size="sm" onClick={resetManualSearch}>Cerrar</Button>
          </div>
          <ul className="max-h-72 space-y-2 overflow-y-auto">
            {manualResults.slice(0, searchLimit).map((product) => (
              <li key={product.id ?? product.barcode}>
                <Button type="button" variant="outline" className="h-auto min-h-11 w-full justify-start whitespace-normal px-3 py-2 text-left"
                  onClick={() => acceptManualProduct(product)}>
                  <span className="min-w-0 break-words">
                    <span className="block font-medium">{product.name || product.barcode}</span>
                    <span className="block text-xs text-muted-foreground">
                      {[product.barcode || "Sin código", product.detail].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                </Button>
              </li>
            ))}
          </ul>
          {manualResults.length > searchLimit && <p className="text-xs text-muted-foreground">Escribí más del nombre o del código para ver coincidencias más precisas.</p>}
        </section>
      )}

      {!recount && showSamples && (
        <div>
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Probar con un código conocido
          </p>
          <div className="flex flex-wrap gap-2">
            {SAMPLE_BARCODES.map((s) => (
              <button
                data-own-feedback
                key={s.code}
                type="button"
                onClick={() => acceptManualProduct({ barcode: s.code, name: s.label })}
                className={cn(
                  "inline-flex h-10 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-sm",
                )}
              >
                <ScanBarcode className="size-3.5" />
                {s.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

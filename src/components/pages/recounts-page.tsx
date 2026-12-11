import { playInterfaceSound } from "@/lib/vigia/interface-sound";
import { useEffect, useRef, useState } from "react";
import {
  Camera,
  Upload,
  Plus,
  Share2,
  ArrowLeft,
  ClipboardList,
  Trash2,
  ScanBarcode,
} from "lucide-react";
import { toast } from "sonner";
import { DocumentCamera } from "@/components/document-camera";
import { Scanner, type ManualProductMatch } from "@/components/scanner";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import {
  listCloudRecounts,
  openCloudRecount,
  saveCloudRecount,
  importCloudRecount,
  deleteCloudRecount,
  summarizeRecount,
  type RecountSummary,
} from "@/lib/data/recounts-supabase";
import { reconcileRecountCatalog } from "@/lib/vigia/recount-catalog";
import { RecountCounter } from "@/components/recount-counter";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useSidebarStore } from "@/lib/vigia/sidebar";
import { useSupabaseAuth } from "@/lib/auth/supabase-auth";
import { supabase } from "@/lib/supabase";
import { matchesProductSearch, productSearchTerms } from "@/lib/vigia/search-index";
import { getDb } from "@/lib/vigia/db";
import {
  quantity,
  compareRecount,
  mergeRecountReread,
  type Recount,
  type RecountItem,
} from "@/lib/vigia/recounts";

export function RecountsPage() {
  const { user, loading } = useSupabaseAuth();
  if (loading) return <p className="p-6">Cargando…</p>;
  if (!user) return <p className="p-6">Iniciá sesión para ver tus recuentos.</p>;
  return <RecountsWorkspace key={user.id} userId={user.id} />;
}
const today = () => new Date().toLocaleDateString("en-CA");
const newItem = (): RecountItem => ({
  id: crypto.randomUUID(),
  name: "",
  code: "",
  category: "Documento",
  system: "",
  physical: "",
  raw: "",
  candidates: [],
});
export function RecountsWorkspace({ userId }: { userId: string }) {
  const openMenu = useSidebarStore((s) => s.setOpen);
  const [history, setHistory] = useState<RecountSummary[]>([]),
    [doc, setDoc] = useState<Recount | null>(null);
  const current = useRef<Recount | null>(null),
    writeQueue = useRef(Promise.resolve());
  const pending = useRef<Recount | null>(null);
  const writing = useRef(false);
  const resumeKey = `vigia-recuento-abierto:${userId}`;
  const [busy, setBusy] = useState(""),
    [search, setSearch] = useState(""),
    [saved, setSaved] = useState("");
  const [readyShare, setReadyShare] = useState<{ files: File[]; pdf: File | null; text: string; needsSizeCheck: boolean } | null>(null),
    [sources, setSources] = useState(false);
  const [documentCamera, setDocumentCamera] = useState(false);
  const [useVision, setUseVision] = useState(false);
  const upload = useRef<HTMLInputElement>(null);
  const scanController = useRef<AbortController | null>(null);
  const mounted = useRef(true),
    lock = useRef(false);
  const storage = useRef<"cloud" | "legacy" | null>(null);
  const versions = useRef(new Map<string, string>());
  const syncedPhotos = useRef<{ id: string; photos: string[] } | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [localOnly, setLocalOnly] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [scanCode, setScanCode] = useState(false);
  const scannerButton = useRef<HTMLButtonElement | null>(null);
  const scannedProduct = useRef<HTMLElement | null>(null);
  const focusScannedProduct = useRef(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<{ id: string; title: string } | null>(null);
  const [saveError, setSaveError] = useState(false);

  async function loadDocument(id: string) {
    return storage.current === "cloud" ? openCloudRecount(id, userId) : getDb().recounts.get(id);
  }
  function selectDocument(next: Recount) {
    current.current = next;
    sessionStorage.setItem(resumeKey, next.id);
    if (storage.current === "cloud") {
      versions.current.set(next.id, next.updatedAt);
      syncedPhotos.current = { id: next.id, photos: next.images };
    }
    setDoc(next);
    setSearch("");
    setSelectedId(null);
    setSources(false);
    setReadyShare(null);
    setSaveError(false);
  }
  useEffect(() => {
    mounted.current = true;
    let active = true;
    setLoaded(false);
    setLoadError(false);
    void (async () => {
      try {
        let remote = await listCloudRecounts(userId);
        if (!active) return;
        const local = await getDb().recounts.where("userId").equals(userId).toArray();
        if (remote !== null) {
          storage.current = "cloud";
          for (const old of local) {
            if (!active) return;
            try {
              await importCloudRecount(old);
              await getDb().recounts.delete(old.id);
            } catch {
              if (active)
                toast.error(
                  "Quedó un recuento local pendiente de transferir. Se reintentará al volver a abrir.",
                );
            }
          }
          if (local.length) remote = (await listCloudRecounts(userId)) ?? remote;
        } else {
          storage.current = "legacy";
        }
        if (!active) return;
        setLocalOnly(storage.current === "legacy");
        const entries =
          remote ??
          local.map(summarizeRecount).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        setHistory(entries);
        const resumed = entries.find((row) => row.id === sessionStorage.getItem(resumeKey));
        if (resumed && !current.current) {
          const next = await loadDocument(resumed.id);
          if (active && next) selectDocument(next);
        }
      } catch {
        if (active) setLoadError(true);
      } finally {
        if (active) setLoaded(true);
      }
    })();
    return () => {
      active = false;
      mounted.current = false;
      scanController.current?.abort();
    };
  }, [userId, resumeKey, loadAttempt]);
  function persist(next: Recount) {
    next = { ...next, updatedAt: new Date().toISOString() };
    current.current = next;
    setDoc(next);
    setReadyShare(null);
    setSaved("Guardando…");
    setSaveError(false);
    setHistory((old) => [summarizeRecount(next), ...old.filter((d) => d.id !== next.id)]);
    sessionStorage.setItem(resumeKey, next.id);
    pending.current = next;
    if (writing.current) return;
    writing.current = true;
    writeQueue.current = (async () => {
      try {
        while (pending.current) {
          const latest = pending.current;
          pending.current = null;
          if (storage.current === "cloud") {
            const last = syncedPhotos.current;
            const sendPhotos = last?.id !== latest.id || last.photos !== latest.images;
            versions.current.set(
              latest.id,
              await saveCloudRecount(latest, versions.current.get(latest.id), sendPhotos),
            );
            syncedPhotos.current = { id: latest.id, photos: latest.images };
          } else await getDb().recounts.put(latest);
        }
        if (mounted.current)
          setSaved(
            storage.current === "cloud" ? "Guardado en Supabase" : "Guardado en este dispositivo",
          );
      } catch (error) {
        if (mounted.current) {
          setSaveError(true);
          setSaved("No se pudo guardar");
          toast.error(
            error instanceof Error
              ? error.message
              : "No se pudo guardar. Revisá tu conexión y reintentá.",
          );
        }
      } finally {
        writing.current = false;
      }
    })();
  }

  async function openRecount(id: string) {
    if (lock.current) return;
    lock.current = true;
    setBusy("Abriendo recuento…");
    try {
      await writeQueue.current;
      const next = await loadDocument(id);
      if (next && mounted.current) selectDocument(next);
      else if (!next) {
        setHistory((old) => old.filter((row) => row.id !== id));
        toast.info("Este recuento ya no está disponible.");
      }
    } catch {
      toast.error("No se pudo abrir el recuento. Revisá tu conexión.");
    } finally {
      lock.current = false;
      if (mounted.current) setBusy("");
    }
  }
  function closeRecount() {
    current.current = null;
    syncedPhotos.current = null;
    setDoc(null);
    setReadyShare(null);
    setSelectedId(null);
    sessionStorage.removeItem(resumeKey);
  }
  async function removeRecount() {
    const target = confirmDelete;
    if (!target || lock.current) return;
    lock.current = true;
    setBusy("Borrando recuento…");
    setConfirmDelete(null);
    try {
      await writeQueue.current;
      pending.current = null;
      if (storage.current === "cloud") await deleteCloudRecount(target.id, userId);
      await getDb().recounts.delete(target.id);
      versions.current.delete(target.id);
      setHistory((old) => old.filter((row) => row.id !== target.id));
      if (current.current?.id === target.id) closeRecount();
      void playInterfaceSound("removed");
      toast.success("Recuento borrado.");
    } catch {
      toast.error("No se pudo borrar. Reintentá cuando tengas conexión.");
    } finally {
      lock.current = false;
      if (mounted.current) setBusy("");
    }
  }
  function openProductScanner(button: HTMLButtonElement) {
    scannerButton.current = button;
    focusScannedProduct.current = false;
    setScanCode(true);
  }
  function findRecountProducts(query: string, limit: number): ManualProductMatch[] {
    const terms = productSearchTerms(query);
    return (current.current?.items ?? [])
      .filter((item) => matchesProductSearch(terms, item.code, item.name))
      .slice(0, limit)
      .map((item) => ({
        id: item.id, barcode: item.code, name: item.name,
        detail: item.sourcePage === undefined ? undefined : `Página ${item.sourcePage + 1}`,
      }));
  }

  function selectRecountProduct(product: ManualProductMatch) {
    if (!product.id) return;
    setScanCode(false);
    focusScannedProduct.current = true;
    setSelectedId(product.id);
    setSearch("");
  }

  function matchScannedCode(code: string) {
    const rows = current.current?.items ?? [];
    const normalize = (value: string) => value.trim().toUpperCase().replace(/\s/g, "");
    const exact = rows.filter((item) => normalize(item.code) === normalize(code));
    const numeric = /^\d+$/.test(code)
      ? rows.filter(
          (item) =>
            /^\d+$/.test(item.code) && item.code.replace(/^0+/, "") === code.replace(/^0+/, ""),
        )
      : [];
    const matches = exact.length ? exact : numeric;
    setScanCode(false);
    if (matches.length === 1) {
      focusScannedProduct.current = true;
      setSelectedId(matches[0].id);
      setSearch("");
    } else if (matches.length > 1) {
      setSelectedId(null);
      setSearch(matches[0].code);
      toast.info("El código aparece varias veces en la hoja.");
    } else toast.info("Este código no aparece en el recuento abierto.");
  }
  function updateItem(id: string, patch: Partial<RecountItem>) {
    const d = current.current;
    if (d) persist({ ...d, items: d.items.map((i) => (i.id === id ? { ...i, ...patch } : i)) });
  }
  function start() {
    const d: Recount = {
      id: crypto.randomUUID(),
      userId,
      title: "Recuento diario",
      date: today(),
      updatedAt: new Date().toISOString(),
      reviewed: false,
      items: [],
      images: [],
      rawText: "",
    };
    persist(d);
    setSearch("");
  }
  async function scan(files: FileList | File[] | null, reread = false) {
    const original = current.current;
    if (!original || lock.current || (!reread && !files?.length)) return;
    if ((files?.length ?? 0) > 5) {
      toast.error("Agregá hasta cinco fotografías a la vez.");
      return;
    }
    lock.current = true;
    const controller = new AbortController();
    scanController.current = controller;
    setBusy("Preparando fotografías…");
    try {
      const { prepareRecountPhoto, readRecountPhotos } = await import("@/lib/vigia/recount-ocr");
      let catalog = await getDb()
        .catalog.toArray()
        .catch(() => []);
      if (!catalog.length) {
        try {
          const response = await fetch("/catalogo-precios.json");
          if (response.ok) catalog = (await response.json()).items;
        } catch {
          /* keep names from document */
        }
      }
      const images = reread ? original.images : [];
      const failedFiles: string[] = [];
      if (!reread) {
        for (const file of Array.from(files ?? [])) {
          controller.signal.throwIfAborted();
          try {
            images.push(await prepareRecountPhoto(file));
          } catch (cause) {
            failedFiles.push(
              `${file.name} · ${cause instanceof Error ? cause.message : "No se pudo abrir la foto."}`,
            );
          }
        }
      }
      if (failedFiles.length)
        toast.error(failedFiles[0], { description: failedFiles.slice(1).join("\n") || undefined });
      if (!images.length) return;
      let scanned = 0;
      let pendingAmounts = 0;
      const onlineProviders = new Set<string>();
      const unreadPages: number[] = [];
      const recovered: { index: number; items: RecountItem[] }[] = [];
      const recoveredText: string[] = [];
      const sessionResult = useVision ? await supabase?.auth.getSession().catch(() => null) : null;
      const session = sessionResult?.data.session;
      const reader = session ? await import("@/lib/vigia/recount-vision-api") : null;
      await readRecountPhotos(
        images,
        (message) => {
          if (mounted.current) setBusy(message);
        },
        async (page, index) => {
          if (!mounted.current) return;
          page.onlineProviders?.forEach((provider) => onlineProviders.add(provider));
          const items = reconcileRecountCatalog(page.items, catalog);
          scanned += items.length;
          pendingAmounts += items.filter((item) => quantity(item.system) === null).length;
          if (page.failed || !items.length) unreadPages.push(index + 1);
          if (reread) {
            recovered.push({ index, items });
            recoveredText.push(page.text);
            return;
          }
          const latest = current.current ?? original;
          persist({
            ...latest,
            reviewed: false,
            items: [
              ...latest.items,
              ...items.map((item) => ({ ...item, sourcePage: latest.images.length })),
            ],
            images: [...latest.images, images[index]],
            rawText: [latest.rawText, page.text].filter(Boolean).join("\n\n"),
          });
          await writeQueue.current;
        },
        controller.signal,
        reader && session
          ? (photo) =>
              reader.readRecountVisionFn({
                data: { photo, accessToken: session.access_token },
                signal: controller.signal,
              })
          : undefined,
      );
      if (!mounted.current) return;
      if (reread && scanned) {
        const { items, ambiguous } = mergeRecountReread(original.items, recovered);
        const text = recoveredText.filter(Boolean).join("\n\n");
        persist({
          ...original,
          reviewed: false,
          items,
          rawText: unreadPages.length ? original.rawText || text : text || original.rawText,
        });
        if (ambiguous) {
          toast.warning("Hay filas que requieren revisión.", {
            description: `Se conservaron tus conteos. Compará ${ambiguous === 1 ? "una fila" : `${ambiguous} filas`} con las fotos guardadas.`,
          });
        }
      }
      if (unreadPages.length) {
        toast.warning(
          `No se reconocieron filas en ${unreadPages.length === 1 ? "la página" : "las páginas"} ${unreadPages.join(", ")}.`,
          {
            description: "Podés volver a leer las fotos guardadas o tomar otra foto.",
          },
        );
      }
      if (scanned) {
        const online = !useVision ? "" : onlineProviders.size
          ? `Lectura en línea: ${[...onlineProviders].join(" y ")}.`
          : "La lectura en línea no estuvo disponible.";
        const pending = pendingAmounts ? `${pendingAmounts} cantidades de sistema requieren revisión.` : "";
        toast.info(`${scanned} ítems reconocidos.`, {
          description: [online, pending].filter(Boolean).join(" ") || undefined,
        });
      }
    } catch {
      if (!controller.signal.aborted)
        toast.error(
          "La lectura se interrumpió. Las páginas que ya se guardaron siguen en el recuento.",
        );
    } finally {
      lock.current = false;
      if (mounted.current) setBusy("");
      scanController.current = null;
      if (upload.current) upload.current.value = "";
    }
  }
  async function prepareShare() {
    if (!doc || lock.current) return;
    lock.current = true;
    setBusy("Preparando imagen del conteo…");
    try {
      const { makeRecountDocument, makeRecountImages, makeRecountShareCaption } = await import("@/lib/vigia/recount-share");
      const files = await makeRecountImages(doc);
      if (!mounted.current || current.current !== doc) return;
      const caption = makeRecountShareCaption(doc.items);
      setReadyShare({ files, pdf: null, ...caption });
      setBusy("Preparando PDF en alta calidad…");
      const pdf = await makeRecountDocument(files, doc.date).catch(() => null);
      if (mounted.current && current.current === doc) {
        setReadyShare({ files, pdf, ...caption });
        if (pdf) toast.success("Recuento listo para compartir.");
        else toast.warning("Las imágenes están listas. No se pudo crear el PDF.");
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "No se pudo preparar el reporte.");
    } finally {
      lock.current = false;
      if (mounted.current) setBusy("");
    }
  }
  async function sendFiles(asDocument = false) {
    if (!readyShare || (asDocument && !readyShare.pdf)) return;
    try {
      const { pdf, text } = readyShare;
      const files = asDocument && pdf ? [pdf] : readyShare.files;
      const payload = text ? { files, text } : { files };
      if (navigator.canShare?.(payload)) {
        await navigator.share(payload);
      } else if (navigator.canShare?.({ files })) {
        await navigator.share({ files });
      } else {
        let file = files[0];
        if (files.length > 1) {
          const { zipSync } = await import("fflate");
          const entries = await Promise.all(files.map(async (page) =>
            [page.name, new Uint8Array(await page.arrayBuffer())] as const
          ));
          const archive = zipSync(Object.fromEntries(entries), { level: 0 });
          const name = file.name.replace(/-1\.png$/, ".zip");
          file = new File([new Uint8Array(archive)], name, { type: "application/zip" });
        }
        const url = URL.createObjectURL(file);
        const link = document.createElement("a");
        link.href = url;
        link.download = file.name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
        toast.success("Reporte descargado.");
      }
    } catch (e) {
      if (!(e instanceof Error && e.name === "AbortError"))
        toast.error("No se pudo compartir el reporte.");
    }
  }
  async function copyShortages() {
    if (!readyShare?.text) return;
    try {
      await navigator.clipboard.writeText(readyShare.text);
      toast.success("Faltantes copiados.");
    } catch {
      toast.info("Seleccioná y copiá el texto de faltantes.");
    }
  }
  const measured = doc?.items.filter((i) => quantity(i.physical) !== null).length ?? 0;
  const searchTerms = productSearchTerms(search);
  const visible =
    doc?.items.filter((i) =>
      selectedId
        ? i.id === selectedId
        : matchesProductSearch(searchTerms, i.code, i.name, "", true),
    ) ?? [];
  const suggestedCount = doc?.items.filter(
    (item) => !item.physical.trim() && quantity(item.suggestedPhysical ?? "") !== null,
  ).length ?? 0;
  const canConfirm = Boolean(doc?.items.length) && doc!.items.every((i) => i.name.trim());
  return (
    <main className="pb-28">
      <PageHeader
        title="Recuentos"
        eyebrow="Inventario diario"
        description="De la hoja impresa al conteo físico."
        onMenuClick={() => openMenu(true)}
      />
      <div className="mx-auto max-w-3xl space-y-4 px-4">
            <Dialog open={Boolean(confirmDelete)} onOpenChange={(open) => { if (!open) setConfirmDelete(null); }}>
              <DialogContent>
                <DialogTitle>¿Borrar todo el recuento?</DialogTitle>
                <DialogDescription>
                  Se eliminarán los ítems, los conteos y las fotos de «{confirmDelete?.title}».
                </DialogDescription>
                <div className="flex flex-wrap justify-end gap-2">
                  <Button variant="outline" data-ui-sound="close" onClick={() => setConfirmDelete(null)}>
                    Cancelar
                  </Button>
                  <Button variant="destructive" data-own-feedback onClick={() => void removeRecount()}>
                    Borrar recuento
                  </Button>
                </div>
              </DialogContent>
            </Dialog>
        {!doc ? (
          <>
            <Button
              className="w-full min-h-12 gap-2"
              onClick={start}
              disabled={!loaded || loadError || !!busy}
            >
              <Plus className="size-4" />
              Nuevo recuento
            </Button>
            <p className="text-sm text-muted-foreground">
              {localOnly
                ? "Supabase aún no está disponible para recuentos. El historial permanece en este dispositivo."
                : "Tus recuentos se guardan en Supabase para abrirlos con tu cuenta."}
            </p>
            {!loaded && <p role="status">Cargando recuentos…</p>}
            {loadError && (
              <Button variant="outline" onClick={() => setLoadAttempt((n) => n + 1)}>
                Reintentar conexión
              </Button>
            )}
            {loaded && !loadError && history.length === 0 ? (
              <div className="neu-panel rounded-2xl p-8 text-center">
                <ClipboardList className="mx-auto mb-3 size-9 text-primary" />
                <h2 className="font-semibold">Tu primer recuento</h2>
                <p className="mt-2 text-sm text-muted-foreground">
                  Creá uno para escanear la hoja de hoy.
                </p>
              </div>
            ) : (
              history.map((d) => (
                <div key={d.id} className="neu-panel flex items-center gap-1 rounded-xl pr-2">
                  <button
                    type="button"
                    className="min-w-0 flex-1 rounded-xl p-4 text-left"
                    disabled={!!busy}
                    onClick={() => void openRecount(d.id)}
                  >
                    <span className="block font-semibold">{d.title}</span>
                    <span className="text-sm text-muted-foreground">
                      {d.date} · {d.measuredCount}/{d.itemCount} contados ·{" "}
                      {d.reviewed ? "En conteo" : "Por revisar"}
                    </span>
                  </button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-11 shrink-0 text-destructive"
                    disabled={!!busy}
                    aria-label={`Borrar ${d.title} del ${d.date}`}
                    onClick={() => setConfirmDelete(d)}
                  >
                    <Trash2 className="size-4" aria-hidden="true" />
                  </Button>
                </div>
              ))
            )}
          </>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button
                type="button"
                variant="ghost"
                disabled={!!busy || saveError}
                onClick={closeRecount}
              >
                <ArrowLeft className="mr-2 size-4" />
                Mis recuentos
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="text-destructive"
                disabled={!!busy}
                data-ui-sound="open" onClick={() => setConfirmDelete(doc)}
              >
                <Trash2 className="mr-2 size-4" />
                Borrar recuento
              </Button>
            </div>
            {doc.reviewed && doc.items.length > 0 && (
              <button
                type="button"
                disabled={!!busy}
                onClick={(event) => openProductScanner(event.currentTarget)}
                className="neu-control no-print fixed bottom-6 right-6 z-30 flex size-14 items-center justify-center rounded-full bg-primary text-primary-foreground transition-transform active:scale-95 disabled:opacity-50"
                aria-label="Escanear producto del recuento"
              >
                <ScanBarcode className="size-6" />
              </button>
            )}
            <Dialog open={scanCode} onOpenChange={setScanCode}>
              <DialogContent
                className="max-h-[90dvh] overflow-auto sm:max-w-md"
                onCloseAutoFocus={(event) => {
                  event.preventDefault();
                  const target = focusScannedProduct.current ? scannedProduct.current : null;
                  if (target) {
                    target.focus({ preventScroll: true });
                    target.scrollIntoView({ block: "start" });
                  } else {
                    scannerButton.current?.focus({ preventScroll: true });
                  }
                }}
              >
                <DialogTitle>Escanear artículo del recuento</DialogTitle>
                <DialogDescription>
                  Apuntá al código de barras del producto para abrir su conteo.
                </DialogDescription>
                <Scanner onDetect={matchScannedCode} recount
                  findManualProducts={findRecountProducts} onManualProduct={selectRecountProduct} />
              </DialogContent>
            </Dialog>
            <fieldset disabled={!!busy} className="space-y-4 disabled:opacity-70">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-sm font-medium">
                  Nombre
                  <Input
                    value={doc.title}
                    maxLength={60}
                    onChange={(e) => persist({ ...doc, title: e.target.value })}
                  />
                </label>
                <label className="text-sm font-medium">
                  Fecha
                  <Input
                    type="date"
                    value={doc.date}
                    onChange={(e) => persist({ ...doc, date: e.target.value })}
                  />
                </label>
              </div>
              {!doc.reviewed && (
                <div className="neu-panel rounded-2xl p-4 space-y-3">
                  <h2 className="font-semibold">Escanear documento</h2>
                  <p className="text-sm text-muted-foreground">
                    PaddleOCR lee las páginas en tu dispositivo. La primera lectura descarga el motor y los modelos.
                  </p>
                  <label className="flex items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="mt-1 accent-primary"
                      checked={useVision}
                      onChange={(event) => setUseVision(event.target.checked)}
                    />
                    <span>
                      <span className="font-medium">Segunda lectura con IA en línea</span>
                      <span className="block text-xs text-muted-foreground">
                        Envía la página a Gemini y a Llama 3.2 Vision cuando está disponible para comparar filas y cantidades.
                      </span>
                    </span>
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <Button className="gap-2" onClick={() => setDocumentCamera(true)}>
                      <Camera className="size-4" />
                      Escanear documento
                    </Button>
                    <Button
                      variant="outline"
                      className="gap-2"
                      onClick={() => upload.current?.click()}
                    >
                      <Upload className="size-4" />
                      Subir fotos
                    </Button>
                  </div>
                  {documentCamera && <DocumentCamera
                    onClose={() => setDocumentCamera(false)}
                    onCapture={file => { setDocumentCamera(false); void scan([file]); }}
                    onChooseFile={() => { setDocumentCamera(false); upload.current?.click(); }}
                  />}
                  <input
                    ref={upload}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    multiple
                    className="hidden"
                    onChange={(e) => void scan(e.target.files)}
                  />
                </div>
              )}
              {!doc.reviewed && doc.images.length > 0 && (
                <Button
                  type="button"
                  variant="outline"
                  className="w-full"
                  onClick={() => void scan(null, true)}
                >
                  Volver a leer fotos guardadas
                </Button>
              )}
              {(doc.images.length > 0 || doc.rawText) && (
                <div className="rounded-xl border p-3">
                  <button
                    type="button"
                    className="text-sm font-medium text-primary"
                    onClick={() => setSources(!sources)}
                  >
                    {sources ? "Ocultar" : "Ver"} documento original y texto reconocido
                  </button>
                  {sources && (
                    <div className="mt-3 space-y-3">
                      {doc.images.map((src, i) => (
                        <a key={i} href={src} target="_blank" rel="noreferrer">
                          <img
                            src={src}
                            alt={`Hoja escaneada ${i + 1}`}
                            className="mb-2 max-h-80 w-full rounded-lg border object-contain"
                          />
                        </a>
                      ))}
                      <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-lg bg-muted p-3 text-xs">
                        {doc.rawText}
                      </pre>
                    </div>
                  )}
                </div>
              )}
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-semibold">
                  {doc.reviewed ? "Ingresar físico" : "Revisar lectura"}
                </h2>
                <span className="text-sm text-muted-foreground">
                  {measured}/{doc.items.length} contados
                </span>
              </div>
              {doc.reviewed && (
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11 w-full gap-2"
                  onClick={(event) => openProductScanner(event.currentTarget)}
                >
                  <ScanBarcode className="size-5" />
                  Escanear artículo
                </Button>
              )}
              {selectedId && (
                <Button type="button" variant="ghost" onClick={() => setSelectedId(null)}>
                  Ver todos los ítems
                </Button>
              )}
              <Input
                placeholder="Nombre, código o últimos 4"
                aria-label="Buscar en el recuento"
                value={search}
                onChange={(e) => {
                  setSelectedId(null);
                  setSearch(e.target.value);
                }}
              />
              {doc.reviewed && (
                <p className="text-sm text-muted-foreground">
                  Las existencias del sistema vienen de tu hoja. Ingresá solo lo que contaste; cero
                  también es un conteo.
                </p>
              )}
              {suggestedCount > 0 && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={!!busy}
                  onClick={() => {
                    const latest = current.current;
                    if (!latest) return;
                    persist({
                      ...latest,
                      items: latest.items.map((item) =>
                        !item.physical.trim() && quantity(item.suggestedPhysical ?? "") !== null
                          ? { ...item, physical: item.suggestedPhysical! }
                          : item,
                      ),
                    });
                  }}
                >
                  {suggestedCount === 1 ? "Usar conteo leído" : `Usar ${suggestedCount} conteos leídos`}
                </Button>
              )}
              {visible.map((item) => {
                const result = compareRecount(item);
                return (
                  <section
                    key={item.id}
                    ref={item.id === selectedId ? scannedProduct : undefined}
                    tabIndex={item.id === selectedId ? -1 : undefined}
                    className="scroll-mt-4 neu-panel rounded-2xl p-4 space-y-3"
                  >
                    {!doc.reviewed ? (
                      <>
                        <div className="flex gap-2">
                          <label className="min-w-0 flex-1 text-xs">
                            Producto
                            <Input
                              aria-label="Producto reconocido"
                              value={item.name}
                              onChange={(e) => updateItem(item.id, { name: e.target.value })}
                            />
                          </label>
                          <Button
                            variant="ghost"
                            aria-label={`Quitar ${item.name || "fila"}`}
                            onClick={() =>
                              persist({ ...doc, items: doc.items.filter((i) => i.id !== item.id) })
                            }
                          >
                            <Trash2 className="size-4" />
                          </Button>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <label className="text-xs">
                            Código
                            <Input
                              value={item.code}
                              onChange={(e) => updateItem(item.id, { code: e.target.value })}
                            />
                          </label>
                          <label className="text-xs">
                            Apartado
                            <Input
                              value={item.category}
                              onChange={(e) => updateItem(item.id, { category: e.target.value })}
                            />
                          </label>
                        </div>
                        {item.sourcePage !== undefined && (
                          <p className="text-xs text-muted-foreground">Página {item.sourcePage + 1}</p>
                        )}
                        {item.raw && (
                          <p className="break-words rounded bg-muted p-2 text-xs text-muted-foreground">
                            Lectura: {item.raw}
                          </p>
                        )}
                      </>
                    ) : (
                      <div>
                        <h3 className="break-words font-semibold">{item.name}</h3>
                        <p className="break-all text-xs text-muted-foreground">
                          {item.code || "Sin código"} · {item.category}
                          {item.sourcePage !== undefined && ` · Página ${item.sourcePage + 1}`}
                        </p>
                      </div>
                    )}
                    <div>
                      <label className="text-sm">
                        Sistema
                        {doc.reviewed ? (
                          <p className="py-2 text-xl font-semibold tabular-nums">
                            {quantity(item.system) === null ? "Pendiente de revisión" : item.system}
                          </p>
                        ) : (
                          <Input
                            aria-label={`Sistema ${item.name}`}
                            inputMode="decimal"
                            value={item.system}
                            onChange={(e) => updateItem(item.id, { system: e.target.value })}
                          />
                        )}
                      </label>
                    </div>
                    {item.notes && (
                      <p className="break-words rounded-lg bg-muted p-2 text-xs text-muted-foreground">
                        <strong>Nota manuscrita</strong> {item.notes}
                      </p>
                    )}
                    {!item.physical.trim() && item.suggestedPhysical !== undefined && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="w-full"
                        onClick={() => updateItem(item.id, { physical: item.suggestedPhysical ?? "" })}
                      >
                        Usar {item.suggestedPhysical} como conteo físico
                      </Button>
                    )}
                    {doc.reviewed && (
                      <RecountCounter
                        name={item.name}
                        physical={item.physical}
                        onChange={(value, add) => {
                          const latest = current.current?.items.find((row) => row.id === item.id);
                          const number = quantity(value);
                          if (number === null) return;
                          const total = add
                            ? (quantity(latest?.physical ?? "") ?? 0) + number
                            : number;
                          updateItem(item.id, {
                            physical: String(Math.round(total * 1e6) / 1e6),
                          });
                        }}
                      />
                    )}
                    {!doc.reviewed && !item.system && item.stockPreview && (
                      <div className="flex items-center gap-3 rounded-lg bg-muted p-2">
                        <img
                          src={item.stockPreview}
                          alt="Recorte de Cantidad Disponible"
                          loading="lazy"
                          className="h-14 w-28 rounded border object-contain bg-white"
                        />
                        <span className="text-xs text-muted-foreground">
                          Verificá esta cantidad en la hoja.
                        </span>
                      </div>
                    )}
                    {!doc.reviewed && item.candidates.length > 0 && !item.system && (
                      <div className="flex flex-wrap gap-2">
                        <span className="w-full text-xs text-muted-foreground">
                          Números detectados: elegí el que corresponde al sistema.
                        </span>
                        {[...new Set(item.candidates)].map((n, i) => (
                          <Button
                            key={i}
                            size="sm"
                            variant="outline"
                            onClick={() => updateItem(item.id, { system: n })}
                          >
                            {n}
                          </Button>
                        ))}
                      </div>
                    )}
                    {item.physical.trim() && quantity(item.physical) === null && (
                      <p className="text-sm text-red-700 dark:text-bad">
                        Ingresá una cantidad válida.
                      </p>
                    )}
                    <p
                      className={`rounded-lg px-3 py-2 text-sm font-semibold ${result.status === "ok" ? "bg-emerald-50 text-emerald-800 dark:bg-ok-soft dark:text-ok" : result.status === "falta" ? "bg-red-50 text-red-800 dark:bg-bad-soft dark:text-bad" : result.status === "sobra" ? "bg-amber-50 text-amber-800 dark:bg-warn-soft dark:text-warn" : "bg-muted text-muted-foreground"}`}
                    >
                      {quantity(item.system) === null ? "Sistema pendiente" : result.label}
                    </p>
                  </section>
                );
              })}
              {!doc.reviewed ? (
                <>
                  <Button
                    variant="outline"
                    className="w-full"
                    onClick={() => persist({ ...doc, items: [...doc.items, newItem()] })}
                  >
                    <Plus className="mr-2 size-4" />
                    Agregar ítem
                  </Button>
                  <p className="text-sm text-muted-foreground">
                    Compará la lectura con la hoja. Corregí filas omitidas, códigos y cantidades
                    antes de empezar.
                  </p>
                  <Button
                    className="w-full min-h-12"
                    disabled={!canConfirm}
                    onClick={() => {
                      persist({ ...doc, reviewed: true });
                      setSources(false);
                    }}
                  >
                    Confirmar lectura y empezar conteo
                  </Button>
                </>
              ) : (
                <>
                  <Button
                    variant="outline"
                    className="w-full"
                    onClick={() => {
                      persist({ ...doc, reviewed: false });
                      setReadyShare(null);
                    }}
                  >
                    Revisar documento o agregar páginas
                  </Button>
                  <details className="text-sm">
                    <summary className="cursor-pointer">Tipografía de la imagen</summary>
                    <label className="mt-2 block">
                      El reporte usa Latin Modern Roman. Si preferís Bell MT, podés cargar su archivo.
                      <Input
                        className="mt-2"
                        type="file"
                        accept=".ttf,.otf,.woff,.woff2"
                        aria-label="Cargar fuente Bell MT"
                        onChange={async (event) => {
                          const file = event.target.files?.[0];
                          event.target.value = "";
                          if (!file) return;
                          try {
                            const { saveRecountFont } = await import("@/lib/vigia/recount-font");
                            await saveRecountFont(file);
                            setReadyShare(null);
                            toast.success("Fuente guardada para los recuentos de este dispositivo.");
                          } catch {
                            toast.error("No se pudo cargar esa fuente.");
                          }
                        }}
                      />
                    </label>
                  </details>
                  <Button
                    className="w-full min-h-12 gap-2"
                    disabled={
                      !measured ||
                      doc.items.some((i) => i.physical.trim() && quantity(i.physical) === null)
                    }
                    onClick={() => void prepareShare()}
                  >
                    <Share2 className="size-4" />
                    Compartir conteo
                  </Button>
                </>
              )}
            </fieldset>
            {busy && (
              <p
                role="status"
                aria-live="polite"
                className="rounded-xl bg-primary/10 p-4 text-sm font-medium"
              >
                {busy}
              </p>
            )}
            {readyShare && (
              <div className="rounded-xl border border-primary p-4">
                <p className="mb-3 text-sm">{readyShare.files.length === 1 ? "Una hoja vertical." : `${readyShare.files.length} hojas verticales.`}</p>
                {readyShare.pdf && (
                  <Button className="w-full" onClick={() => void sendFiles(true)}>
                    Enviar PDF en alta calidad
                  </Button>
                )}
                <Button variant={readyShare.pdf ? "outline" : "default"} className={readyShare.pdf ? "mt-2 w-full" : "w-full"}
                  onClick={() => void sendFiles()}>
                  {readyShare.files.length === 1 ? "Enviar imagen" : "Enviar imágenes"}
                </Button>
                {readyShare.needsSizeCheck && (
                  <p className="mt-3 text-xs text-muted-foreground">
                    * Revisá que el tamaño coincida en los cruces marcados.
                  </p>
                )}
                {readyShare.text && (
                  <div className="mt-3 space-y-2">
                    <textarea
                      aria-label="Texto de faltantes"
                      readOnly
                      value={readyShare.text}
                      rows={3}
                      className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm"
                    />
                    <Button variant="outline" size="sm" onClick={() => void copyShortages()}>
                      Copiar faltantes
                    </Button>
                  </div>
                )}
              </div>
            )}
            <p role="status" className="text-xs text-muted-foreground">
              {saved || (localOnly ? "Guardado en este dispositivo" : "Guardado en Supabase")}
            </p>
            {saveError && (
              <Button
                variant="outline"
                onClick={() => {
                  if (current.current) persist(current.current);
                }}
              >
                Reintentar guardado
              </Button>
            )}
          </>
        )}
      </div>
    </main>
  );
}

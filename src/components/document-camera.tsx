import { useCallback, useEffect, useRef, useState } from "react";
import { Crop, FileCheck2, ScanLine, RotateCw, Undo2, Upload } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import {
  documentCorners,
  projectDocument,
  validDocumentCrop,
  type Corners,
} from "@/lib/vigia/document-perspective";

const fullPage: Corners = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
];
const cornerNames = [
  "superior izquierda",
  "superior derecha",
  "inferior derecha",
  "inferior izquierda",
];
const outline = (corners: Corners) => corners.map((p) => `${p.x * 100},${p.y * 100}`).join(" ");

export function DocumentCamera({
  onClose,
  onCapture,
  onChooseFile,
}: {
  onClose: () => void;
  onCapture: (photo: File) => void;
  onChooseFile: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const preview = useRef<HTMLCanvasElement>(null);
  const [photo, setPhoto] = useState<HTMLCanvasElement | null>(null);
  const [corners, setCorners] = useState<Corners>(fullPage);
  const [detected, setDetected] = useState<Corners | null>(null);
  const [editing, setEditing] = useState(false);
  const [rotation, setRotation] = useState(0);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [auto, setAuto] = useState(true);
  const autoRef = useRef(auto);
  autoRef.current = auto;
  const captured = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const capture = useCallback((edges: Corners | null) => {
    const feed = video.current;
    if (!feed?.videoWidth || captured.current) return;
    const image = document.createElement("canvas");
    const scale = Math.min(1, 2200 / Math.max(feed.videoWidth, feed.videoHeight));
    image.width = Math.round(feed.videoWidth * scale);
    image.height = Math.round(feed.videoHeight * scale);
    const ctx = image.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(feed, 0, 0, image.width, image.height);
    captured.current = true;
    setCorners(edges ?? fullPage);
    setPhoto(image);
    setRotation(0);
    setEditing(false);
  }, []);
  useEffect(() => {
    if (photo) return;
    let closed = false;
    let stream: MediaStream | undefined;
    let timer: number | undefined;
    setReady(false);
    setError("");
    setDetected(null);
    captured.current = false;
    async function start() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 2560 },
            height: { ideal: 1920 },
          },
        });
        const feed = video.current;
        if (closed || !feed) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        feed.srcObject = stream;
        await feed.play();
        if (closed) return;
        setReady(true);
        const sample = document.createElement("canvas");
        const ctx = sample.getContext("2d", { willReadFrequently: true });
        if (!ctx) return;
        let anchor: Corners | null = null;
        let stableSince = 0;
        timer = window.setInterval(() => {
          if (document.hidden || !feed.videoWidth || captured.current) {
            anchor = null;
            return;
          }
          const scale = 220 / Math.max(feed.videoWidth, feed.videoHeight);
          sample.width = Math.round(feed.videoWidth * scale);
          sample.height = Math.round(feed.videoHeight * scale);
          ctx.drawImage(feed, 0, 0, sample.width, sample.height);
          const raw = documentCorners(ctx.getImageData(0, 0, sample.width, sample.height));
          const edges = raw?.map((p) => ({ x: p.x / sample.width, y: p.y / sample.height })) as
            Corners | undefined;
          setDetected(edges ?? null);
          if (!edges || !autoRef.current) {
            anchor = null;
            return;
          }
          const last = anchor;
          if (!last || edges.some((p, i) => Math.hypot(p.x - last[i].x, p.y - last[i].y) > 0.014)) {
            anchor = edges;
            stableSince = performance.now();
          } else if (performance.now() - stableSince >= 1200) capture(edges);
        }, 300);
      } catch {
        if (!closed) setError("Para escanear, permití el acceso a la cámara o elegí una imagen.");
      }
    }
    void start();
    return () => {
      closed = true;
      clearInterval(timer);
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, [photo, capture]);

  useEffect(() => {
    const canvas = preview.current;
    if (!canvas || !photo) return;
    const rectified = editing ? null : projectDocument(photo, corners);
    const source = rectified ?? photo;
    const turns = editing ? 0 : rotation;
    canvas.width = turns % 2 ? source.height : source.width;
    canvas.height = turns % 2 ? source.width : source.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((turns * Math.PI) / 2);
    ctx.drawImage(source, -source.width / 2, -source.height / 2);
    if (rectified) rectified.width = rectified.height = 0;
  }, [photo, corners, editing, rotation]);

  function adjust(index: number, x: number, y: number) {
    setCorners((previous) => {
      const next = [...previous] as Corners;
      next[index] = { x: Math.max(0, Math.min(1, x)), y: Math.max(0, Math.min(1, y)) };
      return validDocumentCrop(next) ? next : previous;
    });
  }
  async function save() {
    if (!preview.current || saving || editing) return;
    setSaving(true);
    try {
      const blob = await new Promise<Blob | null>((res) =>
        preview.current!.toBlob(res, "image/jpeg", 0.95),
      );
      if (!blob) throw new Error();
      if (mounted.current) onCapture(new File([blob], "pagina.jpg", { type: blob.type }));
    } catch {
      if (mounted.current) {
        setSaving(false);
        setError("No se pudo guardar la página. Probá otra vez.");
      }
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="h-dvh max-h-dvh w-full max-w-none grid-rows-[auto_minmax(0,1fr)_auto] gap-3 rounded-none p-4 sm:h-[88dvh] sm:max-w-xl sm:rounded-2xl">
        <header className="pr-10">
          <DialogTitle>
            {photo ? (editing ? "Ajustar esquinas" : "Revisar página") : "Escáner de documentos"}
          </DialogTitle>
          <DialogDescription>
            {photo
              ? editing
                ? "Arrastrá las esquinas hasta los bordes del papel."
                : "Revisá que se lean todos los códigos y cantidades."
              : "Encuadrá la hoja completa sobre un fondo oscuro."}
          </DialogDescription>
        </header>
        <div className="grid min-h-0 place-items-center overflow-hidden rounded-xl bg-neutral-900 p-3">
          <div className="relative grid min-h-0 max-h-full max-w-full place-items-center">
            {photo ? (
              <canvas
                ref={preview}
                className="block min-h-0 max-h-[54dvh] max-w-full object-contain"
              />
            ) : (
              <video
                ref={video}
                playsInline
                muted
                autoPlay
                className="block max-h-[54dvh] max-w-full"
              />
            )}
            {((!photo && detected) || editing) && (
              <svg
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                className="pointer-events-none absolute inset-0 size-full text-orange-400"
              >
                <polygon
                  points={outline(editing ? corners : detected!)}
                  fill="currentColor"
                  fillOpacity=".08"
                  stroke="currentColor"
                  strokeWidth="2"
                  vectorEffect="non-scaling-stroke"
                />
              </svg>
            )}
            {editing &&
              corners.map((p, i) => (
                <button
                  key={i}
                  aria-label={`Esquina ${cornerNames[i]}`}
                  className="absolute grid size-10 -translate-x-1/2 -translate-y-1/2 touch-none place-items-center"
                  style={{ left: p.x * 100 + "%", top: p.y * 100 + "%" }}
                  onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
                  onPointerMove={(e) => {
                    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                    const r = preview.current!.getBoundingClientRect();
                    adjust(i, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
                  }}
                  onKeyDown={(e) => {
                    const delta: Record<string, [number, number]> = {
                      ArrowLeft: [-0.01, 0],
                      ArrowRight: [0.01, 0],
                      ArrowUp: [0, -0.01],
                      ArrowDown: [0, 0.01],
                    };
                    const d = delta[e.key];
                    if (d) {
                      e.preventDefault();
                      adjust(i, p.x + d[0], p.y + d[1]);
                    }
                  }}
                >
                  <span className="size-4 rounded-full border-2 border-white bg-orange-600 shadow" />
                </button>
              ))}
          </div>
        </div>
        <footer className="grid gap-3">
          <p className="text-sm text-muted-foreground" role="status">
            {error ||
              (!photo
                ? detected
                  ? auto
                    ? "Hoja detectada. Mantenela firme."
                    : "Hoja detectada."
                  : "Buscando las cuatro esquinas…"
                : "")}
          </p>
          {photo ? (
            <>
              <div className="flex flex-wrap justify-center gap-2">
                <Button variant="ghost" disabled={saving} onClick={() => setPhoto(null)}>
                  <Undo2 />
                  Repetir
                </Button>
                <Button variant="outline" disabled={saving} onClick={() => setEditing(!editing)}>
                  <Crop />
                  {editing ? "Aplicar recorte" : "Recortar"}
                </Button>
                {!editing && (
                  <Button
                    variant="ghost"
                    disabled={saving}
                    onClick={() => setRotation((r) => (r + 1) % 4)}
                  >
                    <RotateCw />
                    Girar
                  </Button>
                )}
              </div>
              <Button disabled={saving || editing} onClick={() => void save()}>
                <FileCheck2 />
                Leer página
              </Button>
            </>
          ) : (
            <>
              <label className="flex items-center justify-center gap-2 text-sm">
                <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
                Capturar automáticamente
              </label>
              <div className="flex justify-center gap-2">
                <Button variant="outline" onClick={onChooseFile}>
                  <Upload />
                  Galería
                </Button>
                <Button disabled={!ready} onClick={() => capture(detected)}>
                  <ScanLine />
                  Capturar página
                </Button>
              </div>
            </>
          )}
        </footer>
      </DialogContent>
    </Dialog>
  );
}

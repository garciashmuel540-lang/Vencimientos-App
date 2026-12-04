import { useEffect, useRef, useState } from "react";
import { Camera } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { documentCorners } from "@/lib/vigia/document-perspective";

export function DocumentCamera({
  onClose,
  onCapture,
  onSystemCamera,
}: {
  onClose: () => void;
  onCapture: (photo: File) => void;
  onSystemCamera: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [outline, setOutline] = useState("");
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const [taking, setTaking] = useState(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    let stopped = false;
    let stream: MediaStream | undefined;
    let timer: number | undefined;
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
        if (stopped || !video.current) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        const feed = video.current;
        feed.srcObject = stream;
        await feed.play();
        if (stopped) return;
        setReady(true);
        const sample = document.createElement("canvas");
        const ctx = sample.getContext("2d", { willReadFrequently: true });
        if (!ctx) return;
        timer = window.setInterval(() => {
          if (!feed.videoWidth || !feed.videoHeight || document.hidden) return;
          const scale = 180 / Math.max(feed.videoWidth, feed.videoHeight);
          sample.width = Math.round(feed.videoWidth * scale);
          sample.height = Math.round(feed.videoHeight * scale);
          ctx.drawImage(feed, 0, 0, sample.width, sample.height);
          const corners = documentCorners(ctx.getImageData(0, 0, sample.width, sample.height));
          setOutline(
            corners
              ?.map((p) => (100 * p.x) / sample.width + "," + (100 * p.y) / sample.height)
              .join(" ") ?? "",
          );
        }, 350);
      } catch {
        if (!stopped)
          setError("No se pudo abrir la vista en vivo. Podés usar la cámara del celular.");
      }
    }
    void start();
    return () => {
      active.current = false;
      stopped = true;
      window.clearInterval(timer);
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  async function capture() {
    const feed = video.current;
    if (!feed?.videoWidth || taking) return;
    setTaking(true);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = feed.videoWidth;
      canvas.height = feed.videoHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error();
      ctx.drawImage(feed, 0, 0);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", 0.94),
      );
      if (!blob) throw new Error();
      if (active.current) onCapture(new File([blob], "hoja.jpg", { type: blob.type }));
    } catch {
      if (active.current) {
        setTaking(false);
        setError("No se pudo capturar la hoja. Probá la cámara del celular.");
      }
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!value) onClose();
      }}
    >
      <DialogContent className="max-h-dvh overflow-y-auto">
        <DialogTitle>Encuadrar hoja</DialogTitle>
        <DialogDescription>
          Apoyá la hoja sobre un fondo oscuro y dejá un margen alrededor de las cuatro esquinas.
        </DialogDescription>
        <div className="relative mx-auto w-fit max-w-full overflow-hidden rounded-xl bg-foreground">
          <video
            ref={video}
            playsInline
            muted
            autoPlay
            className="block max-h-[52dvh] max-w-full"
          />
          {outline && (
            <svg
              aria-hidden="true"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              className="pointer-events-none absolute inset-0 h-full w-full text-primary"
            >
              <polygon
                points={outline}
                fill="currentColor"
                fillOpacity=".12"
                stroke="currentColor"
                strokeWidth="3"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
          )}
        </div>
        <p className="text-sm" role="status">
          {error ||
            (outline
              ? "Hoja detectada. Podés tomar la foto."
              : "Incluí todas las columnas en la foto.")}
        </p>
        <Button disabled={!ready || taking} onClick={() => void capture()}>
          <Camera />
          Tomar foto
        </Button>
        <Button variant="outline" onClick={onSystemCamera}>
          Usar cámara del celular
        </Button>
      </DialogContent>
    </Dialog>
  );
}

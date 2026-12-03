import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ANDROID_INSTALLED_KEY, androidReleaseApk, parseAndroidVersion } from "@/lib/vigia/android-release";
import { dismissBootSplash } from "@/lib/vigia/boot-splash";

const REQUIRED = "vigia:android:required";

// Save the launch marker before hydration, in case sign-in redirects immediately.
export const ANDROID_UPDATE_BOOT = `
  try {
    const version = new URLSearchParams(location.search).get("vigiaAndroid");
    if (version && /^\\d{1,10}$/.test(version)) sessionStorage.setItem("${ANDROID_INSTALLED_KEY}", version);
  } catch {}
`;

function readVersion(key: string) {
  try {
    return parseAndroidVersion(sessionStorage.getItem(key));
  } catch {
    return 0;
  }
}

export function AndroidUpdate() {
  const [required, setRequired] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const installed =
      parseAndroidVersion(new URLSearchParams(location.search).get("vigiaAndroid")) ||
      readVersion(ANDROID_INSTALLED_KEY);
    if (!installed) return;

    let highest = readVersion(REQUIRED);
    if (highest > installed) setRequired(highest);
    let request: AbortController | undefined;

    async function check() {
      if (document.visibilityState === "hidden" || request) return;
      const controller = new AbortController();
      request = controller;
      const timeout = window.setTimeout(() => controller.abort(), 6_000);
      try {
        const response = await fetch("/api/vigia-android-version", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) return;
        const { versionCode } = await response.json();
        const latest = parseAndroidVersion(versionCode);
        if (!controller.signal.aborted && latest > Math.max(installed, highest)) {
          highest = latest;
          setRequired(latest);
          sessionStorage.setItem(REQUIRED, String(latest));
        }
      } catch {
        // Retry on the next foreground check and keep any known requirement.
      } finally {
        request = undefined;
        window.clearTimeout(timeout);
      }
    }

    void check();
    const interval = window.setInterval(check, 60_000);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    window.addEventListener("pageshow", check);
    window.addEventListener("online", check);
    return () => {
      request?.abort();
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
      window.removeEventListener("pageshow", check);
      window.removeEventListener("online", check);
    };
  }, []);

  useEffect(() => {
    const modal = dialog.current;
    if (!required || !modal) return;
    const keepOpen = (event: Event) => event.preventDefault();
    modal.setAttribute("closedby", "none");
    modal.addEventListener("cancel", keepOpen);
    if (!modal.open) modal.showModal();
    dismissBootSplash();
    return () => modal.removeEventListener("cancel", keepOpen);
  }, [required]);

  if (!required) return null;

  return (
    <dialog
      ref={dialog}
      aria-labelledby="vigia-update-title"
      aria-describedby="vigia-update-detail"
      className="neu-panel fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl p-6 text-center text-card-foreground backdrop:bg-foreground/60"
    >
      <img src="/vigia-som-192.png" alt="" width={72} height={72} className="mx-auto mb-4" />
      <h2 id="vigia-update-title" className="font-display text-2xl font-semibold">
        Actualización obligatoria
      </h2>
      <p id="vigia-update-detail" className="mt-2 text-sm text-muted-foreground">
        Abre el APK descargado y confirma la instalación en Android. Tus datos siguen en Vigía.
      </p>
      <Button asChild className="mt-5 h-auto min-h-11 whitespace-normal py-2">
        <a href={androidReleaseApk(required)} target="_blank" rel="noopener noreferrer">
          Toca para actualizar la aplicación
        </a>
      </Button>
    </dialog>
  );
}

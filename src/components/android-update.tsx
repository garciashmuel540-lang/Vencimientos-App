import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  ANDROID_INSTALLED_KEY,
  ANDROID_MARCAJE_ENTRY_KEY,
  ANDROID_PRIVATE_MARCAJE_KEY,
  androidReleaseApk,
  parseAndroidVersion,
  parseWebVersion,
  pickUpdateNotice,
} from "@/lib/vigia/android-release";

const WEB_VERSION = parseWebVersion(import.meta.env.VITE_VIGIA_WEB_VERSION);

// Save the launch marker before hydration, in case sign-in redirects immediately.
export const ANDROID_UPDATE_BOOT = `
  try {
    const params = new URLSearchParams(location.search);
    const version = params.get("vigiaAndroid");
    if (version && /^\\d{1,10}$/.test(version)) {
      sessionStorage.setItem("${ANDROID_INSTALLED_KEY}", version);
      if (params.get("vigiaMarcajePrivado") === "1") sessionStorage.setItem("${ANDROID_PRIVATE_MARCAJE_KEY}", "1");
      else sessionStorage.removeItem("${ANDROID_PRIVATE_MARCAJE_KEY}");
      if (params.get("vigiaMarcajeEntrada") === "1") sessionStorage.setItem("${ANDROID_MARCAJE_ENTRY_KEY}", "1");
      else sessionStorage.removeItem("${ANDROID_MARCAJE_ENTRY_KEY}");
    }
    sessionStorage.removeItem("vigia:android:required");
  } catch {}
`;

function installedVersion() {
  const version = parseAndroidVersion(new URLSearchParams(location.search).get("vigiaAndroid"));
  if (version) return version;
  try {
    return parseAndroidVersion(sessionStorage.getItem(ANDROID_INSTALLED_KEY));
  } catch {
    return 0;
  }
}

async function fetchVersion(url: string, signal: AbortSignal, field: string) {
  try {
    const response = await fetch(url, { cache: "no-store", signal });
    if (response.ok) return (await response.json())[field] as unknown;
  } catch {
    // Missing or delayed release metadata never affects the current session.
  }
}

export function AndroidUpdate() {
  const [installed, setInstalled] = useState(0);
  const [latest, setLatest] = useState(0);
  const [published, setPublished] = useState("");
  const [dismissedWeb, setDismissedWeb] = useState("");
  const [dismissedAndroid, setDismissedAndroid] = useState(0);

  useEffect(() => {
    const installed = installedVersion();
    setInstalled(installed);
    if (!installed && !WEB_VERSION) return;

    let request: AbortController | undefined;
    async function check() {
      if (document.visibilityState === "hidden" || request) return;
      const controller = new AbortController();
      request = controller;
      const { signal } = controller;
      const timeout = window.setTimeout(() => controller.abort(), 6_000);
      try {
        await Promise.all([
          installed && fetchVersion("/api/vigia-android-version", signal, "versionCode").then((value) => {
            const version = parseAndroidVersion(value);
            if (!signal.aborted && version) setLatest(version);
          }),
          WEB_VERSION && fetchVersion("/vigia-version.json", signal, "version").then((value) => {
            const version = parseWebVersion(value);
            if (!signal.aborted && version) setPublished(version);
          }),
        ]);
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

  const notice = pickUpdateNotice({
    loaded: WEB_VERSION, published, installed, latest, dismissedWeb, dismissedAndroid,
  });
  if (!notice) return null;

  return (
    <aside className="flex flex-wrap items-center justify-between gap-2 border-b bg-card px-3 py-2 text-sm text-card-foreground">
      <p role="status" className="font-medium">Vigía tiene una actualización</p>
      <div className="flex gap-2">
        {notice.kind === "web" ? (
          <Button type="button" size="sm" onClick={() => window.location.reload()}>
            Actualizar Vigía
          </Button>
        ) : (
          <Button asChild size="sm">
            <a href={androidReleaseApk(notice.version)} target="_blank" rel="noopener noreferrer">
              Actualizar Android
            </a>
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => notice.kind === "web"
            ? setDismissedWeb(notice.version)
            : setDismissedAndroid(notice.version)}
        >
          Cerrar aviso
        </Button>
      </div>
    </aside>
  );
}

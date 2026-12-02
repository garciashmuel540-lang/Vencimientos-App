import { createRootRoute, HeadContent, Outlet, Scripts } from "@tanstack/react-router";
import { AuthProvider } from "@/lib/auth/provider";
import { SupabaseGuard } from "@/components/auth/supabase-guard";
import { PreviewHostBridge } from "@/components/preview-host-bridge";
import { AppShell } from "@/components/app-shell";
import { AndroidUpdate, ANDROID_UPDATE_BOOT } from "@/components/android-update";
import appCss from "../styles.css?url";

const APP_NAME = "Vigía";

const THEME_BOOT = `try{var t=localStorage.getItem("vigia-theme");if(t==="dark"||(t!=="light"&&matchMedia("(prefers-color-scheme: dark)").matches)){document.documentElement.classList.add("dark");document.querySelector('meta[name="theme-color"]')?.setAttribute("content",getComputedStyle(document.documentElement).getPropertyValue("--color-background").trim()||"#262824")}}catch(e){}`;

/** Splash visible desde el primer paint (antes de hidratar React). */
const BOOT_SPLASH = `
<style>
  #vigia-boot{position:fixed;inset:0;z-index:9999;display:grid;place-content:center;justify-items:center;background:var(--color-background,#eae6df);color:var(--color-foreground,#302c28);transition:opacity 160ms ease-out}
  #vigia-boot.done{opacity:0;pointer-events:none}
  @media(prefers-reduced-motion:reduce){#vigia-boot{transition:none}}
  #vigia-boot img{width:6rem;height:6rem;padding:.5rem;margin:0 auto .75rem;border-radius:50%;box-shadow:var(--shadow-control);outline:0}
  #vigia-boot p{margin:0;font:700 1.8rem system-ui}
</style>
<div id="vigia-boot" role="status" aria-label="Cargando Vigía">
  <img src="/vigia-som.svg" alt="" width="96" height="96" />
  <p class="v-text">Vigía</p>
</div>
`;

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { title: APP_NAME },
      {
        name: "description",
        content:
          "Control de vencimientos para tiendas de conveniencia. Escanea, registra y recibe avisos antes de que un producto caduque.",
      },
      { name: "theme-color", content: "#eae6df" },
      { name: "apple-mobile-web-app-capable", content: "yes" },
      { name: "mobile-web-app-capable", content: "yes" },
    ],
    links: [
      { rel: "icon", type: "image/svg+xml", href: "/vigia-som.svg" },
      { rel: "stylesheet", href: appCss },
      { rel: "manifest", href: "/__grok/manifest.webmanifest" },
      { rel: "apple-touch-icon", href: "/vigia-som-180.png" },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Figtree:wght@400;500;600;700&family=Fraunces:opsz,wght@9..144,500;9..144,600&display=swap",
      },
    ],
  }),
  component: RootDocument,
});

function RootDocument() {
  return (
    <html lang="es" suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body className="antialiased" >
        <div dangerouslySetInnerHTML={{ __html: BOOT_SPLASH }} />
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT }} />
        <script dangerouslySetInnerHTML={{ __html: ANDROID_UPDATE_BOOT }} />
        <AndroidUpdate />
        <PreviewHostBridge />
        <AuthProvider>
          <SupabaseGuard>
            <AppShell>
              <Outlet />
            </AppShell>
          </SupabaseGuard>
        </AuthProvider>
        <Scripts />
      </body>
    </html>
  );
}

import { createRootRoute, HeadContent, Outlet, Scripts } from "@tanstack/react-router";
import { AuthProvider } from "@/lib/auth/provider";
import { SupabaseGuard } from "@/components/auth/supabase-guard";
import { PreviewHostBridge } from "@/components/preview-host-bridge";
import { AppShell } from "@/components/app-shell";
import { AndroidUpdate, ANDROID_UPDATE_BOOT } from "@/components/android-update";
import "@/lib/vigia/rmh-bridge";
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
  #vigia-boot-help{display:none;width:min(80vw,22rem);margin:.9rem auto 0;text-align:center;font:400 1rem/1.45 system-ui}
  #vigia-boot.recover #vigia-boot-help{display:grid;justify-items:center;gap:.85rem}
  #vigia-retry{min-height:44px;padding:.6rem 1rem;background:var(--color-primary,#573b24);color:var(--color-primary-foreground,#fff);border:0;border-radius:12px;font:600 1rem system-ui}

</style>
<div id="vigia-boot" role="status" aria-label="Cargando Vigía">
  <img src="/vigia-som.svg" alt="" width="96" height="96" />
  <p class="v-text">Vigía</p>
  <div id="vigia-boot-help">
    <span id="vigia-boot-message">El inicio está tardando. Podés reintentar sin borrar tus datos.</span>
    <button id="vigia-retry" type="button">Volver a intentar</button>
  </div>
</div>
`;

// Runs even if the app bundle never hydrates (for example, on a stale load).
const BOOT_RECOVERY = `(function(){
  function recover(){
    var el=document.getElementById("vigia-boot");
    if(!el || el.classList.contains("done"))return;
    el.classList.add("recover");
    el.setAttribute("aria-label","No se ha completado el inicio de Vigía");
  }
  window.setTimeout(recover,12000);
  window.addEventListener("error",function(e){
    var target=e.target;
    if(target && target.tagName==="SCRIPT" && target.src)recover();
  },true);
  var button=document.getElementById("vigia-retry");
  if(button)button.addEventListener("click",function(){
    var url=new URL(window.location.href);
    url.searchParams.set("vigia-reintento",String(Date.now()));
    window.location.replace(url.toString());
  });
})();`;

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
      { rel: "preload", href: "/fonts/lmroman10-regular.otf", as: "font", type: "font/otf", crossOrigin: "anonymous" },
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
        <script dangerouslySetInnerHTML={{ __html: BOOT_RECOVERY }} />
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

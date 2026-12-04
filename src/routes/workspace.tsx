import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  BarChart3,
  ClipboardCheck,
  ClipboardList,
  ChevronRight,
  Clock3,
  ExternalLink,
  FileText,
  LayoutDashboard,
  Map,
  MessageCircle,
  Package,
  Receipt,
  Tag,
  Tags,
  UtensilsCrossed,
} from "lucide-react";
import {
  WorkspacePortalLink,
  setWorkspaceMobileEnabled,
  workspaceMobileAvailable,
  workspaceMobileEnabled,
} from "@/components/workspace-portal-link";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { PageHeader } from "@/components/page-header";
import { useSidebarStore } from "@/lib/vigia/sidebar";

const shortcutClass =
  "flex min-h-11 items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-primary";

const sections = [
  {
    title: "Operación diaria",
    links: [
      { path: "/dashboard", label: "Pizarra y chat", icon: LayoutDashboard },
      { path: "/checklist", label: "Checklist de actividades", icon: ClipboardCheck },
      { path: "/checklist-agentes", label: "Checklist de agentes AM-PM", icon: ClipboardList },
      { href: "https://marcajeampm.vercel.app/", label: "Marcaje AMPM", icon: Clock3 },
      { path: "/localizacion", label: "Consultar asistencia", icon: ClipboardList },
      { path: "/quejas", label: "Quejas de clientes", icon: MessageCircle },
    ],
  },
  {
    title: "Productos y tienda",
    links: [
      { path: "/inventory", label: "Inventario", icon: Package },
      { path: "/food-service", label: "Food Service", icon: UtensilsCrossed },
      { path: "/promos-tienda", label: "Promos en tienda", icon: Tags },
      { path: "/cambios-precio", label: "Cambios de precio", icon: Tag },
      { path: "/planimetria-tienda", label: "Planimetría de góndolas", icon: Map },
    ],
  },
  {
    title: "Seguimiento",
    links: [
      { path: "/report", label: "Reporte al distrito", icon: FileText },
      { path: "/semaforo-agentes", label: "Cumplimiento de agentes", icon: BarChart3 },
      { path: "/comprobantes", label: "Comprobantes y devoluciones", icon: Receipt },
    ],
  },
];

export const Route = createFileRoute("/workspace")({ component: WorkspacePage });

function WorkspacePage() {
  const setSidebarOpen = useSidebarStore((state) => state.setOpen);
  const [mobileAvailable, setMobileAvailable] = useState(false);
  const [mobile, setMobile] = useState(false);

  useEffect(() => {
    setMobileAvailable(workspaceMobileAvailable());
    setMobile(workspaceMobileEnabled());
  }, []);

  return (
    <main>
      <PageHeader
        title="Workspace"
        description="Consultá los cambios de precio en Vigía y accedé a las funciones del portal de la tienda."
        onMenuClick={() => setSidebarOpen(true)}
      />

      <div className="grid gap-5 px-4 pb-6">
        {mobileAvailable && (
          <div className="neu-panel flex items-center justify-between gap-3 rounded-xl p-3">
            <div className="grid gap-1">
              <Label htmlFor="workspace-mobile-view">Vista móvil en Vigía</Label>
              <p id="workspace-mobile-help" className="text-sm text-muted-foreground">
                {mobile
                  ? "El portal de Workspace se abre dentro de Vigía y puede pedirte iniciar sesión."
                  : "El portal de Workspace se abre en el navegador con su propia sesión."}
              </p>
            </div>
            <Switch
              id="workspace-mobile-view"
              aria-describedby="workspace-mobile-help"
              checked={mobile}
              onCheckedChange={(enabled) => {
                setWorkspaceMobileEnabled(enabled);
                setMobile(enabled);
              }}
            />
          </div>
        )}
        {sections.map(({ title, links }) => (
          <section key={title} className="neu-panel rounded-xl p-3">
            <h2 className="px-2 pb-2 text-sm font-semibold text-muted-foreground">{title}</h2>
            <ul className="grid gap-1 sm:grid-cols-2">
              {links.map(({ path, href, label, icon: Icon }) => (
                <li key={path ?? href}>
                  {href !== undefined ? (
                    <a
                      href={href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={shortcutClass}
                    >
                      <Icon aria-hidden="true" className="size-5 shrink-0 text-primary" />
                      <span className="flex-1">{label}</span>
                      <ExternalLink
                        aria-hidden="true"
                        className="size-4 shrink-0 text-muted-foreground"
                      />
                    </a>
                  ) : path === "/cambios-precio" ? (
                    <Link to="/workspace-precios" className={shortcutClass}>
                      <Icon aria-hidden="true" className="size-5 shrink-0 text-primary" />
                      <span>{label}</span>
                    </Link>
                  ) : (
                    <WorkspacePortalLink path={path} className={shortcutClass}>
                      <Icon aria-hidden="true" className="size-5 shrink-0 text-primary" />
                      <span className="flex-1">{label}</span>
                      <ChevronRight
                        aria-hidden="true"
                        className="size-4 shrink-0 text-muted-foreground"
                      />
                    </WorkspacePortalLink>
                  )}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </main>
  );
}

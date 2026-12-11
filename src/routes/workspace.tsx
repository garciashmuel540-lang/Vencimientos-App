import { AdminOnlyNotice } from "@/components/admin-only-notice";
import { WorkspaceCollaboratorPortal } from "@/components/workspace-collaborator-portal";
import { collaboratorWorkspaceUrl } from "@/lib/vigia/workspace-collaborator-portal";
import { useSupabaseAuth } from "@/lib/auth/supabase-auth";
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
  LogIn,
  Lock,
  LayoutDashboard,
  Map as MapIcon,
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
import {
  MarcajeLink, marcajeUrl, marcajeLocationBlocked, setMarcajeLocationBlocked, privateMarcajeAvailable,
} from "@/components/marcaje-link";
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
      { href: marcajeUrl, label: "Marcaje AMPM · Entrada y salida", icon: Clock3 },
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
      { path: "/planimetria-tienda", label: "Planimetría de góndolas", icon: MapIcon },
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
  const { isAdmin, user, loading } = useSupabaseAuth();
  const setSidebarOpen = useSidebarStore((state) => state.setOpen);
  const [restricted, setRestricted] = useState<string>();
  const [portal, setPortal] = useState<{path: string; owner: string}>();
  const [mobileAvailable, setMobileAvailable] = useState(false);
  const [mobile, setMobile] = useState(false);
  const [privateMarcaje, setPrivateMarcaje] = useState(false);
  const [marcajeBlocked, setMarcajeBlocked] = useState(false);

  useEffect(() => {
    setMobileAvailable(workspaceMobileAvailable());
    setMobile(workspaceMobileEnabled());
    setPrivateMarcaje(privateMarcajeAvailable());
    setMarcajeBlocked(marcajeLocationBlocked());
  }, []);

  if (loading) return <p role="status" className="p-4">Verificando acceso a Workspace…</p>;
  if (!user) return <main>
    <PageHeader title="Workspace" onMenuClick={() => setSidebarOpen(true)} />
    <Link to="/login" className={shortcutClass}>Iniciá sesión en Vigía</Link>
  </main>;

  return (
    <main>
      <PageHeader
        title={isAdmin ? "Workspace" : "Workspace de colaboradores"}
        description="Consultá los cambios de precio en Vigía y accedé a las funciones del portal de la tienda."
        onMenuClick={() => setSidebarOpen(true)}
      />

      <div className="grid gap-5 px-4 pb-6">
        {isAdmin && mobileAvailable && (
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
        {!isAdmin && (
          <section className="neu-panel rounded-xl p-3" aria-label="Acceso de colaboradores">
            <button type="button" className={shortcutClass + " w-full text-left"}
              onClick={() => setPortal({path:"/",owner:user.id})}>
              <LogIn aria-hidden="true" className="size-5 shrink-0 text-primary" />
              <span className="flex-1">Abrir portal de colaboradores</span>
              <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />
            </button>
            <Link to="/mi-turno" className={shortcutClass}>
              <Clock3 aria-hidden="true" className="size-5 shrink-0 text-primary" /> Mi turno
            </Link>
          </section>
        )}
        {sections.map(({ title, links }) => (
          <section key={title} className="neu-panel rounded-xl p-3">
            <h2 className="px-2 pb-2 text-sm font-semibold text-muted-foreground">{title}</h2>
            <ul className="grid gap-1 sm:grid-cols-2">
              {links.map(({ path, href, label, icon: Icon }) => (
                <li key={path ?? href}>
                  {href !== undefined ? (
                    <>
                      <MarcajeLink entry locationBlocked={marcajeBlocked} className={shortcutClass}>
                        <LogIn aria-hidden="true" className="size-5 shrink-0 text-primary" />
                        <span className="flex-1">Marcar entrada</span>
                        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                      </MarcajeLink>
                      <MarcajeLink locationBlocked={marcajeBlocked} className={shortcutClass}>
                        <Icon aria-hidden="true" className="size-5 shrink-0 text-primary" />
                        <span className="flex-1">{label}</span>
                        {marcajeBlocked
                          ? <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                          : <ExternalLink aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />}
                      </MarcajeLink>
                      {(privateMarcaje || marcajeBlocked) && (
                        <div className="mb-2 flex items-start gap-3 rounded-lg bg-muted/50 px-3 py-2">
                          <div className="grid flex-1 gap-1">
                            <Label htmlFor="marcaje-block-location">Bloquear ubicación en Marcaje</Label>
                            <p id="marcaje-location-help" className="text-xs text-muted-foreground">
                              {privateMarcaje
                                ? "Abre Marcaje en Vigía con la ubicación del dispositivo bloqueada. Marcaje puede exigirla para registrar."
                                : "Para abrir Marcaje con el bloqueo activo, actualizá Vigía en Android y abrila desde su ícono."}
                            </p>
                          </div>
                          <Switch id="marcaje-block-location" aria-describedby="marcaje-location-help"
                            checked={marcajeBlocked} onCheckedChange={(blocked) => {
                              setMarcajeLocationBlocked(blocked);
                              setMarcajeBlocked(blocked);
                            }} />
                        </div>
                      )}
                    </>
                  ) : path === "/cambios-precio" ? (
                    <Link to="/workspace-precios" className={shortcutClass}>
                      <Icon aria-hidden="true" className="size-5 shrink-0 text-primary" />
                      <span>{label}</span>
                    </Link>
                  ) : !isAdmin ? (
                    <button type="button" aria-haspopup="dialog" className={shortcutClass + " w-full text-left"}
                      onClick={() => {
                        if (path && collaboratorWorkspaceUrl(path)) setPortal({path,owner:user.id});
                        else setRestricted(label);
                      }}>
                      <Icon aria-hidden="true" className="size-5 shrink-0 text-primary" />
                      <span className="flex-1">{label}</span>
                      {collaboratorWorkspaceUrl(path)
                        ? <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                        : <Lock aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />}
                    </button>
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
      {!isAdmin && restricted && <AdminOnlyNotice section={restricted} onClose={() => setRestricted(undefined)} />}
      {!isAdmin && portal?.owner === user.id && (
        <WorkspaceCollaboratorPortal key={portal.path} path={portal.path} onClose={() => setPortal(undefined)} />
      )}
    </main>
  );
}

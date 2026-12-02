import { createFileRoute } from "@tanstack/react-router";
import {
  BarChart3,
  ClipboardCheck,
  ClipboardList,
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
import { PageHeader } from "@/components/page-header";
import { useSidebarStore } from "@/lib/vigia/sidebar";

const workspaceUrl = "https://workspace-app-63o.pages.dev";

const sections = [
  {
    title: "Operación diaria",
    links: [
      { path: "/dashboard", label: "Pizarra y chat", icon: LayoutDashboard },
      { path: "/checklist", label: "Checklist de actividades", icon: ClipboardCheck },
      { path: "/checklist-agentes", label: "Checklist de agentes AM-PM", icon: ClipboardList },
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

  return (
    <main>
      <PageHeader
        title="Workspace"
        description="Los accesos se abren en el portal de la tienda. Iniciá sesión en Workspace si el portal te lo pide."
        onMenuClick={() => setSidebarOpen(true)}
      />

      <div className="grid gap-5 px-4 pb-6">
        {sections.map(({ title, links }) => (
          <section key={title} className="neu-panel rounded-xl p-3">
            <h2 className="px-2 pb-2 text-sm font-semibold text-muted-foreground">{title}</h2>
            <ul className="grid gap-1 sm:grid-cols-2">
              {links.map(({ path, label, icon: Icon }) => (
                <li key={path}>
                  <a
                    href={workspaceUrl + path}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex min-h-11 items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-primary"
                  >
                    <Icon aria-hidden="true" className="size-5 shrink-0 text-primary" />
                    <span className="flex-1">{label}</span>
                    <ExternalLink
                      aria-hidden="true"
                      className="size-4 shrink-0 text-muted-foreground"
                    />
                  </a>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </main>
  );
}

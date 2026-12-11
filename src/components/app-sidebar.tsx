import { offlineSalesTitle } from "@/lib/vigia/offline-sales-status";
/**
 * Menú lateral (sidebar) con navegación principal.
 * Se abre desde el botón hamburguesa o desde el borde izquierdo.
 */
import { Link, useRouterState } from "@tanstack/react-router";
import {
  ClipboardList,
  BarChart3,
  CalendarClock,
  CircleAlert,
  History,
  PanelsTopLeft,
  MessageCircle,
  LayoutGrid,
  LogOut,
  LogIn,
  Package,
  ScanBarcode,
  ReceiptText,
  Store,
  Settings,
  Tag,
  Tags,
  UtensilsCrossed,
} from "lucide-react";
import { MarcajeLink } from "@/components/marcaje-link";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { useSupabaseAuth, signOutSupabase } from "@/lib/auth/supabase-auth";
import { toast } from "sonner";
import { useState } from "react";
import { useChatFocus } from "@/lib/vigia/chat-focus";
import { cn } from "@/lib/utils";

const NAV = [
  { to: "/", label: "Inicio", icon: LayoutGrid },
  { to: "/facturador", label: offlineSalesTitle, icon: ReceiptText },
  { to: "/mi-turno", label: "Mi turno", icon: ClipboardList },
  { to: "/inventario", label: "Vencimientos", icon: Package },
  { to: "/food-service", label: "Food Service", icon: UtensilsCrossed },
  { to: "/recuentos", label: "Recuentos", icon: ClipboardList },
  { to: "/escanear", label: "Escanear", icon: ScanBarcode },
  { to: "/precio", label: "Verificar o imprimir precios", icon: Tag },
  { to: "/workspace-precios", label: "Cambios de góndola", icon: History },
  { to: "/promos-por-vencer", label: "Promos por vencer", icon: Tags },
  { to: "/tienda", label: "Mi tienda", icon: Store },
  { to: "/horarios", label: "Horario semanal", icon: CalendarClock },
  { to: "/workspace", label: "Workspace", icon: PanelsTopLeft },
  { to: "/reportes", label: "Reportes", icon: BarChart3 },
  { to: "/ajustes", label: "Ajustes", icon: Settings },
] as const;

const shortcutClass = "flex min-h-11 items-center gap-2 rounded-lg px-2 py-2 text-left text-sm font-medium hover:bg-muted/60";

interface Props {
  open: boolean;
  onClose: () => void;
}

export function AppSidebar({ open, onClose }: Props) {
  const { user } = useSupabaseAuth();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const openChat = useChatFocus((s) => s.openChat);
  const [signingOut, setSigningOut] = useState(false);

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await signOutSupabase();
      toast.success("Sesión cerrada");
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "No se pudo cerrar sesión";
      toast.error(msg);
      setSigningOut(false);
    }
  };

  return (
    <Sheet open={open} onOpenChange={(v) => !v && onClose()}>
      <SheetContent side="left" className="flex flex-col p-0">
        {/* Header */}
        <div className="relative border-b bg-card px-5 py-5">
          <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
            Vigía
          </p>
          <h2 className="mt-1 font-display text-2xl font-semibold">
            Menú
          </h2>
        </div>

        {/* Nav links */}
        <nav className="flex-1 overflow-y-auto py-2">
          <ul className="flex flex-col">
            {NAV.map((item) => {
              const active =
                item.to === "/"
                  ? pathname === "/"
                  : pathname === item.to || pathname.startsWith(`${item.to}/`);
              const Icon = item.icon;
              return (
                <li key={item.to}>
                  <Link
                    to={item.to}
                    search={{}}
                    reloadDocument={item.to === "/facturador"}
                    onClick={onClose}
                    className={cn(
                      "mx-2 my-0.5 flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-medium transition-colors",
                      active
                        ? "neu-selected bg-accent text-primary"
                        : "text-foreground hover:bg-muted/60",
                    )}
                  >
                    <Icon className="size-5 shrink-0" />
                    <span>{item.label}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
          <div className="mx-3 mt-3 border-t pt-3">
            <h3 className="px-2 pb-1 text-xs font-semibold text-muted-foreground">Accesos rápidos</h3>
            <div className="grid grid-cols-2 gap-1">
              <MarcajeLink entry onClick={onClose} className={shortcutClass}>
                <LogIn aria-hidden="true" className="size-4 shrink-0 text-primary" /> Marcar entrada
              </MarcajeLink>
              <Link to="/inventario" search={{ estado: "soon" }} onClick={onClose} className={shortcutClass}>
                <CalendarClock className="size-4 shrink-0 text-primary" /> Por vencer
              </Link>
              <Link to="/inventario" search={{ estado: "expired" }} onClick={onClose} className={shortcutClass}>
                <CircleAlert className="size-4 shrink-0 text-primary" /> Vencidos
              </Link>
              <Link to="/reportes" hash="movimientos" onClick={onClose} className={shortcutClass}>
                <History className="size-4 shrink-0 text-primary" /> Movimientos
              </Link>
              <button type="button" className={shortcutClass} onClick={() => { onClose(); openChat(); }}>
                <MessageCircle className="size-4 shrink-0 text-primary" /> Consultar a Sôm
              </button>
            </div>
          </div>
        </nav>

        {/* Footer: usuario + cerrar sesión */}
        <div className="border-t px-5 py-4">
          {user && (
            <div className="mb-3">
              <p className="text-xs text-muted-foreground">Conectado como</p>
              <p className="truncate text-sm font-medium">
                {user.email ?? "usuario"}
              </p>
              {user.isAdmin && (
                <span className="mt-1 inline-block rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-medium uppercase text-primary">
                  Admin
                </span>
              )}
            </div>
          )}
          <button
            type="button"
            onClick={() => void handleSignOut()}
            disabled={signingOut}
            className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm font-medium text-red-600 hover:bg-red-50 dark:text-bad dark:hover:bg-bad-soft disabled:opacity-50"
          >
            <LogOut className="size-4" />
            {signingOut ? "Cerrando…" : "Cerrar sesión"}
          </button>
        </div>
      </SheetContent>
    </Sheet>
  );
}

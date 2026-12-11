/**
 * Guard de autenticación con Supabase.
 * Si el usuario no tiene sesión, redirige a /login.
 */
import { useEffect, type ReactNode } from "react";
import { Navigate, useRouterState } from "@tanstack/react-router";
import { useSupabaseAuth } from "@/lib/auth/supabase-auth";
import { useVigiaStore } from "@/lib/vigia/store";
import { rememberedSalesOwner, rememberSalesOwner } from "@/lib/vigia/offline-sales";
import { supabase } from "@/lib/supabase";

import { dismissBootSplash, showBootRecovery } from "@/lib/vigia/boot-splash";

const LOGIN_PATH = "/login";

export function SupabaseGuard({ children }: { children: ReactNode }) {
  const { user, loading, sessionError } = useSupabaseAuth();
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  // Conservar el mismo splash hasta que el destino esté listo.
  useEffect(() => {
    if (sessionError && pathname !== LOGIN_PATH) {
      showBootRecovery("No se pudo comprobar tu sesión. Reintentá sin borrar los datos.");
    }
    if (pathname === LOGIN_PATH && !loading && !user) dismissBootSplash();
  }, [pathname, loading, user, sessionError]);

  // A session cached before the upgrade may not yet have the protected role.
  useEffect(() => {
    if (!user || !supabase) return;
    rememberSalesOwner(user.id);
    if (!navigator.onLine) return;
    void supabase.auth.refreshSession().catch(() => undefined);
  }, [user?.id]);

  // Sincronizar inventario con Supabase al loguearse
  useEffect(() => {
    if (!user) return;
    // Forzar sync cuando cambia el usuario
    void useVigiaStore.getState().syncInventory();
  }, [user?.id]);

  // Detectar logout y limpiar Dexie (para que el próximo usuario empiece limpio)
  useEffect(() => {
    if (user || loading || sessionError || (pathname === "/facturador" && rememberedSalesOwner())) return;
    // Sin usuario → limpiar Dexie para no dejar rastros
    void (async () => {
      try {
        const { getDb } = await import("@/lib/vigia/db");
        const db = getDb();
        await db.products.clear();
        await db.history.clear();
        if (typeof caches !== "undefined") await caches.delete("vigia-meta");
      } catch (err) {
        console.warn("[vigia] no se pudo limpiar Dexie al logout:", err);
      }
    })();
  }, [user, loading, pathname, sessionError]);

  // Estamos en /login:
  // - si NO hay sesión, dejamos pasar (mostrar el formulario)
  // - si SÍ hay sesión, redirigimos a la app
  if (pathname === LOGIN_PATH) {
    if (user && !loading) {
      return <Navigate to="/" />;
    }
    return <>{children}</>;
  }

  // El facturador verifica su propio acceso local antes de mostrar ventas.
  if (pathname === "/facturador") return <>{children}</>;

  // La pantalla inicial cubre la comprobación de sesión.
  if (loading || sessionError) return null;

  // Sin sesión → redirigir a login
  if (!user) {
    return <Navigate to={LOGIN_PATH} />;
  }

  // Con sesión → pasar
  return <>{children}</>;
}

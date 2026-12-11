/**
 * Hook de sesión con Supabase Auth.
 * Coexiste con better-auth (que se usa para la plataforma de preview).
 */
import { useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { clearSomTranscript } from "@/lib/vigia/ai/som-transcript";
import { rememberSalesOwner } from "@/lib/vigia/offline-sales";
import { disconnectRitmoSession } from "@/lib/vigia/ritmo-session";
import { disconnectWorkspaceExpiryAgent, disconnectWorkspacePrices } from "@/lib/vigia/workspace-session";
import { supabase } from "@/lib/supabase";

export interface SupabaseUser {
  id: string;
  email: string | null;
  name: string | null;
  role: string | null;
  rmhStore?: string;
  isAdmin: boolean;
}

export function useSupabaseAuth() {
  const [user, setUser] = useState<SupabaseUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!supabase) {
      setLoading(false);
      return;
    }
    void supabase.auth.getSession().then(({ data }) => {
      setUser(toUser(data.session?.user));
      setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(toUser(session?.user));
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  return { user, loading, isAdmin: user?.isAdmin ?? false };
}

function toUser(u: User | undefined | null): SupabaseUser | null {
  if (!u) return null;
  const role = u.app_metadata?.vigia_role === "admin" ? "admin" : "employee";
  return {
    id: u.id,
    rmhStore: typeof u.app_metadata?.rmh_store === "string" ? u.app_metadata.rmh_store : undefined,
    email: u.email ?? null,
    name: (u.user_metadata?.name as string | undefined) ?? null,
    role,
    isAdmin: role === "admin",
  };
}

export async function signInWithEmail(email: string, password: string) {
  if (!supabase) throw new Error("Supabase no está configurado");
  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password,
  });
  if (error) throw new Error(error.message);
  return data;
}

export async function signOutSupabase() {
  rememberSalesOwner(null);
  clearSomTranscript();
  disconnectRitmoSession();
  disconnectWorkspacePrices();
  disconnectWorkspaceExpiryAgent();
  if (!supabase) return;
  await supabase.auth.signOut();
  clearSomTranscript();
}

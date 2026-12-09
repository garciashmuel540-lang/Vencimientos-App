import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import type { SupabaseUser } from "./supabase-auth";

const emptyEmails = new Map<string, string>();
const CACHE_MS = 5 * 60 * 1000;

type EmailMap = ReadonlyMap<string, string>;
type EmailSnapshot = { scope: string; emails: EmailMap; at: number };

let cached: EmailSnapshot | undefined;
let pending: { scope: string; request: Promise<EmailSnapshot | undefined> } | undefined;

function loadEmails(scope: string) {
  if (cached?.scope === scope && Date.now() - cached.at < CACHE_MS) return Promise.resolve(cached);
  if (pending?.scope === scope) return pending.request;

  const request = (async () => {
    if (!supabase) return undefined;
    const { data, error } = await supabase.rpc("get_user_emails");
    if (error || !Array.isArray(data)) {
      if (error) console.warn("[use-user-emails] RPC falló:", error.message);
      return undefined;
    }
    const emails = new Map((data as { user_id: string; email: string }[]).map((row) => [row.user_id, row.email]));
    return { scope, emails, at: Date.now() };
  })().then((result) => {
    if (result && pending?.request === request) cached = result;
    return result;
  }).catch((error) => {
    console.warn("[use-user-emails] error:", error);
    return undefined;
  }).finally(() => {
    if (pending?.request === request) pending = undefined;
  });

  pending = { scope, request };
  return request;
}

export function useUserEmails(user: Pick<SupabaseUser, "id" | "isAdmin"> | null) {
  const scope = user ? `${user.id}:${user.isAdmin}` : null;
  const [snapshot, setSnapshot] = useState(() => cached);

  useEffect(() => {
    if (!scope) return;
    let active = true;
    void loadEmails(scope).then((result) => {
      if (active && result) setSnapshot(result);
    });
    return () => { active = false; };
  }, [scope]);

  return { emails: snapshot?.scope === scope ? snapshot.emails : emptyEmails };
}

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.117.3";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const response = (body: Record<string, unknown>, status = 200) =>
  Response.json(body, { status, headers: cors });
const validRole = (value: unknown) => value === "admin" || value === "employee";
const options = { auth: { autoRefreshToken: false, persistSession: false } };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return response({ error: "Método no permitido" }, 405);

  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return response({ error: "No autenticado" }, 401);
    const client = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
      ...options,
      global: { headers: { Authorization: authHeader } },
    });
    const { data: identity, error: authError } = await client.auth.getUser();
    const caller = identity.user;
    if (authError || !caller) return response({ error: "No autenticado" }, 401);
    // Use fresh Auth data, not client-editable profile or a potentially stale JWT role.
    if (caller.app_metadata?.vigia_role !== "admin")
      return response({ error: "Solo admin puede gestionar usuarios" }, 403);

    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, options).auth.admin;
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") return response({ error: "Solicitud inválida" }, 400);

    switch (body.action) {
      case "list": {
        const { data, error } = await admin.listUsers({ page: 1, perPage: 100 });
        if (error) throw error;
        return response({
          users: data.users.map((user) => ({
            id: user.id,
            email: user.email,
            role: user.app_metadata?.vigia_role === "admin" ? "admin" : "employee",
            created_at: user.created_at,
            last_sign_in_at: user.last_sign_in_at,
          })),
        });
      }
      case "create": {
        const { email, password, role } = body;
        if (typeof email !== "string" || !email.trim() ||
            typeof password !== "string" || !password || !validRole(role))
          return response({ error: "Correo, contraseña o rol inválido" }, 400);
        const { data, error } = await admin.createUser({
          email: email.trim(), password, email_confirm: true, app_metadata: { vigia_role: role },
        });
        if (error) return response({ error: error.message }, 400);
        if (!data.user) throw new Error("Auth did not return a created user");
        return response({ user: { id: data.user.id, email: data.user.email, role } });
      }
      case "setRole":
      case "delete": {
        const { userId } = body;
        if (typeof userId !== "string" || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(userId))
          return response({ error: "Usuario inválido" }, 400);
        if (userId.toLowerCase() === caller.id)
          return response({ error: "No puedes cambiar tu propio rol ni eliminar tu cuenta" }, 400);
        if (body.action === "setRole") {
          if (!validRole(body.role)) return response({ error: "Rol inválido" }, 400);
          // GoTrue merges app_metadata keys; keep RMH and other metadata unchanged.
          const { error } = await admin.updateUserById(userId, { app_metadata: { vigia_role: body.role } });
          if (error) return response({ error: error.message }, 400);
        } else {
          const { error } = await admin.deleteUser(userId);
          if (error) return response({ error: error.message }, 400);
        }
        return response({ ok: true });
      }
      default:
        return response({ error: "Acción desconocida" }, 400);
    }
  } catch {
    return response({ error: "No se pudo gestionar los usuarios" }, 500);
  }
});

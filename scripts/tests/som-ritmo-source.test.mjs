import { setConnectionOwner } from "../../src/lib/vigia/account-connections.ts";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { saveRitmoSession, selectRitmoSessionStore } from "../../src/lib/vigia/ritmo-session.ts";

const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.endsWith("/ritmo-chat-source.ts") && specifier === "@/lib/supabase")
      return next("data:text/javascript,export const supabase={auth:{getUser:async()=>({data:{user:{id:'owner',app_metadata:{vigia_role:'admin'}}}})}};", context);
    if (context.parentURL?.includes("/src/lib/vigia/") &&
        /^(?:\.\.\/ritmo(?:-schedule|-session)?|\.\/ritmo-(?:chat|schedule))$/.test(specifier))
      return next(specifier + ".ts", context);
    return next(specifier, context);
  },
});
const { queryRitmoChat } = await import("../../src/lib/vigia/ai/ritmo-chat-source.ts");
hooks.deregister();

test("consulta desde el chat sin abrir Horario; renueva y respeta cuenta y tienda autorizadas", async (t) => {
  const storage = () => {
    const data = new Map();
    return {
      getItem: (key) => data.get(key) ?? null,
      setItem: (key, value) => data.set(key, value),
      removeItem: (key) => data.delete(key),
    };
  };
  globalThis.window = { sessionStorage: storage(), localStorage: storage() };
  setConnectionOwner({ id: "owner", app_metadata: { vigia_role: "admin" } });
  t.after(() => { setConnectionOwner(null); delete globalThis.window; });
  const testAccount = { email: "user@example.test", refreshToken: "demo-refresh" };
  saveRitmoSession("owner", testAccount, false);
  const signal = new AbortController().signal;
  let shops = ["assigned-a", "assigned-b"];
  const calls = t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url.includes("securetoken.googleapis.com")) {
      assert.equal(options.body.get("grant_type"), "refresh_token");
      return Response.json({ id_token: "demo-access", refresh_token: "demo-next", expires_in: "3600" });
    }
    assert.equal(options.headers.Authorization, "Bearer demo-access");
    if (url.includes("/usuarios/")) return Response.json({ fields: {
      activo: { booleanValue: true },
      tiendas: { arrayValue: { values: shops.map((stringValue) => ({ stringValue })) } },
    } });
    assert.match(url, /\/(trabajo|tiendas)\/assigned-b\?/);
    return Response.json({ fields: url.includes("/trabajo/")
      ? { contenido: { stringValue: JSON.stringify({}) } }
      : { nombre: { stringValue: "Sucursal autorizada" } } });
  });
  assert.equal((await queryRitmoChat("other", signal)).status, "connect");
  assert.equal(calls.mock.callCount(), 0);
  assert.equal((await queryRitmoChat("owner", signal)).status, "choose-store");
  assert.equal(calls.mock.callCount(), 2);
  selectRitmoSessionStore("owner", "assigned-b");
  const result = await queryRitmoChat("owner", signal);
  assert.equal(result.status, "ready");
  assert.equal(result.schedule.store, "assigned-b");
  assert.equal(result.account, testAccount.email);
  shops = ["assigned-a", "other"];
  assert.equal((await queryRitmoChat("owner", signal)).status, "choose-store");
  assert.equal(calls.mock.callCount(), 8);
});

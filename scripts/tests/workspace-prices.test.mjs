import { setConnectionOwner } from "../../src/lib/vigia/account-connections.ts";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";
import {
  disconnectWorkspaceExpiryAgent,
  disconnectWorkspacePrices,
  saveWorkspaceExpiryAgent,
  workspaceExpiryAgentSession,
  workspacePriceSession,
  workspaceNoticeAccount,
  workspaceStoreAccount,
  saveWorkspacePriceSession,
  WorkspaceAgentSessionExpired,
} from "../../src/lib/vigia/workspace-session.ts";

// Exercise the production sync without IndexedDB, credentials or live prices.
const source = await readFile(
  new URL("../../src/lib/vigia/workspace-prices.ts", import.meta.url),
  "utf8",
);
const mockDb = `
let db, history;
export function useTestDb(next, log) { db = next; history = log; }
const getDb = () => db;
const addHistory = async (entry) => history.push(entry);
`;
const code = stripTypeScriptTypes(
  source
    .replace('import { addHistory, getDb } from "./db";', mockDb)
    .replace('import { supabase } from "@/lib/supabase";', `
        let supabase = null;
        export function useTestVigiaAuth(next) { supabase = next; }
    `)
    .replace('"./workspace-access"', JSON.stringify(new URL("../../src/lib/vigia/workspace-access.ts", import.meta.url).href))
    .replace('"./workspace-notices"', JSON.stringify(new URL("../../src/lib/vigia/workspace-notices.ts", import.meta.url).href))
    .replace(
      '"./workspace-session"',
      JSON.stringify(new URL("../../src/lib/vigia/workspace-session.ts", import.meta.url).href),
    ),
);
const { applyWorkspacePriceChanges, checkConsumerPrice, connectWorkspacePrices, readWorkspacePriceChanges, readWorkspacePriceHistory, readWorkspacePromotionsPage, readWorkspaceComplaintCounts, requestWorkspaceTable, watchWorkspacePrices, workspacePriceDate, useTestDb, useTestVigiaAuth } =
  await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);

const adminAccount = { owner: "owner", access: "administrator", username: "ampm74", workspaceRole: "gerente_tienda" };
const adminUser = { id: "owner", app_metadata: { vigia_role: "admin" } };
const setTestUser = (user = adminUser) => {
  setConnectionOwner(user);
  useTestVigiaAuth({ auth: {
    getSession: async () => ({ data: { session: { user } } }),
    getUser: async () => ({ data: { user } }),
  } });
};
test.beforeEach(() => setTestUser());

const row = (id, barcode, priceC) => ({ id, barcode, name: id, priceC });
const change = (before, after) => ({ precio_antes: before, precio_despues: after });
function setup(catalog, products) {
  const history = [];
  const writes = [];
  const table = (records, key) => ({
    toArray: async () => records,
    update: async (id, values) => {
      writes.push(id);
      Object.assign(
        records.find((record) => record[key] === id),
        values,
      );
    },
  });
  useTestDb(
    {
      catalog: table(catalog, "barcode"),
      products: table(products, "id"),
      history: {},
      transaction: async (...args) => args.at(-1)(),
    },
    history,
  );
  return { history, writes };
}

test("aplica el precio vigente a todos los registros del mismo código", async () => {
  const catalog = [row("a", "00123", 10)];
  const products = [row("alto", "123", 20), row("bajo", "0123", 12)];
  const { history, writes } = setup(catalog, products);
  const changes = new Map([["123", change(10, 15)]]);

  assert.deepEqual(await applyWorkspacePriceChanges(changes), new Map([["123", 15]]));
  assert.deepEqual(
    catalog.map((p) => p.priceC),
    [15],
  );
  assert.equal(catalog[0].workspacePrice, true);
  assert.deepEqual(
    products.map((p) => p.priceC),
    [15, 15],
  );
  assert.deepEqual(
    history.map((entry) => entry.productId),
    ["alto", "bajo"],
  );
  assert.deepEqual(await applyWorkspacePriceChanges(changes), new Map());
  assert.deepEqual(writes, ["00123", "alto", "bajo"]);
});

test("aplica rebajas y omite los montos inválidos y los códigos desconocidos", async () => {
  const catalog = [row("a", "123", 20), row("b", "567", 25), row("c", "789", 12)];
  const products = [row("bajo", "123", 10), row("sin-precio", "123", undefined)];
  const { writes } = setup(catalog, products);
  const changes = new Map([
    ["123", change(10, 15)],
    ["567", change(25, 20)],
    ["789", change(12, NaN)],
    ["404", change(10, 15)],
  ]);

  assert.deepEqual(
    await applyWorkspacePriceChanges(changes),
    new Map([
      ["123", 15],
      ["567", 20],
    ]),
  );
  assert.deepEqual(
    catalog.map((p) => p.priceC),
    [15, 20, 12],
  );
  assert.deepEqual(
    products.map((p) => p.priceC),
    [15, 15],
  );
  assert.deepEqual(writes, ["123", "bajo", "sin-precio", "567"]);
});

const fakeStorage = () => {
  const data = new Map();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: (key) => data.delete(key),
    values: () => [...data.values()],
  };
};

test("reabrir Vigía reutiliza el token solo cuando se recuerda el dispositivo", async (t) => {
  const localStorage = fakeStorage();
  t.mock.method(globalThis, "fetch", async (url, request) => {
    if (url.endsWith("/rpc/app_login")) {
      assert.equal(JSON.parse(request.body).p_password, "example-password");
      return Response.json({ ok: true, token: "example-session", user: { username: "ampm74", rol: "gerente_tienda" } });
    }
    assert.equal(request.headers["x-sesion"], "example-session");
    return Response.json([]);
  });
  globalThis.window = { localStorage, sessionStorage: fakeStorage() };
  t.after(() => {
    delete globalThis.window;
  });

  await connectWorkspacePrices("example-user", "example-password", true);
  assert.equal(JSON.parse(localStorage.values()[0]).token, "example-session");
  assert.deepEqual(window.sessionStorage.values(), []);
  window.sessionStorage = fakeStorage();
  assert.deepEqual(await readWorkspacePriceHistory(), []);

  disconnectWorkspacePrices();
  assert.equal(workspacePriceSession(), null);
  await connectWorkspacePrices("example-user", "example-password");
  assert.deepEqual(localStorage.values(), []);
  assert.equal(JSON.parse(window.sessionStorage.values()[0]).token, "example-session");
  window.sessionStorage = fakeStorage();
  assert.equal(workspacePriceSession(), null);
});

test("un error temporal conserva la sesión, pero un rechazo la elimina", async (t) => {
  let status = 503;
  t.mock.method(globalThis, "fetch", async (url) =>
    url.endsWith("/rpc/app_login")
      ? Response.json({ ok: true, token: "example-session", user: { username: "ampm74", rol: "gerente_tienda" } })
      : new Response(null, { status }),
  );
  globalThis.window = { localStorage: fakeStorage(), sessionStorage: fakeStorage() };
  t.after(() => {
    delete globalThis.window;
  });

  await connectWorkspacePrices("example-user", "example-password", true);
  await assert.rejects(readWorkspacePriceHistory(), /No se pudo leer/);
  assert.equal(workspacePriceSession(), "example-session");
  status = 401;
  await assert.rejects(readWorkspacePriceHistory(), /venció/);
  assert.equal(workspacePriceSession(), null);

  // Una respuesta tardía de otra sesión no desconecta la nueva.
  await connectWorkspacePrices("example-user", "example-password", true);
  disconnectWorkspacePrices("old-token");
  assert.equal(workspacePriceSession(), "example-session");
});

test("la sesión de agente se recuerda solo para su usuario y se borra al vencer", async (t) => {
  const agent = { token: "example-agent-token", storeCode: "AMPM74" };
  let status = 503;
  t.mock.method(globalThis, "fetch", async (url, request) => {
    if (url.endsWith("/rpc/app_login")) return Response.json({ ok: true, token: "admin-token", user: { username: "ampm74", rol: "gerente_tienda" } });
    assert.equal(request.headers["x-sesion"], agent.token);
    return new Response(null, { status });
  });
  globalThis.window = { localStorage: fakeStorage(), sessionStorage: fakeStorage() };
  t.after(() => { delete globalThis.window; });
  await connectWorkspacePrices("example-user", "example-password", true);
  assert.ok(saveWorkspaceExpiryAgent("owner", agent));
  window.sessionStorage = fakeStorage();
  assert.deepEqual(workspaceExpiryAgentSession("owner"), agent);
  assert.equal(workspaceExpiryAgentSession("another-user"), null);

  const load = () => requestWorkspaceTable("tiendas", new URLSearchParams(), agent.token, undefined, "agent");
  await assert.rejects(load());
  assert.deepEqual(workspaceExpiryAgentSession("owner"), agent);
  status = 401;
  await assert.rejects(load(), WorkspaceAgentSessionExpired);
  assert.equal(workspaceExpiryAgentSession("owner"), null);
  assert.equal(workspacePriceSession(), "admin-token");

  saveWorkspaceExpiryAgent("owner", { ...agent, token: "new-token" });
  await assert.rejects(load(), WorkspaceAgentSessionExpired);
  assert.equal(workspaceExpiryAgentSession("owner")?.token, "new-token");
  disconnectWorkspaceExpiryAgent();
  assert.equal(workspaceExpiryAgentSession("owner"), null);
});

test("la cuenta de escritura se liga al token activo y al dueño de Vigía", (t) => {
  const memory = () => {
    const values = new Map();
    return { getItem: (key) => values.get(key), setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key) };
  };
  globalThis.window = { sessionStorage: memory(), localStorage: memory() };
  t.after(() => delete globalThis.window);
  assert.equal(saveWorkspacePriceSession("session-old", false), false);
  assert.equal(workspacePriceSession(), null);
  assert.equal(workspaceNoticeAccount("owner"), null);
  saveWorkspacePriceSession("session-new", true, { ...adminAccount, workspaceUserId: "42" });
  assert.deepEqual(workspaceNoticeAccount("owner"), { owner: "owner", token: "session-new", workspaceUserId: "42" });
  assert.equal(workspaceNoticeAccount("other"), null);
  disconnectWorkspacePrices("session-old");
  assert.equal(workspacePriceSession(), "session-new");
  disconnectWorkspacePrices("session-new");
  assert.equal(workspaceNoticeAccount("owner"), null);
});

test("verificar la conexión conserva el perfil de tienda aunque no haya ID de avisos", async (t) => {
  const memory = () => {
    const values = new Map();
    return { getItem: (key) => values.get(key), setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key) };
  };
  globalThis.window = { sessionStorage: memory(), localStorage: memory() };
  const user = adminUser;
  useTestVigiaAuth({ auth: {
    getSession: async () => ({ data: { session: { user } } }),
    getUser: async () => ({ data: { user } }),
  } });
  t.after(() => { delete globalThis.window; useTestVigiaAuth(null); });
  saveWorkspacePriceSession("old-token", false, adminAccount);
  let success = false;
  t.mock.method(globalThis, "fetch", async (input) => {
    assert.match(String(input), /app_login$/);
    return success
      ? Response.json({ ok: true, token: "new-token", user: { username: "ampm74", rol: "gerente_tienda" } })
      : Response.json({ ok: false });
  });
  await assert.rejects(connectWorkspacePrices("ampm74", "test-only"));
  assert.equal(workspacePriceSession(), "old-token");
  success = true;
  await connectWorkspacePrices("ampm74", "test-only");
  assert.deepEqual(workspaceStoreAccount("owner"), {
    owner: "owner", token: "new-token", access: "administrator", username: "ampm74", workspaceRole: "gerente_tienda",
  });
  assert.equal(workspaceNoticeAccount("owner"), null);
  assert.equal(workspaceStoreAccount("other-owner"), null);
});

test("la consulta fresca toma el cambio de hoy y conserva los otros precios", async (t) => {
  globalThis.window = { localStorage: fakeStorage(), sessionStorage: fakeStorage() };
  t.after(() => delete globalThis.window);
  saveWorkspacePriceSession("example-session", false, adminAccount);
  const catalog = [row("botella", "123", 55), row("lata", "222", 46), row("otro", "333", 20)];
  const { writes } = setup(catalog, []);
  const today = workspacePriceDate();
  t.mock.method(globalThis, "fetch", async (url, request) => {
    assert.equal(new URL(url).searchParams.get("offset"), "0");
    assert.equal(request.headers["x-sesion"], "example-session");
    assert.equal(request.cache, "no-store");
    return Response.json([
      { fecha: today, cod: "000123", precio_antes: 55, precio_despues: 59 },
      { fecha: today, cod: "222", precio_antes: 46, precio_despues: 49 },
      { fecha: workspacePriceDate(Date.now() - 86400000), cod: "123", precio_antes: 53, precio_despues: 55 },
    ]);
  });
  assert.deepEqual(await applyWorkspacePriceChanges(await readWorkspacePriceChanges()), new Map([["123", 59], ["222", 49]]));
  assert.deepEqual(catalog.map((entry) => entry.priceC), [59, 49, 20]);
  assert.deepEqual(writes, ["123", "222"]);
});

test("el refresco arranca sin tocar un botón y se suspende si la pantalla se oculta", (t) => {
  const page = new EventTarget();
  const browser = new EventTarget();
  page.visibilityState = "visible";
  let now = 0;
  let tick;
  let timerCleared = false;
  browser.setInterval = (callback, interval) => {
    assert.equal(interval, 120_000);
    tick = callback;
    return 1;
  };
  browser.clearInterval = (id) => { timerCleared = id === 1; };
  globalThis.document = page;
  globalThis.window = browser;
  t.after(() => { delete globalThis.document; delete globalThis.window; });
  t.mock.method(Date, "now", () => now);
  let calls = 0;
  const stop = watchWorkspacePrices(() => calls++);
  assert.equal(calls, 1);
  browser.dispatchEvent(new Event("focus"));
  assert.equal(calls, 1);
  now += 120_000;
  page.visibilityState = "hidden";
  tick();
  assert.equal(calls, 1);
  page.visibilityState = "visible";
  page.dispatchEvent(new Event("visibilitychange"));
  assert.equal(calls, 2);
  now += 120_000;
  tick();
  assert.equal(calls, 3);
  stop();
  now += 120_000;
  browser.dispatchEvent(new Event("online"));
  assert.equal(calls, 3);
  assert.equal(timerCleared, true);
});

test("descarta una respuesta de precios cuando cambia la sesión", async (t) => {
  globalThis.window = { localStorage: fakeStorage(), sessionStorage: fakeStorage() };
  t.after(() => delete globalThis.window);
  saveWorkspacePriceSession("old-session", false, adminAccount);
  t.mock.method(globalThis, "fetch", async () => {
    saveWorkspacePriceSession("new-session", false, adminAccount);
    return Response.json([{ cod: "123", precio_antes: 55, precio_despues: 59 }]);
  });
  await assert.rejects(readWorkspacePriceHistory(), /Volvé a conectar/);
  assert.equal(workspacePriceSession(), "new-session");
});

test("consulta el último precio por código aunque el cambio sea de hace ocho días", async (t) => {
  globalThis.window = { localStorage: fakeStorage(), sessionStorage: fakeStorage() };
  t.after(() => { delete globalThis.window; });
  saveWorkspacePriceSession("mock-session", false, adminAccount);
  const today = Date.parse("2026-12-08T18:00:00Z");
  t.mock.method(Date, "now", () => today);
  const old = { cod: "0123", fecha: "2026-11-30", precio_despues: 280, descripcion: "Producto" };
  let rows = [old];
  t.mock.method(globalThis, "fetch", async (url) => {
    const query = new URL(url).searchParams;
    assert.equal(query.get("fecha"), "lte.2026-12-08");
    assert.match(query.get("cod"), /(?:^|,)0123,/);
    return Response.json(rows);
  });
  assert.deepEqual(await checkConsumerPrice("123"),
    { amount: 280, source: "workspace", at: today, name: "Producto" });
  rows = [old, { ...old, precio_despues: 290 }];
  assert.equal(await checkConsumerPrice("123"), null);
  rows = [];
  assert.equal(await checkConsumerPrice("123"), null);
});

test("un empleado conecta PM, conserva los precios y no envía consultas administrativas", async (t) => {
  globalThis.window = { localStorage: fakeStorage(), sessionStorage: fakeStorage() };
  t.after(() => delete globalThis.window);
  setTestUser({ id: "owner", app_metadata: { vigia_role: "employee", rmh_store: "A74" } });
  let role = "gerente_tienda";
  const calls = t.mock.method(globalThis, "fetch", async (url) => {
    if (String(url).endsWith("/rpc/app_login"))
      return Response.json({ ok: true, token: "user-token", user: { username: "PM74", rol: role } });
    assert.match(String(url), /precio_cambios/);
    return Response.json([]);
  });
  await assert.rejects(connectWorkspacePrices("AMPM74","test-secret"), /colaboradores/);
  assert.equal(calls.mock.callCount(),0);
  await assert.rejects(connectWorkspacePrices("PM74","test-secret"), /rol/);
  role = "turno_pm";
  await connectWorkspacePrices("PM74","test-secret");
  assert.equal(workspaceNoticeAccount("owner"),null);
  assert.deepEqual(await readWorkspacePriceHistory(),[]);
  const before = calls.mock.callCount();
  await assert.rejects(requestWorkspaceTable("localizacion_registros",new URLSearchParams({select:"hora_real"}),"user-token"),/habilitada/);
  await assert.rejects(requestWorkspaceTable("precio_cambios",new URLSearchParams({select:"*"}),"user-token"),/habilitada/);
  assert.equal(calls.mock.callCount(),before);
});

test("promos de colaboradores: solo la consulta de promociones y sin ofertas de otra tienda", async (t) => {
  globalThis.window = { localStorage: fakeStorage(), sessionStorage: fakeStorage() };
  t.after(() => delete globalThis.window);
  setTestUser({id:"owner",app_metadata:{vigia_role:"employee",rmh_store:"A74"}});
  assert.ok(saveWorkspacePriceSession("promo-test",false,{owner:"owner",access:"employee",workspaceRole:"turno_pm",username:"PM74"}));
  const offer={cod:"10",desc:"Café",desde:"2026-12-10",hasta:"2026-12-12",precio:40,oferta:30};
  let denied=false;
  const fetcher=t.mock.method(globalThis,"fetch",async (url,req)=>{
    assert.match(String(url),/rpc\/pagina_datos_ver$/);
    assert.deepEqual(JSON.parse(req.body),{p_pagina:"promociones"});
    if(denied) return new Response(null,{status:403});
    return Response.json({ofertas:[{...offer,tienda:"AMPM74",admin_notes:"no"},
      {...offer,cod:"11",tienda:"AMPM75"},{...offer,cod:"12"}],qd:[],
      planilla:{salary:1050}});
  });
  assert.deepEqual(await readWorkspacePromotionsPage("promo-test"),{ofertas:[offer,{...offer,cod:"12"}],qd:[],vencidas:[]});
  await assert.rejects(readWorkspaceComplaintCounts("promo-test","AMPM74"),/habilitada/);
  assert.equal(fetcher.mock.callCount(),1);
  denied=true;
  await assert.rejects(readWorkspacePromotionsPage("promo-test"));
  assert.equal(workspacePriceSession(),"promo-test");
});

test("Workspace recuerda precios, promos y agente por dueño, rol y tienda activos", (t) => {
  globalThis.window = { localStorage: fakeStorage(), sessionStorage: fakeStorage() };
  t.after(() => { setConnectionOwner(null); delete globalThis.window; });
  const employee = { id: "employee", app_metadata: { rmh_store: "A74" } };
  const employeeAccount = { owner: employee.id, access: "employee", username: "PM74", workspaceRole: "turno_pm" };
  const agent = { token: "agent-admin", storeCode: "AMPM74" };
  window.localStorage.setItem("vigia-workspace-price-session", JSON.stringify({ ...adminAccount, token: "legacy" }));
  assert.equal(workspacePriceSession(), "legacy");
  assert.ok(saveWorkspaceExpiryAgent(adminUser.id, agent));
  setConnectionOwner(null);
  assert.equal(workspacePriceSession(), null);
  assert.equal(workspaceExpiryAgentSession(adminUser.id), null);
  setConnectionOwner(employee);
  assert.equal(workspaceStoreAccount(adminUser.id), null);
  assert.equal(saveWorkspacePriceSession("admin-token", true, adminAccount), false);
  assert.ok(saveWorkspacePriceSession("employee-token", true, employeeAccount));
  assert.equal(workspacePriceSession(), "employee-token");
  assert.equal(workspaceNoticeAccount(employee.id), null);
  setConnectionOwner({ ...employee, app_metadata: { rmh_store: "A75" } });
  assert.equal(workspacePriceSession(), null);
  setConnectionOwner(adminUser);
  assert.equal(workspacePriceSession(), "legacy");
  assert.deepEqual(workspaceExpiryAgentSession(adminUser.id), agent);
  disconnectWorkspacePrices();
  disconnectWorkspaceExpiryAgent();
  assert.ok(saveWorkspacePriceSession("temporary", false, adminAccount));
  setConnectionOwner(null);
  setConnectionOwner(adminUser);
  assert.equal(workspacePriceSession(), null);
  setConnectionOwner(employee);
  assert.equal(workspacePriceSession(), "employee-token");
});

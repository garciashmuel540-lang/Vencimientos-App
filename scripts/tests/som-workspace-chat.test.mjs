import { setConnectionOwner } from "../../src/lib/vigia/account-connections.ts";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const vigia = new URL("../../src/lib/vigia/", import.meta.url).href;
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === vigia + "workspace-prices.ts" && specifier === "@/lib/supabase") {
      return next("data:text/javascript,export const supabase={auth:{getSession:async()=>({data:{session:{user:{id:JSON.parse(window.sessionStorage.getItem()).owner,app_metadata:{vigia_role:'admin'}}}}})}};", context);
    }
    if (context.parentURL === vigia + "workspace-prices.ts" && specifier === "./db") {
      return next(
        "data:text/javascript,export function addHistory(){} export function getDb(){}",
        context,
      );
    }
    if (context.parentURL?.startsWith(vigia) && /^\.{1,2}\/[\w/-]+$/.test(specifier)) {
      return next(`${specifier}.ts`, context);
    }
    return next(specifier, context);
  },
});
const { streamWorkspaceChat, workspaceAttendanceDay, workspaceBlackDay, workspaceChatScope } =
  await import("../../src/lib/vigia/ai/workspace-chat.ts");
hook.deregister();

const fixtures = {
  tiendas: [{ id: "tienda", nombre: "AMPM74", zona_id: null, formato_tienda: null }],
  inventario_categorias: [
    { id: "1", nombre: "Alimentos", dia_semana: 1 },
    { id: "2", nombre: "Chocolates", dia_semana: 2 },
    { id: "3", nombre: "Galletas", dia_semana: 2 },
    { id: "4", nombre: "Aseo Personal", dia_semana: 4 },
  ],
  inventario_registros: [],
  precio_cambios: [
    {
      descripcion: "Jugo de naranja",
      precio_antes: 77,
      precio_despues: 80,
      fecha: "2026-12-04",
      cod: "12",
    },
  ],
  pizarra: [{ texto: "Aviso de ejemplo", created_at: "2026-12-04T13:00:00Z" }],
  pagina_datos_ver: { ofertas: [], qd: [] },
  semaforo_agentes: [{ id: "agent", nombre: "Agente de prueba", turno: "AM" }],
  semaforo_registros_gondola: [{ agente_id: "agent", actividad: "limpieza" }],
  "arranque-api": {
    filas: [
      { tienda: "AMPM99", tarea: "semaforo", data: { inicio: { n: 0, h: "08:00" } } },
      { tienda: "AMPM74", tarea: "rop", data: { completo: true } },
      {
        tienda: "AMPM74",
        tarea: "semaforo",
        data: {
          inicio: { n: 5, h: "08:00" },
          ultimo: { n: 9, h: "18:00" },
          cierre: { n: 3, h: "17:00" },
          corregidos: 3,
          nuevos: 1,
          items: [
            ["001", "Café de prueba", -3],
            ["002", "Pan de prueba", -1],
          ],
        },
      },
    ],
  },
};

function mockWorkspace(t, overrides = {}) {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-04T15:00:00Z") });
  const calls = { tables: [], days: [], queries: [] };
  const account = {owner:"fixture-owner",access:"administrator",username:"ampm74",
    workspaceRole:"gerente_tienda",token:"session-test"};
  const saved = {...account,...(overrides.session ? JSON.parse(overrides.session) : {})};
  const storage = { getItem: () => JSON.stringify(saved) };
  globalThis.window = { sessionStorage: storage };
  setConnectionOwner({ id: saved.owner, app_metadata: { vigia_role: "admin" } });
  t.after(() => { setConnectionOwner(null); delete globalThis.window; });
  t.mock.method(globalThis, "fetch", async (input, init) => {
    const table = new URL(input).pathname.split("/").at(-1);
    calls.tables.push(table);
    calls.queries.push(Object.fromEntries(new URL(input).searchParams));
    if (table === "arranque-api") {
      assert.equal(init.method, "POST");
      assert.equal(init.headers["x-sesion"], "session-test");
      const payload = JSON.parse(init.body);
      assert.deepEqual(payload.tiendas, ["AMPM74"]);
      assert.equal(payload.action, "chk_dia");
      calls.days.push(payload.dia);
      const result = overrides[table];
      if (typeof result === "function") return result(payload.dia);
    }
    const result = overrides[table];
    if (typeof result === "function") return result(new URL(input).searchParams, init);
    return Response.json(result ?? fixtures[table] ?? []);
  });
  return calls;
}

async function answer(question, previous, day) {
  const scope = workspaceChatScope(question, previous);
  assert.ok(scope);
  return (await Array.fromAsync(streamWorkspaceChat(scope, question, day))).join("");
}

test("reconoce los temas en el orden pedido y deja pasar las preguntas de Vigía", () => {
  assert.deepEqual(workspaceChatScope("¿Precios e inventario de Workspace?"), [
    "precios",
    "inventario",
  ]);
  assert.deepEqual(workspaceChatScope("¿Mensajes de la pizarra de Workspace?"), ["pizarra"]);
  assert.deepEqual(workspaceChatScope("¿Inventario de Food Service en Workspace?"), [
    "food-service",
  ]);
  assert.deepEqual(workspaceChatScope("¿Y del inventario?", ["pizarra"]), ["inventario"]);
  assert.deepEqual(workspaceChatScope("¿Y las atrasadas?", ["inventario"]), ["inventario"]);
  assert.equal(workspaceChatScope("¿Y qué se vence esta semana?", ["inventario"]), null);
  assert.equal(workspaceChatScope("Mostrame el inventario de Vigía", ["precios"]), null);
});

test("una pregunta ambigua no consulta datos ni vuelca un reporte", async (t) => {
  const calls = mockWorkspace(t);
  assert.match(await answer("Workspace"), /¿Qué querés revisar en Workspace\?/);
  assert.deepEqual(calls.tables, []);
});

test("el inventario de hoy muestra solo las categorías de hoy y permite ver las atrasadas por día", async (t) => {
  const calls = mockWorkspace(t);
  const today = await answer("¿Qué categorías me faltan hoy en el inventario de Workspace?");
  assert.match(today, /^### Inventario\n\n\*\*1 de 1\*\*/);
  assert.match(today, /\n- Aseo Personal/);
  assert.doesNotMatch(today, /Atrasadas|Chocolates|Food Service/);

  const overdue = await answer("¿Y las atrasadas?", ["inventario"]);
  assert.match(
    overdue,
    /- \*\*Martes \(1\)\*\*\n  - Alimentos\n- \*\*Miércoles \(2\)\*\*\n  - Chocolates\n  - Galletas/,
  );
  assert.doesNotMatch(overdue, /Aseo Personal/);
  assert.deepEqual(
    [...new Set(calls.tables)],
    ["tiendas", "inventario_categorias", "inventario_registros"],
  );
});

test("las preguntas de varios temas mantienen su orden y el resumen general solo da cifras", async (t) => {
  mockWorkspace(t);
  const twoTopics = await answer("¿Precios e inventario de Workspace?");
  assert.deepEqual(twoTopics.match(/^### .+$/gm), ["### Cambios de precio", "### Inventario"]);
  assert.match(twoTopics, /- \*\*Jugo de naranja\*\*/);

  const overview = await answer("Dame un resumen de Workspace");
  assert.match(
    overview,
    /- \*\*Inventario\*\* · \*\*1 de 1\*\* categorías pendientes de hoy\. \*\*3\*\* categorías atrasadas\./,
  );
  assert.deepEqual(overview.match(/^### .+$/gm), ["### Resumen de Workspace"]);
  assert.equal(overview.match(/^- /gm).length, 8);
  assert.match(overview, /Semáforo negro del Checklist\*\* · \*\*3 productos en negro/);
  assert.doesNotMatch(overview, /Jugo de naranja|Alimentos|Aviso de ejemplo|Café de prueba/);
});

test("la pregunta de la captura lee el Semáforo negro de RMH y usa el corte del Checklist", async (t) => {
  const calls = mockWorkspace(t);
  assert.deepEqual(workspaceChatScope("¿Cómo va el check-list?"), ["checklist"]);
  assert.deepEqual(
    workspaceChatScope("Semáforo de agentes en cero y Semáforo negro de Workspace"),
    ["semaforo", "semaforo-negro"],
  );
  const output = await answer("En semáforo negro en el check list como estamos ?");
  assert.match(
    output,
    /^### Semáforo negro del Checklist\n\n\*\*3 productos en negro\*\* en RMH · cierre de las 17:00 del 2026-12-04/,
  );
  assert.match(output, /Inicio: 5 · Corregidos: 3 · Nuevos: 1/);
  assert.match(output, /Checklist al cierre:\*\* meta cumplida/);
  assert.doesNotMatch(output, /agentes|Café de prueba|9 productos/);
  assert.deepEqual(calls.tables, ["tiendas", "arranque-api"]);
  assert.deepEqual(calls.days, ["2026-12-04"]);

  const both = await answer("¿Cómo van el Semáforo de agentes y el Semáforo negro?");
  assert.match(both, /### Semáforo de agentes\n\n\*\*20% de cumplimiento\*\*/);
  assert.match(both, /### Semáforo negro del Checklist\n\n\*\*3 productos en negro\*\*/);
});

test("los seguimientos conservan el día y muestran únicamente el detalle respaldado por Workspace", async (t) => {
  const calls = mockWorkspace(t);
  const previous = workspaceChatScope("Semáforo negro de ayer");
  const earlier = workspaceBlackDay("Semáforo negro de ayer");
  assert.deepEqual(earlier, { date: "2026-12-03" });
  const output = await answer(
    "¿Y cuáles son?",
    previous,
    workspaceBlackDay("¿Y cuáles son?", earlier.date),
  );
  assert.match(
    output,
    /Productos que siguen en negro\n\n- \*\*Café de prueba\*\* · Disponible: -3/,
  );
  assert.match(output, /Se muestran 2 de 3 productos en negro/);
  assert.deepEqual(calls.days, ["2026-12-03"]);
  const corrections = await answer("¿Cuántos se corrigieron?", previous, earlier);
  assert.match(corrections, /\*\*Corregidos: 3\.\*\*/);
  assert.doesNotMatch(corrections, /Café de prueba/);
});

test("distingue una lectura faltante de una medición en cero", async (t) => {
  const calls = mockWorkspace(t, { "arranque-api": { filas: [] } });
  const output = await answer("¿Cuántos productos están en negro?");
  assert.match(output, /no muestra una medición de RMH/);
  assert.match(output, /7 días anteriores/);
  assert.doesNotMatch(output, /0 productos|meta cumplida/);
  assert.equal(calls.days.length, 8);
});

test("una medición en cero antes del cierre informa el dato provisional", async (t) => {
  const calls = mockWorkspace(t, {
    "arranque-api": {
      filas: [
        {
          tienda: "AMPM74",
          tarea: "semaforo",
          data: {
            inicio: { n: 0, h: "08:00" },
            ultimo: { n: 0, h: "12:00" },
            corregidos: 0,
            nuevos: 0,
          },
        },
      ],
    },
  });
  const output = await answer("¿Cómo va el Semáforo negro?");
  assert.match(output, /0 productos en negro.*última lectura a las 12:00/);
  assert.match(output, /Falta la confirmación del cierre/);
  assert.deepEqual(calls.days, ["2026-12-04"]);
});

test("si hoy aún no hay datos, muestra la lectura anterior más reciente con su fecha", async (t) => {
  const calls = mockWorkspace(t, {
    "arranque-api": (day) =>
      Response.json(day === "2026-12-02" ? fixtures["arranque-api"] : { filas: [] }),
  });
  const output = await answer("Como está el semáforo negro en el workspace?");
  assert.match(output, /no muestra una medición de RMH para el 2026-12-04/);
  assert.match(output, /Última lectura disponible/);
  assert.match(output, /3 productos en negro.*cierre de las 17:00 del 2026-12-02/);
  assert.deepEqual(calls.days, ["2026-12-04", "2026-12-03", "2026-12-02"]);

  const earlier = await answer("Semáforo negro de ayer");
  assert.match(earlier, /no muestra una medición de RMH para el 2026-12-03/);
  assert.doesNotMatch(earlier, /Última lectura disponible|3 productos/);
  assert.deepEqual(calls.days.slice(3), ["2026-12-03"]);
});

test("informa la lectura inicial de hoy si aún no hay otra medición", async (t) => {
  const calls = mockWorkspace(t, {
    "arranque-api": {
      filas: [
        {
          tienda: "AMPM74",
          tarea: "semaforo",
          data: { inicio: { n: 2, h: "07:00" } },
        },
      ],
    },
  });
  const output = await answer("¿Cómo va el Semáforo negro?");
  assert.match(output, /2 productos en negro.*lectura inicial de las 07:00/);
  assert.match(output, /Corregidos: sin dato/);
  assert.doesNotMatch(output, /Última lectura disponible|meta cumplida/);
  assert.deepEqual(calls.days, ["2026-12-04"]);
});

test("no interpreta un fallo del servicio de hoy como ausencia de medición", async (t) => {
  const calls = mockWorkspace(t, {
    "arranque-api": () => Response.json({}, { status: 503 }),
  });
  const output = await answer("¿Cómo va el Semáforo negro?");
  assert.match(output, /Workspace no devolvió los datos de esta consulta/);
  assert.doesNotMatch(output, /no muestra una medición|Última lectura disponible/);
  assert.deepEqual(calls.days, ["2026-12-04"]);
});

test("asistencia resume entradas y salidas del día solicitado", async t => {
  const calls = mockWorkspace(t, {localizacion_registros: [{tipo:"entrada"}, {tipo:"entrada"}, {tipo:"salida"}]});
  const response = await answer("¿Cómo está la asistencia de ayer?");
  assert.match(response, /2026-12-03.*2 entradas.*1 salida/);
  assert.deepEqual(calls.tables, ["tiendas", "localizacion_registros"]);
});

const attendanceFixture = {
  session: JSON.stringify({
    owner: "owner-test", workspaceRole: "gerente_tienda", username: "ampm74", token: "session-test",
  }),
  localizacion_registros: [
    { tipo: "entrada", agente_id: "1", hora_real: "2026-12-04T13:15:00Z", turno: "AM" },
    { tipo: "entrada", agente_id: "2", hora_real: "2026-12-04T13:45:00Z", turno: "AM" },
    { tipo: "salida", agente_id: "3", hora_real: "2026-12-04T16:30:00Z", turno: "AM" },
  ],
  semaforo_agentes: [
    { id: "1", nombre: "Agente Ejemplo Uno" },
    { id: "2", nombre: "Agente Ejemplo Dos" },
    { id: "3", nombre: "Agente Ejemplo Tres" },
  ],
};

async function attendance(question, owner = "owner-test", previousDate) {
  return (await Array.fromAsync(streamWorkspaceChat(["asistencia"], question, undefined,
    undefined, undefined, owner, undefined, undefined, workspaceAttendanceDay(question, previousDate)))).join("");
}

test("quiénes han marcado entrada: usa las fuentes del portal y muestra nombre, hora de Nicaragua y turno", async t => {
  const calls = mockWorkspace(t, attendanceFixture);
  const question = "Quienes han marcado entrada hoy en workspace";
  assert.deepEqual(workspaceChatScope(question), ["asistencia"]);
  assert.deepEqual(workspaceChatScope("¿Quién marcó entrada hoy?"), ["asistencia"]);
  const output = await attendance(question);
  assert.match(output, /Agente Ejemplo Uno.*7:15.*Turno AM/);
  assert.match(output, /Agente Ejemplo Dos.*7:45.*Turno AM/);
  assert.doesNotMatch(output, /Agente Ejemplo Tres/);
  assert.deepEqual(calls.tables, ["tiendas", "localizacion_registros", "semaforo_agentes"]);
  assert.deepEqual(calls.queries[1], {
    select: "tipo,agente_id,hora_real,turno", tienda_id: "eq.tienda", fecha: "eq.2026-12-04",
    order: "hora_real.asc", limit: "500",
  });
  assert.equal(calls.queries[2].select, "id,nombre");
  assert.equal(calls.queries[2].tienda_id, "eq.tienda");
});

test("una consulta solo de cantidad no pide nombres ni horarios", async t => {
  const calls = mockWorkspace(t, attendanceFixture);
  assert.match(await attendance("¿Cuántas entradas figuran hoy en asistencia?"), /2 entradas/);
  assert.deepEqual(calls.tables, ["tiendas", "localizacion_registros"]);
  assert.equal(calls.queries[1].select, "tipo");
});

test("asistencia conserva la fecha del hilo y no consulta otra tienda", async t => {
  const calls = mockWorkspace(t, attendanceFixture);
  assert.deepEqual(workspaceChatScope("¿Y las salidas?", ["asistencia"]), ["asistencia"]);
  assert.equal(workspaceChatScope("¿Y mi horario?", ["asistencia"]), null);
  const output = await attendance("¿Y las salidas?", "owner-test", "2026-12-03");
  assert.match(output, /Agente Ejemplo Tres.*10:30/);
  assert.doesNotMatch(output, /Agente Ejemplo Uno/);
  assert.equal(calls.queries[1].fecha, "eq.2026-12-03");
  assert.match(await attendance("¿Quién marcó entrada en tienda 75?"), /solo consulta/);
  assert.equal(calls.tables.filter(table => table === "localizacion_registros").length, 1);
});

test("sin cuenta de gerencia vinculada al usuario solo usa datos agregados", async t => {
  const calls = mockWorkspace(t, attendanceFixture);
  const output = await attendance("¿Quién marcó entrada hoy?", "otro-usuario");
  assert.match(output, /No pude verificar un permiso de gerencia/);
  assert.doesNotMatch(output, /Agente Ejemplo Uno/);
  assert.deepEqual(calls.tables, ["tiendas", "localizacion_registros"]);
  assert.equal(calls.queries[1].select, "tipo");
});

test("no inventa nombres ni confunde falta de marcaje con ausencias", async t => {
  const calls = mockWorkspace(t, {
    ...attendanceFixture, semaforo_agentes: [attendanceFixture.semaforo_agentes[0]],
  });
  const output = await attendance("¿Quiénes marcaron entrada hoy?");
  assert.match(output, /Agente Ejemplo Uno/);
  assert.match(output, /No pude verificar el nombre en 1 de estos marcajes/);
  assert.match(await attendance("¿Quiénes no marcaron entrada hoy?"), /No puedo concluir que alguien faltó/);
  assert.equal(calls.tables.filter(table => table === "semaforo_agentes").length, 1);
});

test("consultar la Pizarra solo asocia avisos mostrados y no los marca como vistos", async (t) => {
  const calls = mockWorkspace(t, {
    tiendas: [{ id: "7", nombre: "AMPM74", zona_id: null }],
    pizarra: [{ id: "12", texto: "Aviso de ejemplo", created_at: "2026-12-04T13:00:00Z" }],
  });
  const seen = [];
  const text = (await Array.fromAsync(streamWorkspaceChat(["pizarra"], "Mostrame la pizarra",
    undefined, undefined, (rows, token) => seen.push({ rows, token })))).join("");
  assert.match(text, /Aviso 1/);
  assert.deepEqual(seen, [{ token: "session-test", rows: [{
    id: "12", storeId: "7", text: "Aviso de ejemplo", createdAt: "2026-12-04T13:00:00Z",
  }]}]);
  assert.deepEqual(calls.tables, ["tiendas", "pizarra"]);
});

test("el aviso más reciente no busca las palabras de la pregunta ni mezcla otros avisos", async (t) => {
  const calls = mockWorkspace(t, {
    session: JSON.stringify({ token: "session-test", owner: "owner-test", workspaceUserId: "42",
      username: "ampm74", workspaceRole: "gerente_tienda", zoneId: "33" }),
    tiendas: [{ id: "7", nombre: "AMPM74", zona_id: null }],
    pizarra: (params) => Response.json(params.get("zona_id") === "eq.33" ? [
      { id: "20", texto: "Inventario de cierre de prueba", created_at: "2026-12-04T13:00:00Z" },
      { id: "19", texto: "Conteo anterior de prueba", created_at: "2026-12-03T13:00:00Z" },
    ] : []),
  });
  for (const question of ["Mostrame el aviso más reciente de la pizarra del workspace",
    "¿Cuál es el último aviso de la Pizarra?"]) {
    const scope = workspaceChatScope(question);
    assert.deepEqual(scope, ["pizarra"]);
    const sources = [];
    const result = (await Array.fromAsync(streamWorkspaceChat(scope, question, undefined,
      undefined, undefined, "owner-test", undefined, source => sources.push(source)))).join("");
    assert.match(result, /Inventario de cierre de prueba/);
    assert.doesNotMatch(result, /Conteo anterior de prueba|No encontré avisos/);
    assert.deepEqual(sources[0].capture, { accountId: "42", anchor: "Inventario de cierre de prueba",
      publishedAt: "2026-12-04T13:00:00.000Z" });
  }
  assert.equal(calls.queries.filter(query => query.zona_id === "eq.33").length, 2);
});

test("el recorte de un aviso con solo una imagen se vincula a la publicación y la cuenta", async (t) => {
  const attachment = "https://ezjofbioyuodoblrujmm.supabase.co/storage/v1/object/public/workspace-images/pizarra/33/aviso.png";
  mockWorkspace(t, {
    session: JSON.stringify({ token: "session-test", owner: "owner-test", workspaceUserId: "42" }),
    pizarra: [{ id: "20", texto: null, imagen_url: attachment, created_at: "2026-12-04T13:00:00Z" }],
  });
  const question = "¿Cuál es el último aviso de la Pizarra?";
  const sources = [];
  const reply = owner => Array.fromAsync(streamWorkspaceChat(["pizarra"], question, undefined,
    undefined, undefined, owner, undefined, source => sources.push(source)));
  assert.match((await reply("owner-test")).join(""), /Aviso con adjunto de Workspace/);
  assert.deepEqual(sources[0].capture, { accountId: "42", anchor: "", attachment,
    publishedAt: "2026-12-04T13:00:00.000Z" });
  await reply("otro-owner");
  assert.equal(sources[1].capture, undefined);
});

test("Pizarra distingue una fuente vacía de una búsqueda sin coincidencias", async (t) => {
  mockWorkspace(t, { pizarra: [] });
  const result = await answer("Mostrame el aviso más reciente de la pizarra del workspace");
  assert.match(result, /Workspace no devolvió avisos activos visibles/);
  assert.doesNotMatch(result, /avisos coincidentes/);
});

test("la pregunta exacta de meta de Hot Dog no consulta inventario de Food Service", async (t) => {
  const q = "Según Workspace, ¿cuántos hot dogs se esperan hoy en A74?";
  assert.deepEqual(workspaceChatScope(q), ["hot-dog"]);
  assert.deepEqual(workspaceChatScope("¿Y mañana?", ["hot-dog"]), ["hot-dog"]);
  assert.deepEqual(workspaceChatScope("¿Cuántos esperan vender en la tienda A74?", ["hot-dog"]), ["hot-dog"]);
  assert.deepEqual(workspaceChatScope("Inventario de hot dog en Workspace"), ["food-service"]);

  const dates = { dias: 29, desde: "2026-11-02", generado: "2026-11-30 10:00:00" };
  const daily = Array.from({length: 29}, (_, i) => i >= 7 && i < 14 ? 8 : 4).join(";");
  const calls = mockWorkspace(t, {
    paginas_datos: [{ data: {...dates, tiendas: [{c: "AMPM74", h: daily}]} }],
  });
  const identity = { owner: "vigia-test", access: "administrator", token: "session-test", workspaceRole: "gerente_tienda", username: "ampm74" };
  window.sessionStorage.getItem = () => JSON.stringify(identity);
  setConnectionOwner({ id: identity.owner, app_metadata: { vigia_role: "admin" } });

  const reply = (await Array.fromAsync(streamWorkspaceChat(["hot-dog"], q, undefined, undefined, undefined, identity.owner))).join("");
  assert.match(reply, /Plan Hot Dog/);
  assert.match(reply, /estima \*\*8 hot dogs/);
  assert.doesNotMatch(reply, /registros de inventario/);
  assert.deepEqual(calls.tables, ["tiendas", "paginas_datos"]);

  calls.tables.length = 0;
  const denied = (await Array.fromAsync(streamWorkspaceChat(["hot-dog"], "meta de hot dog de la tienda A72", undefined, undefined, undefined, identity.owner))).join("");
  assert.match(denied, /No te voy a dar datos de otra tienda/);
  assert.deepEqual(calls.tables, ["tiendas"]);
  window.sessionStorage.getItem = () => JSON.stringify({...identity, username: "ampm72"});
  calls.tables.length = 0;
  const deniedAccount = await Array.fromAsync(streamWorkspaceChat(["hot-dog"], q, undefined, undefined, undefined, identity.owner));
  assert.match(deniedAccount.join(""), /no tiene un permiso/);
  assert.deepEqual(calls.tables, ["tiendas"]);
});

test("la meta exacta consulta el cuerpo entero de la Pizarra y no el pronóstico", async (t) => {
  const q = "¿Cuál es la meta de ventas de hot dogs para la tienda A74?";
  assert.deepEqual(workspaceChatScope(q), ["pizarra-hot-dog"]);
  const full = "Comunicado de promoción\n" + "Texto de prueba. ".repeat(110) +
    "\n• A27: 22 promos = 44 hot dogs\n• A74: 17 promos = 34 hot dogs → 6 bolsas y 3 paquetes\nÚltima instrucción de prueba.";
  const calls = mockWorkspace(t, {
    tiendas: [{ id: "7", nombre: "AMPM74", zona_id: null }],
    pizarra: [
      { id: "1", texto: "Proyección histórica de prueba sin objetivo.", created_at: "2026-12-04T16:00:00Z" },
      { id: "2", texto: full, created_at: "2026-12-04T15:00:00Z" },
    ],
  });
  let details;
  const result = (await Array.fromAsync(streamWorkspaceChat(["pizarra-hot-dog"], q,
    undefined, undefined, undefined, undefined, next => { details = next; }))).join("");
  assert.match(result, /17 promos = 34 hot dogs/);
  assert.doesNotMatch(result, /44 hot dogs/);
  assert.deepEqual(calls.tables, ["tiendas", "pizarra"]);
  assert.equal(details[0].body, full);
  assert.match(details[0].body, /Última instrucción de prueba/);
});

test("un comunicado faltante no se reemplaza por el número de otro módulo", async (t) => {
  const calls = mockWorkspace(t, { pizarra: [] });
  const result = await answer("Según Workspace, meta de ventas de hot dogs de A74");
  assert.match(result, /No encontré una meta/);
  assert.match(result, /No la voy a sustituir/);
  assert.deepEqual(calls.tables, ["tiendas", "pizarra"]);
});

test("Pizarra despliega comentarios de avisos visibles si los piden, sin escribir", async (t) => {
  const calls = mockWorkspace(t, {
    tiendas: [{ id: "7", nombre: "AMPM74", zona_id: null }],
    pizarra: [
      { id: "1", texto: "Aviso de prueba normal", tag: "normal", created_at: "2026-12-04T16:00:00Z" },
      { id: "2", texto: "Aviso de prueba urgente", tag: "urgente", created_at: "2026-12-04T15:00:00Z" },
    ],
    pizarra_comentarios: [{ texto: "Primer comentario de prueba" }],
  });
  let details;
  await Array.fromAsync(streamWorkspaceChat(["pizarra"], "Pizarra: avisos urgentes con comentarios",
    undefined, undefined, undefined, undefined, next => { details = next; }));
  assert.equal(details.length, 1);
  assert.match(details[0].body, /urgente/);
  assert.deepEqual(details[0].comments, ["Primer comentario de prueba"]);
  assert.deepEqual(calls.tables, ["tiendas", "pizarra", "pizarra_comentarios"]);
});

test("las paráfrasis conservan el ámbito de Workspace, sin capturar horarios de RITMO", () => {
  assert.equal(workspaceChatScope("¿Y los descuentos?", ["pizarra"]), "clarify");
  assert.equal(workspaceChatScope("¿Qué descuentos hay en Workspace?"), "clarify");
  assert.equal(workspaceChatScope("¿Y los descuentos?"), null);
  assert.equal(workspaceChatScope("¿Y mi turno de mañana?", ["pizarra"]), null);
  assert.deepEqual(workspaceChatScope("¿Qué dice la pizarra de Workspace?"), ["pizarra"]);
});

test("la promoción singular de A74 enlaza a la sección original de Workspace", async (t) => {
  const calls = mockWorkspace(t, { pagina_datos_ver: { ofertas: [
    { cod: "12345", desc: "Combo propio de prueba", desde: "2026-12-04T08:00", hasta: "2026-12-04T12:00", lleva: 2 },
    { cod: "99999", desc: "Oferta vencida de prueba", desde: "2026-12-03T08:00", hasta: "2026-12-03T12:00" },
  ], qd: [] } });
  const q = "¿Cuál es la promoción para la tienda A74?";
  const scope = workspaceChatScope(q);
  assert.deepEqual(scope, ["promos"]);
  const proofs = [];
  const text = (await Array.fromAsync(streamWorkspaceChat(
    scope, q, undefined, undefined, undefined, undefined, undefined, (item) => proofs.push(item),
  ))).join("");
  assert.match(text, /Combo propio de prueba/);
  assert.doesNotMatch(text, /Oferta vencida/);
  assert.deepEqual(calls.tables, ["tiendas", "pagina_datos_ver"]);
  assert.equal(proofs.length, 1);
  assert.deepEqual(proofs, [{ section: "promos", title: "Promociones", path: "/promos-tienda" }]);
});

test("no ofrece una fuente de promociones para otra tienda ni ante datos incompletos", async (t) => {
  const calls = mockWorkspace(t, { pagina_datos_ver: {} });
  const proofs = [];
  async function consult(q) {
    return (await Array.fromAsync(streamWorkspaceChat(
      workspaceChatScope(q), q, undefined, undefined, undefined, undefined, undefined, (item) => proofs.push(item),
    ))).join("");
  }
  assert.match(await consult("¿Cuál es la promoción para la tienda A99?"), /No confirmé promociones de otra tienda/);
  assert.deepEqual(calls.tables, ["tiendas"]);
  assert.match(await consult("¿Cuál es la promoción para la tienda A74?"), /no devolvió los datos/);
  assert.deepEqual(proofs, []);
});

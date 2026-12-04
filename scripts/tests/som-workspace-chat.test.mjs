import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const vigia = new URL("../../src/lib/vigia/", import.meta.url).href;
const hook = registerHooks({
  resolve(specifier, context, next) {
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
const { streamWorkspaceChat, workspaceBlackDay, workspaceChatScope } =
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
  const calls = [];
  const storage = { getItem: () => "session-test" };
  globalThis.window = { sessionStorage: storage };
  t.after(() => delete globalThis.window);
  t.mock.method(globalThis, "fetch", async (input, init) => {
    const table = new URL(input).pathname.split("/").at(-1);
    calls.push(table);
    if (table === "arranque-api") {
      assert.equal(init.method, "POST");
      assert.equal(init.headers["x-sesion"], "session-test");
      const payload = JSON.parse(init.body);
      assert.deepEqual(payload.tiendas, ["AMPM74"]);
      assert.equal(payload.action, "chk_dia");
      calls.day = payload.dia;
    }
    return Response.json(overrides[table] ?? fixtures[table] ?? []);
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
  assert.deepEqual(calls, []);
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
    [...new Set(calls)],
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
  assert.deepEqual([...calls], ["tiendas", "arranque-api"]);
  assert.equal(calls.day, "2026-12-04");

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
  assert.equal(calls.day, "2026-12-03");
  const corrections = await answer("¿Cuántos se corrigieron?", previous, earlier);
  assert.match(corrections, /\*\*Corregidos: 3\.\*\*/);
  assert.doesNotMatch(corrections, /Café de prueba/);
});

test("distingue una lectura faltante de una medición en cero", async (t) => {
  mockWorkspace(t, { "arranque-api": { filas: [] } });
  const output = await answer("¿Cuántos productos están en negro?");
  assert.match(output, /no muestra una medición de RMH/);
  assert.doesNotMatch(output, /0 productos|meta cumplida/);
});

test("una medición en cero antes del cierre informa el dato provisional", async (t) => {
  mockWorkspace(t, {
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
});

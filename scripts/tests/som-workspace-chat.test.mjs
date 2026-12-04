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
const { streamWorkspaceChat, workspaceChatScope } =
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
};

function mockWorkspace(t) {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-04T15:00:00Z") });
  const calls = [];
  const storage = { getItem: () => "session-test" };
  globalThis.window = { sessionStorage: storage };
  t.after(() => delete globalThis.window);
  t.mock.method(globalThis, "fetch", async (input) => {
    const table = new URL(input).pathname.split("/").at(-1);
    calls.push(table);
    return Response.json(fixtures[table] ?? []);
  });
  return calls;
}

async function answer(question, previous) {
  const scope = workspaceChatScope(question, previous);
  assert.ok(scope);
  return (await Array.fromAsync(streamWorkspaceChat(scope, question))).join("");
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
  assert.equal(overview.match(/^- /gm).length, 7);
  assert.doesNotMatch(overview, /Jugo de naranja|Alimentos|Aviso de ejemplo/);
});

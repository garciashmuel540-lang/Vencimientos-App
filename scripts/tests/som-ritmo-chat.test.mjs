import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "../ritmo-schedule" && context.parentURL?.endsWith("/ai/ritmo-chat.ts")) {
      return next("../ritmo-schedule.ts", context);
    }
    return next(specifier, context);
  },
});
const { answerRitmoChat, readRitmoChat, registerRitmoChat, ritmoChatScope, ritmoNameAnswer } =
  await import("../../src/lib/vigia/ai/ritmo-chat.ts");
const { readRitmoData } = await import("../../src/lib/vigia/ritmo-schedule.ts");
hooks.deregister();

const today = new Date("2026-12-03T04:00:00Z"); // Miércoles por la noche en Managua.
const context = {
  status: "ready",
  schedule: {
    store: "STORE-DEMO",
    storeName: "Tienda de prueba",
    ...readRitmoData(
      JSON.stringify({
        agentes: [
          { id: "a", nombre: "Elena María López Rivera" },
          { id: "b", nombre: "Mario Vega" },
        ],
        semanas: {
          "2026-11-30": {
            filas: [
              { id: "a1", caja: "Mi Ban-Kito", plantilla: "PM8", dias: [2] },
              { id: "a2", caja: "Tienda", plantilla: "PM12", dias: [3] },
            ],
            asig: { "a1|2": "a", "a2|3": "a" },
          },
          "2026-12-07": { _draft: true, filas: [] },
        },
      }),
    ),
  },
};

test("la pregunta de la captura se responde con los turnos de la persona, no el horario de todo el personal", () => {
  const scope = ritmoChatScope("Que horario tengo esta semana?");
  assert.equal(scope, "week");
  const result = answerRitmoChat(scope, context, "Elena Lopez", undefined, today);
  assert.equal(result.personId, "a");
  assert.match(result.text, /miércoles.*Mi Ban-Kito: 14:00 a 22:00/);
  assert.match(result.text, /jueves.*Tienda: 18:00 a 06:00 del día siguiente/);
  assert.doesNotMatch(result.text, /Mario/);
});

test("fechas locales, borrador no publicado e identidad ambigua", () => {
  assert.equal(ritmoChatScope("¿Y mañana?", true), "tomorrow");
  assert.equal(ritmoChatScope("¿Y mañana?"), null);
  assert.equal(ritmoChatScope("¿Qué se vence esta semana?"), null);
  assert.match(answerRitmoChat("tomorrow", context, null, "a", today).text, /jueves/);
  assert.match(answerRitmoChat("today", context, null, "a", today).text, /miércoles/);
  assert.match(
    answerRitmoChat("next", context, null, "a", today).text,
    /no muestra un horario publicado/,
  );
  assert.equal(answerRitmoChat("week", context, null, undefined, today).needsName, true);
  const duplicate = {
    ...context,
    schedule: {
      ...context.schedule,
      staff: [...context.schedule.staff, { id: "c", name: "Elena López Díaz" }],
    },
  };
  assert.equal(answerRitmoChat("week", duplicate, "Elena López", undefined, today).needsName, true);
  assert.equal(ritmoNameAnswer("Elena López"), "Elena López");
  assert.equal(ritmoNameAnswer("Compara inventario"), null);
});

test("el horario de pantalla se lee solo con el mismo usuario y se descarta al salir", () => {
  assert.equal(readRitmoChat("a"), undefined);
  const unregister = registerRitmoChat("a", () => context);
  assert.equal(readRitmoChat("a"), context);
  assert.equal(readRitmoChat("b"), undefined);
  unregister();
  assert.equal(readRitmoChat("a"), undefined);
  assert.match(answerRitmoChat("week", undefined).text, /Abrí Horario semanal/);
  assert.match(
    answerRitmoChat("week", { status: "connect", schedule: null }).text,
    /Primero conectá/,
  );
});

test("frases naturales y seguimiento conservan el día que se está consultando", () => {
  assert.equal(ritmoChatScope("¿Qué me toca hoy?"), "today");
  assert.equal(ritmoChatScope("¿Qué turno me ha tocado?"), "today");
  assert.equal(ritmoChatScope("¿Cuándo entro mañana?"), "tomorrow");
  assert.equal(ritmoChatScope("¿Y a qué hora entro?", true, "tomorrow"), "tomorrow");
  assert.equal(ritmoChatScope("¿Y el jueves?", true, "week"), "weekday:0:3");
  assert.equal(ritmoChatScope("¿Y el jueves?"), null);
  assert.match(answerRitmoChat("weekday:0:3", context, null, "a", today).text, /jueves.*18:00 a 06:00/);
  assert.equal(ritmoNameAnswer("Soy Elena López"), "Elena López");
  assert.equal(ritmoNameAnswer("Y mañana"), null);
});

test("el nombre de pila mantiene el turno pendiente y solo se usa si es único en esa tienda", () => {
  assert.equal(ritmoNameAnswer("Samuel"), "Samuel");
  assert.equal(ritmoNameAnswer("Hola"), null);
  assert.equal(ritmoNameAnswer("Inventario"), null);
  assert.equal(ritmoNameAnswer("Soy Elena."), "Elena");
  assert.equal(answerRitmoChat("today", context, "Elena", undefined, today).needsName, true);
  const found = answerRitmoChat("today", context, "Elena", undefined, today, true);
  assert.equal(found.personId, "a");
  assert.match(found.text, /14:00 a 22:00/);
  assert.equal(answerRitmoChat("today", context, "Samuel", undefined, today, true).needsName, true);
  const duplicate = {
    ...context,
    schedule: { ...context.schedule, staff: [...context.schedule.staff, { id: "c", name: "Elena Pérez" }] },
  };
  const ambiguous = answerRitmoChat("today", duplicate, "Elena", undefined, today, true);
  assert.equal(ambiguous.needsName, true);
  assert.doesNotMatch(ambiguous.text, /14:00|Elena Pérez/);
});

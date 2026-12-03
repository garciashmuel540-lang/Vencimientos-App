import assert from "node:assert/strict";
import test from "node:test";
import {
  readRitmoData,
  readRitmoWeeks,
  ritmoToday,
  ritmoWeekEnd,
  ritmoWeekStart,
} from "../../src/lib/vigia/ritmo-schedule.ts";

test("la semana de RITMO usa días de Managua incluso al cambiar de año", () => {
  const sunday = ritmoToday(new Date("2027-01-04T02:00:00Z"));
  assert.equal(sunday, "2027-01-03");
  assert.equal(ritmoWeekStart(sunday), "2026-12-28");
  assert.equal(ritmoWeekEnd("2026-12-28"), "2027-01-03");
  assert.equal(ritmoWeekStart(ritmoToday(new Date("2027-01-04T06:00:00Z"))), "2027-01-04");
});

test("conserva turnos múltiples y nocturnos sin exponer datos de planilla", () => {
  const weeks = readRitmoWeeks(
    JSON.stringify({
      cfg: { plantillas: { CUSTOM: { ini: "09:30", fin: "14:30" } } },
      agentes: [
        { id: "p1", nombre: "Persona 1", cedula: "demo-id", salario: 1234, estudia: [1] },
        { id: "p2", nombre: "Persona 2", ingreso: "2027-01-01" },
      ],
      semanas: {
        "2026-12-28": {
          filas: [
            { id: "night", caja: "Compra", plantilla: "PM12" },
            { id: "custom", caja: "MBK", plantilla: "CUSTOM" },
            { id: "only-mon", caja: "MBK", plantilla: "AM8", dias: [0] },
          ],
          asig: { "night|0": "p1", "custom|0": "p1", "only-mon|1": "p1", "night|2": "p1" },
          nov: { "p1|2": "SUB" },
        },
        "2027-01-04": { _draft: true, filas: [] },
      },
    }),
  );

  assert.equal(weeks.length, 1);
  const [monday, tuesday, wednesday] = weeks[0].days;
  assert.deepEqual(
    monday.people[0].shifts.map(({ start, end, overnight }) => [start, end, overnight]),
    [
      ["09:30", "14:30", false],
      ["18:00", "06:00", true],
    ],
  );
  assert.equal(tuesday.people[0].note, "Clase");
  assert.equal(wednesday.people[0].note, "No disponible");
  assert.deepEqual(wednesday.people[0].shifts, []);
  assert.equal(monday.people.length, 1);
  assert.doesNotMatch(JSON.stringify(weeks), /demo-id|1234/);
});

test("separa las áreas, conserva vacantes y reserva las novedades para su apartado", () => {
  const { weeks, staff } = readRitmoData(
    JSON.stringify({
      agentes: [
        { id: "ana", nombre: "Ana", cargos: ["Agente SAC", "Agente SAC MBK"] },
        { id: "luis", nombre: "Luis", cedula: "documento-privado", salario: 14000 },
      ],
      semanas: {
        "2026-12-28": {
          actualizado: "2026-12-27T12:00:00Z",
          filas: [
            { id: "adm", caja: "Administración", plantilla: "ADM8", dias: [0] },
            { id: "mbk", caja: "MBK", plantilla: "MBK12" },
            { id: "compra", caja: "Compra", plantilla: "PM12" },
            { id: "refuerzo", caja: "Compras", plantilla: "AM8" },
          ],
          asig: { "adm|0": "luis", "mbk|0": "ana", "compra|0": "ana" },
          nov: { "luis|0": "VAC" },
        },
      },
    }),
  );
  const [monday, tuesday] = weeks[0].days;
  assert.deepEqual(
    monday.areas.map(({ name, shifts }) => [name, shifts.map(({ person }) => person)]),
    [
      ["Compras", [undefined, "Ana"]],
      ["Mi Ban-Kito", ["Ana"]],
      ["Administración", [undefined]],
    ],
  );
  assert.deepEqual(
    tuesday.areas.map(({ name }) => name),
    ["Compras", "Mi Ban-Kito"],
  );
  assert.equal(monday.people.find(({ id }) => id === "luis").note, "Vacaciones");
  assert.equal(weeks[0].updatedAt, "2026-12-27T12:00:00Z");
  assert.deepEqual(staff[0].roles, ["Agente SAC", "Agente SAC MBK"]);
  assert.doesNotMatch(JSON.stringify(staff), /documento-privado|14000/);
});

test("una respuesta ilegible no se confunde con una semana vacía", () => {
  assert.deepEqual(readRitmoWeeks("{}"), []);
  assert.throws(() => readRitmoWeeks("no es JSON"), /formato/);
  assert.throws(
    () => readRitmoWeeks(JSON.stringify({ semanas: { "2026-12-28": { filas: null } } })),
    /incompleta/,
  );
});

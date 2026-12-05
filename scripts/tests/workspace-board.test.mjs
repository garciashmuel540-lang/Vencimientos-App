import assert from "node:assert/strict";
import test from "node:test";
import {
  hotDogBoardTargets, rankWorkspaceBoard, readWorkspaceBoard, workspaceBoardDetail,
} from "../../src/lib/vigia/workspace-board.ts";

const row = (id, texto, img) => ({ id, texto, created_at: "2026-12-05T15:00:00Z", ...(img && { imagen_url: img }) });

test("paginación trae avisos largos de la zona y la tienda sin ampliar los filtros", async () => {
  const calls = [];
  const full = "Inicio. " + "Texto genérico. ".repeat(100) + "\n• A74: 17 promos = 34 hot dogs";
  const result = await readWorkspaceBoard(async (table, query) => {
    calls.push(query);
    assert.equal(table, "pizarra");
    if (query.tienda_id) { assert.equal(query.tienda_id, "eq.7"); return []; }
    assert.equal(query.zona_id, "eq.8");
    if (query.offset === "0") return Array.from({ length: 100 }, (_, i) => row(i, "Otro aviso"));
    return [row(101, full)];
  }, "eq.7", "eq.8");
  assert.equal(calls.length, 3);
  assert.equal(result.partial, false);
  const matches = hotDogBoardTargets(result.entries, "AMPM74");
  assert.equal(matches.length, 1);
  assert.match(matches[0].line, /17 promos = 34 hot dogs/);
  const details = workspaceBoardDetail(matches[0].entry, 1);
  assert.equal(details.body, full);
  assert.equal(details.source, "Pizarra de zona");
  assert.equal(rankWorkspaceBoard(result.entries, "Buscame en Workspace hot dogs").length, 1);
});

test("no usa ventas históricas, códigos de otra tienda ni adjuntos externos", () => {
  const entries = [
    { row: row(1, "A740: 22 promos = 44 hot dogs"), source: "Pizarra de zona" },
    { row: row(2, "Ventas históricas: A74 vendió 99 hot dogs"), source: "Pizarra de zona" },
    { row: row(3, "material", "https://example.org/image.png"), source: "Pizarra de tienda" },
  ];
  assert.deepEqual(hotDogBoardTargets(entries, "AMPM74"), []);
  assert.equal(workspaceBoardDetail(entries[2], 1).image, null);
  assert.equal(workspaceBoardDetail(entries[2], 1).hasAttachment, true);
});

test("respeta los avisos de cambio de turno visibles para la tienda", async () => {
  const result = await readWorkspaceBoard(async (_table, query) => query.zona_id
    ? [row(1, "⚠️ Entrega de turno inconforme en AMPM48"), row(2, "⚠️ El turno AM de AMPM74"), row(3, "Aviso de toda la zona")]
    : [], "eq.7", "eq.8", undefined, "AMPM74");
  assert.deepEqual(result.entries.map(({row}) => row.id), [2, 3]);
});

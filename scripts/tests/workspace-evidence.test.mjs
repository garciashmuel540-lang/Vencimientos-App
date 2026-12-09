import assert from "node:assert/strict";
import test from "node:test";
import { workspaceEvidence } from "../../src/lib/vigia/ai/workspace-evidence.ts";

test("la lectura de Workspace ofrece la fuente original de la sección", () => {
  assert.deepEqual(workspaceEvidence("pizarra", "Pizarra"), {
    section: "pizarra", title: "Pizarra", path: "/dashboard",
  });
  assert.equal(workspaceEvidence("promos", "Promos").path, "/promos-tienda");
  assert.equal(workspaceEvidence("precios", "Precios").path, "/cambios-precio");
});

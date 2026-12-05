import assert from "node:assert/strict";
import test from "node:test";
import { workspaceEvidence, wrapWorkspaceEvidence } from "../../src/lib/vigia/ai/workspace-evidence.ts";

test("la ficha es texto legible derivado del dato; no ejecuta texto de la fuente como HTML", () => {
  const evidence = workspaceEvidence("pizarra", "Avisos", "AMPM74", "2026-12-05 12:00",
    "**Aviso**\n\n- 128 promos = 256 hot dogs\n- &lt;img&gt; \u202e");
  assert.equal(evidence.text, "Aviso\n\n• 128 promos = 256 hot dogs\n• <img> ");
  assert.equal(evidence.path, "/dashboard");
  assert.equal(workspaceEvidence("pizarra", "Avisos", "AMPM74", "2026-12-05 12:00", " "), null);
});

test("se corta texto largo sin desbordar códigos largos y se indica si es un extracto", () => {
  const evidence = workspaceEvidence("promos", "Promociones", "AMPM74", "2026-12-05 12:00", "Oferta ".repeat(1000));
  assert.equal(evidence.partial, true);
  assert.ok(evidence.text.length <= 2401);
  const wrapped = wrapWorkspaceEvidence("Largo\n\n12345678901234567890", (line) => line.length, 7, 4);
  assert.deepEqual(wrapped, { lines: ["Largo", "", "1234567", "8901234"], clipped: true });
});

import assert from "node:assert/strict";
import test from "node:test";
import {
  clearSomTranscript, readSomTranscript, regularSomTranscript, saveSomTranscript,
} from "../../src/lib/vigia/ai/som-transcript.ts";

test("la conversación normal sigue en la pestaña; RITMO y Workspace no se guardan ni viajan en el historial", (t) => {
  const storage = new Map();
  globalThis.window = { sessionStorage: {
    getItem: (key) => storage.get(key),
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  } };
  t.after(() => delete globalThis.window);
  const regular = [
    { role: "user", text: "Tengo una duda de inventario" },
    { role: "model", text: "Revisemos el producto" },
  ];
  const messages = [
    regular[0], { role: "user", text: "Mi turno privado", localSchedule: true },
    { role: "model", text: "Aviso privado", workspaceScope: ["pizarra"] },
    regular[1], { role: "model", text: "" },
  ];
  assert.deepEqual(regularSomTranscript(messages, 1), [regular[1]]);
  saveSomTranscript("cuenta-1", messages);
  assert.deepEqual(readSomTranscript("cuenta-1"), regular);
  assert.deepEqual(readSomTranscript("otra-cuenta"), []);
  assert.doesNotMatch([...storage.values()][0], /privado|pizarra/);
  clearSomTranscript();
  assert.deepEqual(readSomTranscript("cuenta-1"), []);
});

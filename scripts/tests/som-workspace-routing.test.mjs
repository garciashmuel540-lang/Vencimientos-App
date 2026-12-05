import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { parseWorkspaceRoute, workspaceRoutingHints } from "../../src/lib/vigia/ai/workspace-routing.ts";

const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.endsWith("/workspace-routing-provider.ts") &&
      /^(?:\.\/fallback|\.\/gemini|\.\/workspace-routing)$/.test(specifier))
      return next(specifier + ".ts", context);
    return next(specifier, context);
  },
});
const { resolveWorkspaceRoute } = await import("../../src/lib/vigia/ai/workspace-routing-provider.ts");
hooks.deregister();

test("Workspace comparte etiquetas cerradas, no el texto, la tienda, nombres, fechas ni claves", () => {
  const query = "Workspace: descuentos y existencias de A74 para Ana Pérez el 2026-12-05. Clave secreta.";
  assert.deepEqual(workspaceRoutingHints(query), ["promos", "inventario"]);
  assert.deepEqual(workspaceRoutingHints("Decime qué tiene Ana Pérez en A74"), []);
  assert.equal(parseWorkspaceRoute('{"topics":["marcar-visto"]}', ["pizarra"]), null);
  assert.equal(parseWorkspaceRoute('{"topics":["pizarra","pizarra"]}', ["pizarra", "chat"]), null);
  assert.deepEqual(parseWorkspaceRoute('{"topics":["pizarra","chat"]}', ["pizarra", "chat"]), ["pizarra", "chat"]);
});

test("si Cloudflare se queda sin cuota, se intenta Qwen con Groq y luego Gemini; sin ambos se conserva la consulta directa", async (t) => {
  const secrets = {
    CLOUDFLARE_ACCOUNT_ID: "0".repeat(32), CLOUDFLARE_WORKERS_AI_TOKEN: "cf-fixture",
    GROQ_API_KEY: "groq-fixture", GEMINI_API_KEY: "gemini-fixture",
  };
  for (const [k, value] of Object.entries(secrets)) {
    const previous = process.env[k];
    process.env[k] = value;
    t.after(() => { if (previous === undefined) delete process.env[k]; else process.env[k] = previous; });
  }
  let groqOk = true;
  let geminiOk = true;
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const body = JSON.parse(init.body);
    assert.doesNotMatch(JSON.stringify(body), /A74|Ana Pérez|2026-12-05|secret/i);
    if (url.includes("cloudflare.com")) {
      calls.push("cloudflare");
      assert.ok(url.endsWith("@cf/qwen/qwen3-30b-a3b-fp8"));
      return new Response("quota", { status: 429, headers: { "retry-after": "60" } });
    }
    if (url.includes("groq.com")) {
      calls.push("groq");
      assert.equal(body.model, "qwen/qwen3.8-27b");
      assert.equal(body.tools, undefined);
      return groqOk
        ? Response.json({ choices: [{ message: { content: '{"topics":["promos"]}' } }] })
        : new Response("quota", { status: 402 });
    }
    calls.push("gemini");
    return geminiOk ? Response.json({ candidates: [{ finishReason: "STOP",
      content: { parts: [{ text: '{"topics":["promos"]}' }] } }] })
      : Response.json({ candidates: [] });
  });
  const hints = workspaceRoutingHints("Workspace descuentos de A74 para Ana Pérez 2026-12-05, secret");
  assert.deepEqual(await resolveWorkspaceRoute(hints), { topics: ["promos"], provider: "qwen" });
  groqOk = false;
  assert.deepEqual(await resolveWorkspaceRoute(hints), { topics: ["promos"], provider: "gemini" });
  geminiOk = false;
  assert.equal(await resolveWorkspaceRoute(hints), null);
  assert.deepEqual(calls, ["cloudflare", "groq", "groq", "gemini", "gemini"]);
  assert.equal(await resolveWorkspaceRoute(hints, AbortSignal.abort()), null);
});

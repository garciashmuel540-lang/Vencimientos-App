import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const vigia = new URL("../../src/lib/vigia/", import.meta.url).href;
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.startsWith(vigia) && /^\.\/[\w/-]+$/.test(specifier)) {
      return next(`${specifier}.ts`, context);
    }
    return next(specifier, context);
  },
});
const { streamSom } = await import("../../src/lib/vigia/ai/providers.ts");
const { readInventoryDocument } = await import("../../src/lib/vigia/recount-vision-provider.ts");
hook.deregister();

const hydrogen = "gemini-4-hydrogen";
const flash = "gemini-3.1-flash-lite";
const context = {
  today: "2026-12-04",
  products: [],
  history: [
    { role: "user", text: "Hablemos del café." },
    { role: "model", text: "Sí, del café de 350 ml." },
  ],
  question: "Entonces, ¿podés eliminarlo?",
};

function mockProviders(t, respond, config = {}) {
  const requests = [];
  for (const [name, value] of Object.entries({
    GEMINI_API_KEY: "test-gemini",
    GROQ_API_KEY: "test-groq",
    CLOUDFLARE_ACCOUNT_ID: undefined,
    CLOUDFLARE_WORKERS_AI_TOKEN: undefined,
    ...config,
  })) {
    const previous = process.env[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
  }
  t.mock.method(globalThis, "fetch", async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const body = await request.json();
    const model = url.pathname.match(/\/models\/([^:]+):generateContent$/)?.[1]
      ?? url.pathname.split("/ai/run/")[1] ?? body.model;
    requests.push({ model, body, headers: request.headers });
    return respond(model);
  });
  return requests;
}

function geminiResponse(value, finishReason = "STOP") {
  return Response.json({
    candidates: [{ finishReason, content: { parts: [{ text: JSON.stringify(value) }] } }],
  });
}

test("Sôm asks Hydrogen first and requires confirmation for its destructive action", async (t) => {
  const requests = mockProviders(t, () =>
    geminiResponse({ text: "", action: { name: "eliminarProducto", args: { name: "Café" } } }),
  );

  assert.deepEqual(await Array.fromAsync(streamSom(context)), [
    {
      type: "action",
      name: "eliminarProducto",
      args: { name: "Café" },
      requiresConfirmation: true,
      confirmationLabel: 'Eliminar "Café"',
    },
  ]);
  assert.deepEqual(
    requests.map(({ model }) => model),
    [hydrogen],
  );
  const [{ body, headers }] = requests;
  assert.equal(headers.get("x-goog-api-key"), "test-gemini");
  assert.deepEqual(body.generationConfig.thinkingConfig, { thinkingLevel: "LOW" });
  assert.deepEqual(
    body.contents.slice(0, -1),
    context.history.map(({ role, text }) => ({ role, parts: [{ text }] })),
  );
  assert.ok(body.contents.at(-1).parts[0].text.includes(context.question));
});

test("Sôm falls back to its existing providers when Hydrogen suggests an invalid action", async (t) => {
  const requests = mockProviders(t, (model) => {
    if (model === hydrogen) {
      return geminiResponse({ text: "", action: { name: "eliminarProducto", args: {} } });
    }
    if (model === flash) return geminiResponse({ text: "¿Cuál producto?", action: null });
    return Response.json({ error: { message: "Indisponible" } }, { status: 503 });
  });

  assert.deepEqual(await Array.fromAsync(streamSom(context)), [
    { type: "text", content: "¿Cuál producto?" },
  ]);
  assert.deepEqual(
    requests.map(({ model }) => model),
    [hydrogen, "openai/gpt-oss-120b", flash],
  );
  assert.equal(requests.at(-1).body.generationConfig.thinkingConfig, undefined);
});

test("inventory photos go to Hydrogen first and keep suggested counts separate", async (t) => {
  const image = { mimeType: "image/jpeg", data: "/9j/AA==" };
  const requests = mockProviders(t, () =>
    geminiResponse({ rows: [{ code: "0098", name: "Café", system: "4", notes: "2+3" }] }),
  );

  const [read] = await readInventoryDocument(`data:${image.mimeType};base64,${image.data}`);
  assert.equal(read.provider, "Gemini");
  assert.deepEqual(
    requests.map(({ model }) => model),
    [hydrogen],
  );
  assert.deepEqual(requests[0].body.contents[0].parts[1].inlineData, image);
  assert.deepEqual(
    read.rows.map(({ code, system, physical, suggestedPhysical }) => [
      code,
      system,
      physical,
      suggestedPhysical,
    ]),
    [["0098", "4", "", "5"]],
  );
});

test("inventory photos still fall back when Hydrogen returns a truncated result", async (t) => {
  const rows = [{ code: "0098", name: "Café", system: "4" }];
  const requests = mockProviders(t, (model) => {
    if (model === hydrogen) return geminiResponse({ rows }, "MAX_TOKENS");
    if (model === flash) return geminiResponse({ rows });
    return Response.json({ choices: [{ message: { content: null }, finish_reason: "stop" }] });
  });
  assert.equal((await readInventoryDocument("data:image/jpeg;base64,/9j/AA=="))[0].rows[0].code, "0098");
  assert.deepEqual(
    requests.map(({ model }) => model),
    [hydrogen, "qwen/qwen3.8-27b", flash],
  );
});

test("Llama receives the same document as Gemini and returns a separate reading", async (t) => {
  const llama = "@cf/meta/llama-3.2-11b-vision-instruct";
  const photo = "data:image/jpeg;base64,/9j/AA==";
  const rows = (system) => ({ rows: [{ code: "0098", name: "Café", system }] });
  const requests = mockProviders(t, (model) => {
    if (model === hydrogen) return geminiResponse(rows("4"));
    assert.equal(model, llama);
    return Response.json({ success: true, result: {
      response: "Cloudflare returns the text in both fields",
      choices: [{ finish_reason: "stop", message: {
        content: `I can read the table. Here is the JSON:\n${JSON.stringify(rows("7"))}\nThe physical count is unavailable.`,
      } }],
    } });
  }, {
    CLOUDFLARE_ACCOUNT_ID: "00000000000000000000000000000000",
    CLOUDFLARE_WORKERS_AI_TOKEN: "test-cloudflare",
  });
  const reads = await readInventoryDocument(photo);
  assert.deepEqual(reads.map(({ provider, rows }) => [provider, rows[0].system]), [
    ["Gemini", "4"], ["Llama 3.2 Vision", "7"],
  ]);
  const request = requests.find(({ model }) => model === llama);
  assert.equal(request.headers.get("Authorization"), "Bearer test-cloudflare");
  assert.deepEqual(request.body.messages[0].content[1], {
    type: "image_url", image_url: { url: photo },
  });
  assert.equal(requests.length, 2);
});

test("a failed Llama reading keeps the verified Gemini response available", async (t) => {
  const requests = mockProviders(t, (model) => model === hydrogen
    ? geminiResponse({ rows: [{ code: "0098", name: "Café", system: "4" }] })
    : Response.json({ success: false }, { status: 403 }), {
    CLOUDFLARE_ACCOUNT_ID: "00000000000000000000000000000000",
    CLOUDFLARE_WORKERS_AI_TOKEN: "test-cloudflare",
  });
  const reads = await readInventoryDocument("data:image/jpeg;base64,/9j/AA==");
  assert.deepEqual(reads.map((read) => read.provider), ["Gemini"]);
  assert.equal(requests.length, 2);
});

test("a truncated Llama chat completion does not pass through the compatibility response", async (t) => {
  const rows = { rows: [{ code: "0042", name: "Té", system: "12" }] };
  mockProviders(t, (model) => model === hydrogen ? geminiResponse(rows) : Response.json({
    success: true, result: {
      response: JSON.stringify(rows),
      choices: [{ finish_reason: "length", message: { content: JSON.stringify(rows) } }],
    },
  }), {
    CLOUDFLARE_ACCOUNT_ID: "00000000000000000000000000000000",
    CLOUDFLARE_WORKERS_AI_TOKEN: "test-cloudflare",
  });
  assert.deepEqual((await readInventoryDocument("data:image/jpeg;base64,/9j/AA==")).map(({ provider }) => provider), ["Gemini"]);
});

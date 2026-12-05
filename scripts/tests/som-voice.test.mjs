import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { registerHooks } from "node:module";
import test from "node:test";
import { playVoiceQueue } from "../../src/lib/vigia/ai/voice-queue.ts";
import {
  selectSpanishMaleVoice,
  speechText,
  splitSpeech,
} from "../../src/lib/vigia/ai/voice-text.ts";
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "./fallback" && context.parentURL?.endsWith("/voice-provider.ts"))
      return next("./fallback.ts", context);
    if (specifier === "./cedar-voice" && context.parentURL?.endsWith("/voice-provider.ts"))
      return next("./cedar-voice.ts", context);
    return next(specifier, context);
  },
});
const { synthesizeSomVoice, wavFromAudio } = await import("../../src/lib/vigia/ai/voice-provider.ts");
const { requestCedarPcm } = await import("../../src/lib/vigia/ai/cedar-voice.ts");
hooks.deregister();

test("Sôm keeps Puck when both preferred voice endpoints fail", async (t) => {
  const previous = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = "test-key";
  t.after(() => {
    if (previous === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previous;
  });
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const request = JSON.parse(options.body);
    requests.push({ url, request });
    if (requests.length < 3) return new Response(null, { status: 503 });
    return Response.json({
      candidates: [{ content: { parts: [{ inlineData: { data: "AAABAA==", mimeType: "audio/L16;rate=24000" } }] } }],
    });
  });
  const audio = await synthesizeSomVoice("Hola");
  assert.equal(Buffer.from(audio, "base64").toString("ascii", 0, 4), "RIFF");
  assert.deepEqual(requests[0].request.response_format, { type: "audio" });
  assert.equal(requests[0].request.generation_config.speech_config[0].voice, "Puck");
  assert.match(requests[2].url, /gemini-2\.5-flash-preview-tts:generateContent$/);
  for (const { request } of requests.slice(1)) {
    assert.equal(request.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, "Puck");
  }
});


test("a long response is divided into playable segments without dropping words", () => {
  const text = "Café, doce unidades. Leche, siete unidades. ".repeat(40).trim();
  const segments = splitSpeech(text);
  assert.ok(segments.length > 1);
  assert.ok(segments.every((segment) => segment.length <= 360));
  assert.equal(segments.join(" "), text);
});

test("device fallback prefers identified Latin American male voices", () => {
  const mexico = { lang: "es-MX", name: "Juan" };
  assert.equal(
    selectSpanishMaleVoice([
      { lang: "en-US", name: "Male Natural" },
      { lang: "es-NI", name: "Español Natural" },
      { lang: "es-ES", name: "Jorge" },
      { lang: "es-MX", name: "Dalia" },
      mexico,
    ]),
    mexico,
  );
  assert.equal(
    selectSpanishMaleVoice([
      { lang: "en-US", name: "Male" },
      { lang: "es-ES", name: "Mónica" },
      { lang: "es-MX", name: "Spanish Female" },
      { lang: "es-NI", name: "Español" },
    ]),
    undefined,
  );
});

function speechFromTable(headers, rows, title = "") {
  class Element {
    nodeType = 1;
    constructor(tagName, childNodes = []) {
      this.tagName = tagName;
      this.childNodes = childNodes;
    }
  }
  globalThis.HTMLElement = Element;
  globalThis.Node = { TEXT_NODE: 3 };
  const cell = (textContent) => ({ textContent });
  const table = Object.assign(new Element("TABLE"), {
    tHead: { rows: [{ cells: headers.map(cell) }] },
    tBodies: [{ rows: rows.map((values) => ({ cells: values.map(cell) })) }],
  });
  const intro = new Element("P", [{ nodeType: 3, textContent: title }]);
  return speechText(new Element("DIV", [intro, new Element("DIV", [table])]));
}

test("inventory tables narrate quantities and prices without reading their headers", () => {
  assert.equal(
    speechFromTable(["Producto", "Unidades", "Precio"], [
      ["Café", "0", "C$ 42.50"], ["Leche", "—", "C$15"],
    ], "🍊 Inventario"),
    "Inventario. Café, 0 unidades, a 42.50 córdobas. Leche, a 15 córdobas.",
  );
});

test("expiry tables narrate products, amounts and dates as sentences", () => {
  assert.equal(
    speechFromTable(["Estado", "Nombre", "Cantidad", "Fecha de vencimiento"], [
      ["soon", "Popotitos", "3", "2026 - 12 - 08"],
      ["Por vencer", "Yogur", "2", "10/12/2026"],
      ["Vencido", "Leche", "1", "ayer"],
      ["soon", "Pan", "—", "mañana"],
    ]),
    "Tenés 3 unidades de Popotitos que vencen el 8 de diciembre de 2026. Tenés 2 unidades de Yogur que vencen el 10 de diciembre de 2026. Tenés 1 unidad de Leche que venció ayer. Pan vence mañana.",
  );
});

test("the voice backend preserves WAV and wraps raw speech PCM correctly", () => {
  const pcm = Buffer.from([0, 0, 1, 0]);
  const wav = wavFromAudio(pcm.toString("base64"), "audio/L16;codec=pcm;rate=24000");
  const decoded = Buffer.from(wav, "base64");
  assert.equal(decoded.toString("ascii", 0, 4), "RIFF");
  assert.equal(decoded.toString("ascii", 8, 12), "WAVE");
  assert.equal(decoded.readUInt32LE(24), 24000);
  assert.deepEqual(decoded.subarray(44), pcm);
  assert.equal(wavFromAudio(wav, "audio/wav"), wav);
  assert.equal(wavFromAudio(pcm.toString("base64"), "text/plain"), null);
});

test("a short opening clip preserves every word of a long reply", () => {
  const text = "Café, doce unidades. Leche, siete unidades. ".repeat(8).trim();
  const parts = splitSpeech(text, 360, 130);
  assert.ok(parts[0].length <= 130);
  assert.equal(parts.join(" "), text);
  assert.deepEqual(splitSpeech("Hola, soy Sôm.", 360, 130), ["Hola, soy Sôm."]);
});

test("the next clip is requested while the current one plays, in order", async () => {
  const events = [];
  const generated = [];
  const signal = new AbortController().signal;
  const played = await playVoiceQueue(["uno", "dos", "tres"], {
    signal,
    prepare: () => {},
    generate: async (part) => {
      generated.push(part);
      events.push("generar " + part);
      return part;
    },
    playAudio: async (part) => {
      events.push("leer " + part);
      if (part === "uno") assert.deepEqual(generated, ["uno", "dos"]);
      return true;
    },
    playOnDevice: async () => assert.fail("unexpected fallback"),
  });
  assert.equal(played, 3);
  assert.deepEqual(events, [
    "generar uno",
    "generar dos",
    "leer uno",
    "generar tres",
    "leer dos",
    "leer tres",
  ]);
});

test("stopping playback prevents prefetched clips from playing", async () => {
  const controller = new AbortController();
  const played = [];
  const completed = await playVoiceQueue(["uno", "dos"], {
    signal: controller.signal,
    prepare: () => {},
    generate: async (part) => part,
    playAudio: async (part) => {
      played.push(part);
      controller.abort();
      return false;
    },
    playOnDevice: async () => assert.fail("unexpected fallback"),
  });
  assert.equal(completed, 0);
  assert.deepEqual(played, ["uno"]);
});

test("a device fallback for one sentence keeps cloud audio available for the next", async () => {
  const played = [];
  const unread = await playVoiceQueue(
    ["Inventario listo.", "Hay 50 unidades.", "Resumen de inventario."],
    {
      signal: new AbortController().signal,
      prepare: () => {},
      generate: async (part) => (part === "Hay 50 unidades." ? null : part),
      playAudio: async (part) => {
        played.push(["cloud", part]);
        return true;
      },
      playOnDevice: async (part) => {
        played.push(["device", part]);
        return true;
      },
    },
  );
  assert.equal(unread, 3);
  assert.deepEqual(played, [
    ["cloud", "Inventario listo."],
    ["device", "Hay 50 unidades."],
    ["cloud", "Resumen de inventario."],
  ]);
});

test("retrying a failed segment resumes without rereading the opening paragraph", async () => {
  const parts = ["Resumen de inventario.", "Disponible: 50.", "Vencidos: 0."];
  const played = [];
  const queue = {
    signal: new AbortController().signal,
    prepare: () => {},
    generate: async (part) => (part === parts[1] ? null : part),
    playAudio: async (part) => {
      played.push(part);
      return true;
    },
    playOnDevice: async () => false,
  };
  const unread = await playVoiceQueue(parts, queue);
  assert.equal(unread, 1);
  const end = await playVoiceQueue(parts, { ...queue, generate: async (part) => part }, unread);
  assert.equal(end, parts.length);
  assert.deepEqual(played, parts);
});

test("Sôm-only Workspace audio stops if a segment cannot use the configured voice", async () => {
  const parts = ["Aviso de tienda.", "Detalle del aviso.", "Comentario visible."];
  const spoken = [];
  const unread = await playVoiceQueue(parts, {
    signal: new AbortController().signal,
    generate: async (part) => (part === parts[1] ? null : part),
    playAudio: async (part) => {
      spoken.push(part);
      return true;
    },
    prepare: () => {},
  });
  assert.equal(unread, 1);
  assert.deepEqual(spoken, [parts[0]]);
});

test("both Gemini speech paths preserve the approved conversational style and Puck voice", async (t) => {
  const previousKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = "test-only";
  t.after(() => {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  });
  const requests = t.mock.method(globalThis, "fetch", async (url, init) => {
    const body = JSON.parse(init.body);
    if (url.endsWith("/interactions")) {
      assert.deepEqual(body.generation_config.speech_config, [{ voice: "Puck" }]);
      assert.equal(body.store, false);
      assert.match(body.input[0].content[0].annotations[0].style, /audio entre amigos.*voseo sutil.*sin alargar palabras ni exagerar el acento/);
      return new Response("{}", { status: 200 }); // Simulate no audio from the first provider.
    }
    assert.equal(body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, "Puck");
    assert.match(body.contents[0].parts[0].text, /audio entre amigos.*voseo sutil.*sin alargar palabras ni exagerar el acento/);
    return Response.json({ candidates: [{ content: { parts: [{ inlineData: {
      mimeType: "audio/L16;rate=24000", data: Buffer.from([0, 0]).toString("base64"),
    } }] } }] });
  });
  const wav = await synthesizeSomVoice("Hola, soy Sôm.");
  assert.equal(requests.mock.callCount(), 2);
  assert.equal(Buffer.from(wav, "base64").toString("ascii", 0, 4), "RIFF");
});

test("Cedar is opt-in, first for ordinary text only, with Puck on a failed request", async (t) => {
  for (const key of ["VIGIA_CEDAR_OPENAI_API_KEY", "GEMINI_API_KEY"]) {
    const previous = process.env[key];
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
    delete process.env[key];
  }
  process.env.GEMINI_API_KEY = "gemini-test";
  const calls = [];
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    const request = JSON.parse(options.body);
    calls.push(request.generation_config.speech_config[0].voice);
    return Response.json({
      steps: [{ type: "model_output", content: [{ type: "audio", data: "AAABAA==", mime_type: "audio/L16" }] }],
    });
  });
  const cedar = async (key, text) => {
    assert.equal(key, "cedar-test");
    calls.push(text);
    return text === "Agotado" ? null : Buffer.from([0, 0, 1, 0]);
  };
  assert.ok(await synthesizeSomVoice("Sin clave", "general", cedar));
  process.env.VIGIA_CEDAR_OPENAI_API_KEY = "cedar-test";
  assert.ok(await synthesizeSomVoice("General", "general", cedar));
  assert.ok(await synthesizeSomVoice("Privado", "private", cedar));
  assert.ok(await synthesizeSomVoice("Cliente anterior", undefined, cedar));
  assert.ok(await synthesizeSomVoice("Agotado", "general", cedar));
  assert.deepEqual(calls, ["Puck", "General", "Puck", "Puck", "Agotado", "Puck"]);
});

function mockRealtime() {
  const ws = new EventEmitter();
  ws.readyState = 1;
  ws.send = (data) => { ws.payload = JSON.parse(data); };
  ws.close = () => { ws.closed = true; };
  const event = (data) => ws.emit("message", Buffer.from(JSON.stringify(data)));
  return { ws, event };
}

test("Cedar uses a one-turn read-only Realtime request and returns only completed audio", async () => {
  const { ws, event } = mockRealtime();
  const pending = requestCedarPcm("fake", "Revisá el inventario.", (url, options) => {
    assert.match(url, /gpt-realtime-2\.1-mini$/);
    assert.equal(options.headers.Authorization, "Bearer fake");
    return ws;
  });
  event({ type: "session.created" });
  assert.equal(ws.payload.response.conversation, "none");
  assert.deepEqual(ws.payload.response.tools, []);
  assert.equal(ws.payload.response.input[0].content[0].text, "Revisá el inventario.");
  assert.equal(ws.payload.response.audio.output.voice, "cedar");
  event({ type: "response.created", response: { id: "voice" } });
  event({ type: "response.output_audio.delta", response_id: "other", delta: "AQI=" });
  event({ type: "response.output_audio.delta", response_id: "voice", delta: "AAABAA==" });
  event({ type: "response.output_audio_transcript.done", response_id: "voice", transcript: "Revisá el inventario" });
  event({ type: "response.done", response: { id: "voice", status: "completed" } });
  assert.deepEqual(await pending, Buffer.from([0, 0, 1, 0]));
  assert.equal(ws.closed, true);
});

test("Cedar discards incomplete audio and exposes rate limits for fallback", async () => {
  const { ws, event } = mockRealtime();
  const pending = requestCedarPcm("fake", "Hola", () => ws);
  event({ type: "session.created" });
  event({ type: "response.created", response: { id: "voice" } });
  event({ type: "response.output_audio.delta", response_id: "voice", delta: "AAABAA==" });
  event({ type: "response.done", response: { id: "voice", status: "failed", status_details: { error: { code: "rate_limit_exceeded" } } } });
  await assert.rejects(pending, { status: 429 });
  assert.equal(ws.closed, true);
});

test("Cedar stops waiting on an unresponsive provider", async () => {
  const { ws } = mockRealtime();
  assert.equal(await requestCedarPcm("fake", "Hola", () => ws, 15), null);
  assert.equal(ws.closed, true);
});

test("Cedar never substitutes a rewritten sentence", async () => {
  const { ws, event } = mockRealtime();
  const pending = requestCedarPcm("fake", "Quedan tres unidades", () => ws);
  event({ type: "session.created" });
  event({ type: "response.created", response: { id: "voice" } });
  event({ type: "response.output_audio.delta", response_id: "voice", delta: "AAABAA==" });
  event({ type: "response.output_audio_transcript.done", response_id: "voice", transcript: "Quedan cuatro unidades" });
  event({ type: "response.done", response: { id: "voice", status: "completed" } });
  assert.equal(await pending, null);
});

import { llamarGroq } from "./groq";
import { INTERNAL_TOOLS, SYSTEM_PROMPT } from "./tools";
import { firstModelStream } from "./fallback";
import { GEMINI_FLASH_LITE, GEMINI_HYDROGEN, geminiJson, type GeminiModel } from "./gemini";
import { buildUserMessage } from "./context";
import { buildConfirmationLabel, DESTRUCTIVE_ACTIONS } from "./types";
import type { ChatChunk, ChatContext } from "./types";

const tools = new Map(INTERNAL_TOOLS.map((tool) => [tool.name, tool]));

function validChunk(chunk: ChatChunk): boolean {
  if (chunk.type === "text") return Boolean(chunk.content.trim());
  if (chunk.type !== "action" || !chunk.args || typeof chunk.args !== "object") return false;
  const params = tools.get(chunk.name)?.parameters;
  if (!params) return false;
  return (params.required ?? []).every((key) => {
    const expected = (params.properties[key] as { type: string }).type;
    const value = chunk.args[key];
    return (
      typeof value === expected &&
      (typeof value !== "string" || Boolean(value.trim())) &&
      (typeof value !== "number" || Number.isFinite(value))
    );
  });
}

async function* geminiAnswer(
  model: GeminiModel,
  context: ChatContext,
  signal?: AbortSignal,
): AsyncGenerator<ChatChunk> {
  const output = await geminiJson(
    [
      ...context.history.map(({ role, text }) => ({ role, parts: [{ text }] })),
      { role: "user", parts: [{ text: buildUserMessage(context) }] },
    ],
    {
      model,
      maxOutputTokens: model.id === GEMINI_HYDROGEN.id ? 4096 : 2400,
      system: `${SYSTEM_PROMPT}
Respondé exclusivamente con un JSON: {"text":"tu respuesta","action":null} o {"text":"","action":{"name":"nombre","args":{}}}. Solo una acción por respuesta. Herramientas: ${JSON.stringify(INTERNAL_TOOLS)}`,
      signal,
    },
  );
  if (!output) return;
  const parsed = JSON.parse(output) as {
    text?: unknown;
    action?: { name?: unknown; args?: unknown } | null;
  };
  if (
    parsed.action &&
    typeof parsed.action.name === "string" &&
    parsed.action.args &&
    typeof parsed.action.args === "object" &&
    !Array.isArray(parsed.action.args)
  ) {
    const name = parsed.action.name;
    const args = parsed.action.args as Record<string, unknown>;
    const requiresConfirmation = DESTRUCTIVE_ACTIONS.has(name);
    const chunk: ChatChunk = {
      type: "action",
      name,
      args,
      requiresConfirmation,
      confirmationLabel: requiresConfirmation ? buildConfirmationLabel(name, args) : undefined,
    };
    yield chunk;
    return;
  }
  if (typeof parsed.text === "string" && parsed.text.trim()) {
    yield { type: "text", content: parsed.text };
  }
}

export async function* streamSom(
  context: ChatContext,
  signal?: AbortSignal,
): AsyncGenerator<ChatChunk> {
  const gemini = (model: GeminiModel) =>
    process.env.GEMINI_API_KEY
      ? [{ name: model.name, run: () => geminiAnswer(model, context, signal) }]
      : [];
  const complete = yield* firstModelStream(
    [
      ...gemini(GEMINI_HYDROGEN),
      ...(process.env.GROQ_API_KEY
        ? [{ name: "Groq 120B", run: () => llamarGroq(context, undefined, signal) }]
        : []),
      ...gemini(GEMINI_FLASH_LITE),
      ...(process.env.GROQ_API_KEY
        ? [{ name: "Groq 20B", run: () => llamarGroq(context, "openai/gpt-oss-20b", signal) }]
        : []),
    ],
    validChunk,
    signal,
  );
  if (!complete && !signal?.aborted) {
    yield {
      type: "error",
      content:
        "La IA de Sôm no está disponible en este momento. Podés consultar directamente los vencimientos de hoy, el resumen del inventario o qué faltó en el último recuento.",
    };
  }
}

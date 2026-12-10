import Groq from "groq-sdk";
import { firstModelResult } from "./ai/fallback";
import { GEMINI_FLASH_LITE, GEMINI_HYDROGEN, geminiJson, type GeminiModel } from "./ai/gemini";
import { documentPrompt, parseDocumentVision, parseLlamaDocumentVision, type RecountVisionRead } from "./recount-vision";

async function groqDocument(photo: string) {
  if (!process.env.GROQ_API_KEY) return null;
  const groq = new Groq({ apiKey: process.env.GROQ_API_KEY, timeout: 24000, maxRetries: 0 });
  const response = await groq.chat.completions.create({
    model: "qwen/qwen3.8-27b",
    temperature: 0,
    reasoning_effort: "none",
    max_completion_tokens: 8000,
    response_format: { type: "json_object" },
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: documentPrompt },
          { type: "image_url", image_url: { url: photo } },
        ],
      },
    ],
  });
  const choice = response.choices[0];
  if (!choice?.message.content || choice.finish_reason !== "stop") return null;
  const rows = parseDocumentVision(choice.message.content);
  return rows.length ? rows : null;
}

async function geminiDocument(model: GeminiModel, photo: string) {
  const data = photo.slice(photo.indexOf(",") + 1);
  const output = await geminiJson(
    [
      {
        role: "user",
        parts: [{ text: documentPrompt }, { inlineData: { mimeType: "image/jpeg", data } }],
      },
    ],
    { model, maxOutputTokens: model.id === GEMINI_HYDROGEN.id ? 10000 : 8000 },
  );
  if (!output) return null;
  const rows = parseDocumentVision(output);
  return rows.length ? rows : null;
}

const llamaVision = "@cf/meta/llama-3.2-11b-vision-instruct";

async function llamaDocument(photo: string): Promise<RecountVisionRead | null> {
  const account = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const token = process.env.CLOUDFLARE_WORKERS_AI_TOKEN?.trim();
  if (!account || !token || !/^[a-f0-9]{32}$/i.test(account)) return null;
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${llamaVision}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      messages: [{
        role: "user",
        content: [
          { type: "text", text: documentPrompt },
          { type: "image_url", image_url: { url: photo } },
        ],
      }],
      max_tokens: 8192,
      temperature: 0,
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    throw Object.assign(new Error("Llama Vision unavailable"), {
      status: response.status, headers: response.headers,
    });
  }
  const body = await response.json() as {
    success?: boolean;
    result?: {
      response?: unknown;
      finish_reason?: string;
      choices?: { message?: { content?: unknown }; finish_reason?: string }[];
    };
  };
  const choice = body.result?.choices?.[0];
  const content = choice?.message?.content ?? body.result?.response;
  const reason = choice?.finish_reason ?? body.result?.finish_reason;
  if (body.success !== true || typeof content !== "string" || (reason && reason !== "stop"))
    return null;
  const rows = parseLlamaDocumentVision(content);
  return rows.length ? { provider: "Llama 3.2 Vision", rows } : null;
}

export async function readInventoryDocument(photo: string): Promise<RecountVisionRead[]> {
  const gemini = (model: GeminiModel) =>
    process.env.GEMINI_API_KEY
      ? [{ name: model.name, run: async (): Promise<RecountVisionRead | null> => {
        const rows = await geminiDocument(model, photo);
        return rows ? { provider: "Gemini", rows } : null;
      } }]
      : [];
  const [existing, llama] = await Promise.all([
    firstModelResult<RecountVisionRead>([
      ...gemini(GEMINI_HYDROGEN),
      ...(process.env.GROQ_API_KEY ? [{ name: "Groq visión", run: async (): Promise<RecountVisionRead | null> => {
        const rows = await groqDocument(photo);
        return rows ? { provider: "Groq", rows } : null;
      } }] : []),
      ...gemini(GEMINI_FLASH_LITE),
    ]),
    firstModelResult([{ name: "Llama 3.2 Vision", run: () => llamaDocument(photo) }]),
  ]);
  return [existing, llama].filter((read): read is RecountVisionRead => read !== null);
}

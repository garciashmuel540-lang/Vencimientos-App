import Groq from "groq-sdk";
import { firstModelResult } from "./ai/fallback";
import { GEMINI_FLASH_LITE, GEMINI_HYDROGEN, geminiJson, type GeminiModel } from "./ai/gemini";
import { documentPrompt, parseDocumentVision } from "./recount-vision";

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

export async function readInventoryDocument(photo: string) {
  const gemini = (model: GeminiModel) =>
    process.env.GEMINI_API_KEY
      ? [{ name: model.name, run: () => geminiDocument(model, photo) }]
      : [];
  return firstModelResult([
    ...gemini(GEMINI_HYDROGEN),
    ...(process.env.GROQ_API_KEY ? [{ name: "Groq visión", run: () => groqDocument(photo) }] : []),
    ...gemini(GEMINI_FLASH_LITE),
  ]);
}

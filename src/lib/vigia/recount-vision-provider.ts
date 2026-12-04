import { firstModelResult } from "./ai/fallback";
import { GEMINI_FLASH_LITE, GEMINI_HYDROGEN, geminiJson, type GeminiModel } from "./ai/gemini";
import { groqVisionJson } from "./ai/groq";
import { JPEG_DATA_PREFIX } from "./photo";
import { documentPrompt, parseDocumentVision } from "./recount-vision";

async function groqDocument(photo: string) {
  const output = await groqVisionJson(photo, documentPrompt, { maxOutputTokens: 8000 });
  if (!output) return null;
  const rows = parseDocumentVision(output);
  return rows.length ? rows : null;
}

async function geminiDocument(model: GeminiModel, photo: string) {
  const data = photo.slice(JPEG_DATA_PREFIX.length);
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

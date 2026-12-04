export const GEMINI_HYDROGEN = { id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" } as const;
export const GEMINI_FLASH_LITE = {
  id: "gemini-3.1-flash-lite",
  name: "Gemini 3.1 Flash-Lite",
} as const;

export type GeminiModel = typeof GEMINI_HYDROGEN | typeof GEMINI_FLASH_LITE;

type Part = { text: string } | { inlineData: { mimeType: string; data: string } };
type Content = { role: "user" | "model"; parts: Part[] };

export async function geminiJson(
  contents: Content[],
  options: { model: GeminiModel; maxOutputTokens: number; system?: string; signal?: AbortSignal },
) {
  const { model, maxOutputTokens, system, signal } = options;
  const key = process.env.GEMINI_API_KEY;
  if (!key) return null;
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model.id}:generateContent`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(14000)])
        : AbortSignal.timeout(14000),
      body: JSON.stringify({
        contents,
        systemInstruction: system ? { parts: [{ text: system }] } : undefined,
        generationConfig: {
          responseMimeType: "application/json",
          maxOutputTokens,
          thinkingConfig: model.id === GEMINI_HYDROGEN.id ? { thinkingLevel: "LOW" } : undefined,
        },
      }),
    },
  );
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    throw Object.assign(new Error("Gemini request failed"), {
      status: response.status,
      headers: response.headers,
    });
  }
  const data = (await response.json()) as {
    candidates?: {
      finishReason?: string;
      content?: { parts?: { text?: string; thought?: boolean }[] };
    }[];
  };
  const candidate = data.candidates?.[0];
  return candidate?.finishReason === "STOP"
    ? candidate.content?.parts
        ?.filter((part) => !part.thought)
        .map((part) => part.text ?? "")
        .join("") || null
    : null;
}

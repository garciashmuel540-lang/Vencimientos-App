import { firstModelResult } from "./fallback";
import { requestCedarPcm } from "./cedar-voice";

const somVoice = "Puck";
const style =
  "Leé únicamente el texto en español latinoamericano. " +
  "Voz masculina joven, suave, ligera y cercana, como un audio entre amigos. Hablá con un ritmo natural y voseo sutil, sin alargar palabras ni exagerar el acento. Solo una media sonrisa en la última frase. " +
  "Pronunciá los números con claridad. Sôm se pronuncia som.";

type AudioPart = { type?: string; data?: string; mime_type?: string };

export function wavFromAudio(data: string, mime = ""): string | null {
  const pcm = Buffer.from(data, "base64");
  if (!pcm.length || pcm.length > 2_500_000) return null;
  if (pcm.toString("ascii", 0, 4) === "RIFF" && pcm.toString("ascii", 8, 12) === "WAVE")
    return data;
  if (!/^audio\/(?:l16|pcm)(?:;|$)/i.test(mime) || pcm.length % 2 !== 0) return null;
  const rate = Number(mime.match(/rate=(\d+)/i)?.[1] ?? 24000);
  if (rate < 8000 || rate > 48000) return null;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]).toString("base64");
}

async function requestVoice(key: string, path: string, payload: unknown, timeoutMs: number) {
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    throw Object.assign(new Error("Speech provider failed"), {
      status: response.status,
      headers: response.headers,
    });
  }
  return response.json();
}

async function generateLegacyVoice(key: string, model: string, text: string) {
  const result = (await requestVoice(
    key,
    `models/${model}:generateContent`,
    {
      contents: [
        { role: "user", parts: [{ text: `${style}\n\nTexto para leer:\n${text}` }] },
      ],
      generationConfig: {
        responseModalities: ["AUDIO"],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: somVoice } } },
      },
    },
    18_000,
  )) as {
    candidates?: { content?: { parts?: { inlineData?: { data?: string; mimeType?: string } }[] } }[];
  };
  const audio = result.candidates?.[0]?.content?.parts?.find((part) => part.inlineData?.data)?.inlineData;
  return audio?.data ? wavFromAudio(audio.data, audio.mimeType) : null;
}

export async function synthesizeSomVoice(
  text: string,
  scope: "general" | "private" = "private",
  cedar = requestCedarPcm,
): Promise<string | null> {
  const key = process.env.GEMINI_API_KEY;
  const cedarKey = scope === "general" ? process.env.VIGIA_CEDAR_OPENAI_API_KEY?.trim() : undefined;
  return firstModelResult([
    ...(cedarKey ? [{
      name: "OpenAI Cedar",
      run: async () => {
        const pcm = await cedar(cedarKey, text);
        return pcm ? wavFromAudio(pcm.toString("base64"), "audio/pcm;rate=24000") : null;
      },
    }] : []),
    ...(key ? geminiVoiceModels(key, text) : []),
  ]);
}

function geminiVoiceModels(key: string, text: string) {
  return [
    {
      name: "Gemini Flash-Lite TTS",
      run: async () => {
        const result = (await requestVoice(
          key,
          "interactions",
          {
            model: "gemini-3.8-flash-lite-tts",
            store: false,
            input: [{
              type: "user_input",
              content: [{ type: "text", text, annotations: [{ type: "speech_metadata", style }] }],
            }],
            response_format: { type: "audio" },
            generation_config: { speech_config: [{ voice: somVoice }] },
          },
          9_000,
        )) as { steps?: { type?: string; content?: AudioPart[] }[] };
        const part = result.steps
          ?.filter((step) => step.type === "model_output")
          .flatMap((step) => step.content ?? [])
          .reverse().find((part) => part.type === "audio" && part.data);
        return part?.data ? wavFromAudio(part.data, part.mime_type) : null;
      },
    },
    {
      name: "Gemini 3.1 Flash TTS",
      run: () => generateLegacyVoice(key, "gemini-3.1-flash-tts-preview", text),
    },
    {
      name: "Gemini 2.5 Flash TTS",
      run: () => generateLegacyVoice(key, "gemini-2.5-flash-preview-tts", text),
    },
  ];
}

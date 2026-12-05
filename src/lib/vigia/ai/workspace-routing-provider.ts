import { firstModelResult } from "./fallback";
import { GEMINI_FLASH_LITE, geminiJson } from "./gemini";
import { parseWorkspaceRoute, type WorkspaceRoutingTopic } from "./workspace-routing";

const qwen = "@cf/qwen/qwen3-30b-a3b-fp8";
const system = 'Sos un selector de secciones de Workspace. Devolvé JSON {"topics":["etiqueta"]} con una o varias de las etiquetas dadas, priorizando las primeras si hay ambigüedad. No agregués otras. No respondás con texto libre.';

async function cloudflare(hints: WorkspaceRoutingTopic[], signal: AbortSignal) {
  const account = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const token = process.env.CLOUDFLARE_WORKERS_AI_TOKEN?.trim();
  if (!account || !token || !/^[a-f\d]{32}$/i.test(account)) return null;
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${qwen}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      messages: [
        { role: "system", content: system },
        { role: "user", content: `Etiquetas en orden: ${JSON.stringify(hints)}. /no_think` },
      ],
      max_tokens: 150,
      temperature: 0.1,
      response_format: { type: "json_object" },
    }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(3000)]),
  });
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    throw Object.assign(new Error("Workspace AI unavailable"), {
      status: response.status, headers: response.headers,
    });
  }
  const body = await response.json() as { success?: boolean; result?: { response?: unknown } };
  const raw = body.success === false ? null : body.result?.response;
  if (typeof raw === "string") return parseWorkspaceRoute(raw.replace(/^\s*<think>[\s\S]*?<\/think>/i, ""), hints);
  return raw && typeof raw === "object" ? parseWorkspaceRoute(JSON.stringify(raw), hints) : null;
}

async function groqQwen(hints: WorkspaceRoutingTopic[], signal: AbortSignal) {
  const key = process.env.GROQ_API_KEY;
  if (!key) return null;
  const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: "qwen/qwen3.8-27b",
      messages: [
        { role: "system", content: system },
        { role: "user", content: JSON.stringify(hints) },
      ],
      max_completion_tokens: 128,
      reasoning_effort: "none",
      temperature: 0.1,
      response_format: { type: "json_object" },
    }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(2500)]),
  });
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    throw Object.assign(new Error("Workspace AI unavailable"), {
      status: response.status, headers: response.headers,
    });
  }
  const body = await response.json() as { choices?: { message?: { content?: string } }[] };
  const raw = body.choices?.[0]?.message?.content;
  return typeof raw === "string" ? parseWorkspaceRoute(raw, hints) : null;
}

export async function resolveWorkspaceRoute(hints: WorkspaceRoutingTopic[], signal?: AbortSignal) {
  if (!hints.length || signal?.aborted) return null;
  const deadline = signal ? AbortSignal.any([signal, AbortSignal.timeout(8000)]) : AbortSignal.timeout(8000);
  const gemini = async () => {
    if (deadline.aborted || !process.env.GEMINI_API_KEY) return null;
    const raw = await geminiJson(
      [{ role: "user", parts: [{ text: JSON.stringify(hints) }] }],
      { model: GEMINI_FLASH_LITE, maxOutputTokens: 128, system, signal: deadline },
    );
    return raw ? parseWorkspaceRoute(raw, hints) : null;
  };
  return firstModelResult<{ topics: WorkspaceRoutingTopic[]; provider: "qwen" | "gemini" }>([
    { name: "Qwen Cloudflare Workspace", run: async () => {
      if (deadline.aborted) return null;
      const topics = await cloudflare(hints, deadline);
      return topics ? { topics, provider: "qwen" as const } : null;
    } },
    { name: "Qwen Groq Workspace", run: async () => {
      if (deadline.aborted) return null;
      const topics = await groqQwen(hints, deadline);
      return topics ? { topics, provider: "qwen" as const } : null;
    } },
    { name: "Gemini Workspace", run: async () => {
      const topics = await gemini();
      return topics ? { topics, provider: "gemini" as const } : null;
    } },
  ]);
}

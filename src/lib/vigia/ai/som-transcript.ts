import type { ChatHistoryMsg } from "./types";

const key = "vigia-som-transcript-v1";
export const SOM_TRANSCRIPT_LIMIT = 80;
export const SOM_CONTEXT_LIMIT = 24;

type TranscriptMessage = ChatHistoryMsg & { localSchedule?: boolean; workspaceScope?: unknown };

export function regularSomTranscript(messages: TranscriptMessage[], limit = SOM_TRANSCRIPT_LIMIT) {
  return messages
    .filter(({ text, localSchedule, workspaceScope }) => text.trim() && !localSchedule && !workspaceScope)
    .slice(-limit)
    .map(({ role, text }) => ({ role, text: text.slice(0, 4000) }));
}

export function readSomTranscript(owner: string): ChatHistoryMsg[] {
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(key) ?? "null");
    if (saved?.owner !== owner || !Array.isArray(saved.messages)) return [];
    return regularSomTranscript(saved.messages.filter((m: TranscriptMessage) =>
      (m?.role === "user" || m?.role === "model") && typeof m.text === "string"));
  } catch {
    return [];
  }
}

export function saveSomTranscript(owner: string, messages: TranscriptMessage[]) {
  try {
    window.sessionStorage.setItem(key, JSON.stringify({ owner, messages: regularSomTranscript(messages) }));
  } catch {
    // The in-memory conversation still works when storage is unavailable.
  }
}

export function clearSomTranscript() {
  try { window.sessionStorage.removeItem(key); } catch { /* Storage is optional. */ }
}

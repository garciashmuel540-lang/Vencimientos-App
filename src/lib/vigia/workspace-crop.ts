import type { WorkspaceCapture } from "./ai/workspace-evidence";

type CropMessage = { type?: string; id?: string; image?: string };
type TwaMessageListener = (message: Record<string, unknown>) => void;

let ready = false;
let lastRmhReady: Record<string, unknown> | null = null;
let twaPortConnected = false;
let lastTwaType = "ninguno";
let twaMessageCount = 0;
let channel: MessagePort | undefined;
const listeners = new Set<() => void>();
const twaListeners = new Set<TwaMessageListener>();
const results = new Map<string, (image: string | null) => void>();

function receiveCrop(data: unknown) {
  if (typeof data !== "string" || data.length > 320_000) return;
  let message: CropMessage;
  try { message = JSON.parse(data); } catch { return; }
  if (!message || !channel) return;
twaMessageCount += 1;
if (typeof message.type === "string") lastTwaType = message.type;
  if (message.type === "vigia-workspace-auto-crop-ready") {
    ready = true;
    for (const listener of listeners) listener();
  }
if (message.type === "vigia-rmh-ready") {
  lastRmhReady = message as Record<string, unknown>;
}
for (const listener of twaListeners) { listener(message as Record<string, unknown>); }
  if (message.type !== "vigia-workspace-crop" || typeof message.id !== "string") return;
  const receive = results.get(message.id);
  if (!receive) return;
  const image = typeof message.image === "string" && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(message.image)
    ? message.image : null;
  receive(image);
}

if (typeof window !== "undefined") {
  window.addEventListener("message", (event) => {
    if (event.origin !== window.location.origin || !event.ports[0]) return;
    channel?.close();
    ready = false;
lastRmhReady = null;
    for (const listener of listeners) listener();
    channel = event.ports[0];
twaPortConnected = true;
    channel.onmessage = ({ data }) => receiveCrop(data);
    receiveCrop(event.data);
  });
}

export function subscribeWorkspaceCrop(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function subscribeTwaMessage(listener: TwaMessageListener) { twaListeners.add(listener); if (lastRmhReady) listener(lastRmhReady); return () => { twaListeners.delete(listener); }; }

export function postTwaMessage(payload: Record<string, unknown>): boolean { if (!channel) return false; try { channel.postMessage(JSON.stringify(payload)); return true; } catch { return false; } }
export const workspaceCropReady = () => ready;
export const workspaceCropNotReady = () => false;

export function requestWorkspaceCrop(path: string, capture: WorkspaceCapture, receive: (image: string | null) => void) {
  if (!ready || !channel) {
    receive(null);
    return;
  }
  const id = crypto.randomUUID();
  const cancel = () => {
    results.delete(id);
    window.clearTimeout(timeout);
  };
  const complete = (image: string | null) => {
    cancel();
    receive(image);
  };
  const timeout = window.setTimeout(() => complete(null), 14_000);
  results.set(id, complete);
  try {
    channel.postMessage(JSON.stringify({ type: "vigia-workspace-crop-request", id, path, ...capture }));
  } catch {
    complete(null);
  }
  return cancel;
}
export const getTwaDebugState = () => ({
  portConnected: twaPortConnected,
  cropReady: ready,
  rmhReady: lastRmhReady !== null,
  messages: twaMessageCount,
  lastType: lastTwaType,
});

const host = "workspace-app-63o.pages.dev";

type CropMessage = { type?: string; id?: string; image?: string };

let ready = false;
let channel: MessagePort | undefined;
const listeners = new Set<() => void>();
const results = new Map<string, (image: string | null) => void>();

function receiveCrop(data: unknown) {
  if (typeof data !== "string" || data.length > 320_000) return;
  let message: CropMessage;
  try { message = JSON.parse(data); } catch { return; }
  if (!message || !channel) return;
  if (message.type === "vigia-workspace-crop-ready") {
    ready = true;
    for (const listener of listeners) listener();
  }
  if (message.type !== "vigia-workspace-crop" || typeof message.id !== "string") return;
  const receive = results.get(message.id);
  if (!receive) return;
  results.delete(message.id);
  const image = typeof message.image === "string" && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(message.image)
    ? message.image : null;
  receive(image);
}

if (typeof window !== "undefined") {
  window.addEventListener("message", (event) => {
    if (event.origin !== window.location.origin || !event.ports[0]) return;
    channel?.close();
    channel = event.ports[0];
    channel.onmessage = ({ data }) => receiveCrop(data);
    receiveCrop(event.data);
  });
}

export function subscribeWorkspaceCrop(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const workspaceCropReady = () => ready;
export const workspaceCropNotReady = () => false;

export function openWorkspaceCrop(path: string, receive: (image: string | null) => void) {
  const id = crypto.randomUUID();
  results.set(id, receive);
  const url = `https://${host}${path}`;
  const intent = `intent://${host}${path}?recorte=${id}#Intent;scheme=vigia-workspace;package=app.vigia.android;S.browser_fallback_url=${encodeURIComponent(url)};end`;
  window.location.assign(intent);
  return () => { results.delete(id); };
}

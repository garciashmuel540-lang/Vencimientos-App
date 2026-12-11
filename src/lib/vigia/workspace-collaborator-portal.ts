export const collaboratorWorkspaceOrigin = "https://workspace-app-63o.pages.dev";

const paths = new Set([
  "/", "/dashboard", "/checklist", "/inventory", "/food-service",
  "/promos-tienda", "/cambios-precio", "/planimetria-tienda",
]);

export function collaboratorWorkspaceUrl(path: string | undefined) {
  return path && paths.has(path) ? collaboratorWorkspaceOrigin + path : null;
}

export function createIsolatedWorkspaceFrame(document: Document, path: string) {
  const url = collaboratorWorkspaceUrl(path);
  if (!url) return null;
  const frame = document.createElement("iframe") as HTMLIFrameElement & { credentialless?: boolean };
  if (!("credentialless" in frame)) return null;
  // Apply isolation before navigation, not as a follow-up React attribute.
  frame.credentialless = true;
  if (frame.credentialless !== true) return null;
  frame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms");
  frame.referrerPolicy = "no-referrer";
  frame.title = "Portal de Workspace de colaboradores";
  frame.className = "block h-full w-full rounded-md border-0 bg-white";
  frame.src = url;
  return frame;
}

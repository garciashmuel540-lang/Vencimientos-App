// Keep Workspace route metadata, mobile viewport tags, and same-origin embedded
// iframes synchronized with Vigía's mobile stylesheet.
const VIEWPORT_CONTENT = "width=device-width, initial-scale=1, maximum-scale=5, viewport-fit=cover";

function ensureViewport(doc) {
  if (!doc?.head) return;
  let meta = doc.querySelector('meta[name="viewport"]');
  if (!meta) {
    meta = doc.createElement("meta");
    meta.setAttribute("name", "viewport");
    meta.setAttribute("content", VIEWPORT_CONTENT);
    doc.head.appendChild(meta);
  } else if (!meta.getAttribute("content")?.includes("width=device-width")) {
    meta.setAttribute("content", VIEWPORT_CONTENT);
  }
}

function syncRoute() {
  if (document.documentElement) {
    document.documentElement.setAttribute("data-vigia-workspace-route", location.pathname);
  }
  ensureViewport(document);
}

function styleFrame(frame) {
  let doc;
  try {
    doc = frame.contentDocument;
  } catch {
    return;
  }
  if (!doc?.documentElement || !doc.URL) return;
  let parsed;
  try {
    parsed = new URL(doc.URL);
  } catch {
    return;
  }
  if (parsed.origin !== location.origin) return;

  ensureViewport(doc);
  const root = doc.documentElement;
  if (/^\/analytics\/Navidad_24_7(?:\.html)?$/i.test(parsed.pathname)) {
    root.dataset.vigiaWorkspaceFrame = "navidad";
  } else if (parsed.pathname.startsWith("/analytics/")) {
    root.dataset.vigiaWorkspaceFrame = "report";
  } else {
    root.dataset.vigiaWorkspaceFrame = "embedded";
  }

  if (!doc.getElementById("vigia-mobile-css")) {
    const stylesheet = document.getElementById("vigia-mobile-css");
    if (stylesheet) (doc.head || root).append(doc.importNode(stylesheet, true));
  }
}

function syncAll() {
  syncRoute();
  document.querySelectorAll("iframe").forEach(styleFrame);
}

if (!window.__vigiaWorkspaceMobileInit) {
  window.__vigiaWorkspaceMobileInit = true;

  document.addEventListener("load", event => {
    if (event.target instanceof HTMLIFrameElement) styleFrame(event.target);
  }, true);

  window.addEventListener("popstate", syncAll);

  ["pushState", "replaceState"].forEach(method => {
    const original = history[method];
    if (typeof original !== "function") return;
    history[method] = function (...args) {
      const result = original.apply(this, args);
      queueMicrotask(syncAll);
      return result;
    };
  });

  if (typeof MutationObserver === "function" && document.documentElement) {
    let pending = false;
    const observer = new MutationObserver(mutations => {
      if (pending) return;
      const hasIframe = mutations.some(m =>
        Array.from(m.addedNodes).some(node =>
          node instanceof HTMLIFrameElement ||
          (node instanceof Element && node.querySelector("iframe") !== null)
        )
      );
      if (!hasIframe) return;
      pending = true;
      requestAnimationFrame(() => {
        pending = false;
        document.querySelectorAll("iframe").forEach(styleFrame);
      });
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }
}

window.__vigiaSyncWorkspaceMobile = syncAll;
syncAll();

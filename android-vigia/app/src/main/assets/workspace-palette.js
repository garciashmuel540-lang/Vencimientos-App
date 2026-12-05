// Runs once in the mobile Workspace document, after the origin check.
// Classify the portal's inline colors without rewriting React-owned styles.
const swatch = document.createElement("span").style;
function colors(groups) {
  const result = new Map();
  for (const [role, values] of Object.entries(groups)) {
    for (const value of values.split(" ")) {
      swatch.color = "#" + value;
      result.set(swatch.color, role);
    }
  }
  return result;
}
const surfaces = colors({
  page: "F0F4F8 F1F5F9 EEF4FA EEF2F7 F5F8FB",
  card: "FFFFFF F7FAFC F8FAFC FAFBFC F4F7FA FEF9F9",
  accent: "E2EDF5 E6EEF5 EBF3FA EAF1F7 EFF6FF EEF4FB EAF3FB EEF3F8",
  brand: "1A3A5C 14304D 0F2440 2E86C1 2563EB",
  "check-ok": "F0FAF4",
  "check-warning": "FEF6EC"
});
const inks = colors({
  text: "1A3A5C 1E293B 0F172A 334155 14304D",
  muted: "64748B 94A3B8 7F9BAD 4A6275 475569 4A6A85 B0C4D4",
  primary: "2563EB 2E86C1 5DADE2 7FC4F0",
  white: "FFFFFF",
  "check-ok": "1A5C3A",
  "check-warning": "8A4B0F"
});
const borders = colors({neutral: "C5D8E8 E2EDF5 E2E8F0 CBD5E1 BFD4F6 F5D5D5"});
// CSSOM keeps named colors as keywords and serializes hex colors as RGB.
surfaces.set("white", "card");
inks.set("white", "white");

const gradientSurfaces = colors({
  feature: "0F2440 1A3A5C 14304D",
  page: "F7FAFC",
  note: "EEF4FF"
});

function backgroundRole(style) {
  const { backgroundImage, backgroundColor } = style;
  if (backgroundImage && backgroundImage !== "none" && backgroundImage !== "initial") {
    if (backgroundImage.startsWith("linear-gradient(")) {
      const firstStop = backgroundImage.match(/rgb\([^)]+\)/)?.[0];
      const role = gradientSurfaces.get(firstStop);
      if (role) return role;
    }
    return "original";
  }
  if (/^rgba\(255, 255, 255,/.test(backgroundColor)) return "tint";
  // An untouched solid badge keeps its own white foreground even when nested
  // inside an adapted card or panel.
  return surfaces.get(backgroundColor) ||
    (backgroundColor && backgroundColor !== "transparent" && backgroundColor !== "initial" && !backgroundColor.startsWith("rgba(") ? "original" : null);
}

function setRole(element, attribute, role) {
  if (role) element.setAttribute(attribute, role);
  else element.removeAttribute(attribute);
}
function classify(element) {
  const s = element.style;
  if (!s) return;
  setRole(element, "data-vigia-bg", backgroundRole(s));
  setRole(element, "data-vigia-ink", inks.get(s.color) ||
    (s.color.startsWith("rgba(255, 255, 255,") ? "light-muted" : null));
  setRole(element, "data-vigia-border", borders.get(s.borderColor));
}
function scan(root) {
  if (root.nodeType !== 1) return;
  if (root.hasAttribute("style")) classify(root);
  root.querySelectorAll("[style]").forEach(classify);
}
scan(document.documentElement);
new MutationObserver(records => {
  for (const record of records) {
    if (record.type === "attributes") classify(record.target);
    else record.addedNodes.forEach(scan);
  }
}).observe(document.documentElement, {subtree:true, childList:true, attributes:true, attributeFilter:["style"]});

// Analytics reports run in separate documents. Give Workspace frames their own
// copy of the viewer stylesheet after navigation, without touching other origins.
function styleReport(frame) {
  const report = frame.contentDocument;
  if (!report?.documentElement || !report.URL.startsWith(location.origin + "/analytics/")) return;
  const root = report.documentElement;
  root.dataset.vigiaPalette = document.documentElement.dataset.vigiaPalette;
  root.dataset.vigiaWorkspaceFrame = /^\/analytics\/Navidad_24_7(?:\.html)?$/i.test(new URL(report.URL).pathname)
    ? "navidad"
    : "report";
  if (!report.getElementById("vigia-mobile-css")) {
    const stylesheet = document.getElementById("vigia-mobile-css");
    if (stylesheet) (report.head || root).append(report.importNode(stylesheet, true));
  }
}
document.addEventListener("load", event => {
  if (event.target instanceof HTMLIFrameElement) styleReport(event.target);
}, true);
document.querySelectorAll("iframe").forEach(styleReport);

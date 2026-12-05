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
  page: "F0F4F8 F1F5F9 EEF4FA EEF2F7 EEF3F8",
  card: "FFFFFF F7FAFC F8FAFC FAFBFC F4F7FA",
  accent: "E2EDF5 E6EEF5 EBF3FA EAF1F7 EFF6FF EEF4FB",
  brand: "1A3A5C 14304D 0F2440 2E86C1 2563EB"
});
const inks = colors({
  text: "1A3A5C 1E293B 0F172A 334155 14304D",
  muted: "64748B 94A3B8 7F9BAD 4A6275 475569",
  primary: "2563EB 2E86C1",
  "on-brand": "5DADE2 FFFFFF"
});
const borders = colors({neutral: "C5D8E8 E2EDF5 E2E8F0 CBD5E1"});
function setRole(element, attribute, role) {
  if (role) element.setAttribute(attribute, role);
  else element.removeAttribute(attribute);
}
function classify(element) {
  const s = element.style;
  if (!s) return;
  const loginGradient = s.backgroundImage.includes("linear-gradient") && s.backgroundImage.includes("rgb(15, 36, 64)");
  setRole(element, "data-vigia-bg", loginGradient ? "page" : surfaces.get(s.backgroundColor));
  setRole(element, "data-vigia-ink", inks.get(s.color) || (s.color.startsWith("rgba(255, 255, 255,") ? "on-brand" : null));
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

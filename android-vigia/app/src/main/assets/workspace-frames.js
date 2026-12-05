// Analytics reports run in separate documents. Give Workspace frames their own
// copy of the viewer stylesheet after navigation, without touching other origins.
function styleReport(frame) {
  const report = frame.contentDocument;
  if (!report?.documentElement || !report.URL.startsWith(location.origin + "/analytics/")) return;
  const root = report.documentElement;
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

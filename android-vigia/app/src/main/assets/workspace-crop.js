// Runs in the original Workspace dashboard in the Android WebView.
(accountId, anchor) => {
  if (location.origin !== "https://workspace-app-63o.pages.dev" || location.pathname !== "/dashboard") return null;
  const normalize = (text) => (text || "").normalize("NFC").replace(/\s+/g, " ").trim();
  let user;
  try { user = JSON.parse(localStorage.getItem("workspace_user") || "null"); } catch { return null; }
  if (!user?.token || String(user.id) !== accountId) return null;
  if ([...document.querySelectorAll('input[type="password"]')].some((input) => input.getClientRects().length)) return null;

  const title = [...document.querySelectorAll("h3")].find((heading) => normalize(heading.textContent) === "Pizarra de zona");
  const panel = title?.parentElement?.parentElement?.parentElement;
  if (!panel) return null;

  const empty = anchor === "La pizarra está vacía";
  const matches = empty
    ? [...panel.querySelectorAll("p")].filter((paragraph) => normalize(paragraph.innerText) === anchor)
    : [...panel.querySelectorAll("article span")].filter((span) =>
      span.style.whiteSpace === "pre-wrap" && normalize(span.innerText).startsWith(normalize(anchor)));
  if (matches.length !== 1) return null;

  const match = matches[0];
  const target = empty ? match.parentElement : match.closest("article");
  if (!target || !match.getClientRects().length) return null;
  match.scrollIntoView({ block: "center", behavior: "instant" });
  const text = match.getBoundingClientRect();
  const card = target.getBoundingClientRect();
  const list = target.parentElement.getBoundingClientRect();
  const left = Math.max(0, card.left, list.left);
  const top = Math.max(0, card.top, list.top);
  const right = Math.min(innerWidth, card.right, list.right);
  const bottom = Math.min(innerHeight, card.bottom, list.bottom, text.bottom + 28);
  const firstLine = match.getClientRects()[0];
  const hit = document.elementFromPoint((firstLine.left + firstLine.right) / 2, (firstLine.top + firstLine.bottom) / 2);
  if (!hit || !match.contains(hit) || right - left < 100 || bottom - top < 32 || text.top < top || text.bottom > bottom) return null;
  return { left, top, right, bottom, width: innerWidth, height: innerHeight };
}

// Runs in the original Workspace dashboard in the Android WebView.
(accountId, anchor, publishedAt, attachment) => {
  if (location.origin !== "https://workspace-app-63o.pages.dev" || location.pathname !== "/dashboard") return null;
  const normalize = (text) => (text || "").normalize("NFC").replace(/\s+/g, " ").trim();
  let user;
  try { user = JSON.parse(localStorage.getItem("workspace_user") || "null"); } catch { return null; }
  if (!user?.token || String(user.id) !== accountId) return null;
  if ([...document.querySelectorAll('input[type="password"]')].some((input) => input.getClientRects().length)) return null;

  const title = [...document.querySelectorAll("h3")].find((heading) => normalize(heading.textContent) === "Pizarra de zona");
  const panel = title?.parentElement?.parentElement?.parentElement;
  if (!panel || (!anchor && !attachment)) return null;

  const date = new Date(publishedAt);
  if (publishedAt && !Number.isFinite(date.getTime())) return null;
  const expectedDate = publishedAt ? normalize(date.toLocaleString("es-NI", {
    weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit",
  })) : "";
  const textAnchor = normalize(anchor);
  const matches = [...panel.querySelectorAll("article")].flatMap((card) => {
    if (expectedDate && ![...card.querySelectorAll("span[title]")].some(
      (label) => normalize(label.title) === expectedDate,
    )) return [];
    const image = [...card.querySelectorAll('img[alt="Imagen adjunta"]')].find((img) => img.src === attachment);
    if (attachment && !image) return [];
    const text = textAnchor && [...card.querySelectorAll("span")].find((span) => {
      if (span.style.whiteSpace !== "pre-wrap") return false;
      const content = normalize(span.innerText);
      return expectedDate && anchor.length < 100 ? content === textAnchor : content.startsWith(textAnchor);
    });
    if (textAnchor && !text) return [];
    return [{ card, text, image }];
  });
  if (matches.length !== 1) return null;

  const { card, text, image } = matches[0];
  const match = text || image;
  if (!match?.getClientRects().length) return null;
  if (match === image) {
    image.scrollIntoView({ block: "center", behavior: "instant" });
    if (!image.complete || image.naturalWidth === 0) return null;
  } else {
    card.scrollIntoView({ block: "start", behavior: "instant" });
  }

  const area = card.getBoundingClientRect();
  const list = card.parentElement.getBoundingClientRect();
  const first = match.getClientRects()[0];
  const last = match.getBoundingClientRect();
  const left = Math.max(0, area.left, list.left);
  const top = Math.max(0, area.top, list.top);
  const right = Math.min(innerWidth, area.right, list.right);
  const bottom = Math.min(innerHeight, area.bottom, list.bottom, top + 540, last.bottom + 28);
  const visibleTop = Math.max(first.top, top);
  const visibleBottom = Math.min(first.bottom, bottom);
  if (right - left < 100 || bottom - top < 32 || visibleBottom <= visibleTop) return null;
  const hit = document.elementFromPoint((first.left + first.right) / 2, (visibleTop + visibleBottom) / 2);
  if (!hit || !match.contains(hit)) return null;
  return { left, top, right, bottom, width: innerWidth, height: innerHeight };
}

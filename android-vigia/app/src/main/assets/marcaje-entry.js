(() => {
  if (location.origin !== "https://marcajeampm.vercel.app" || location.pathname !== "/"
      || window.top !== window || window.vigiaMarcajeEntry) return;
  window.vigiaMarcajeEntry = true;

  let observer;
  const startEntry = () => {
    const choosingType = Array.from(document.querySelectorAll("h2"))
      .some((heading) => heading.textContent.trim() === "¿Qué deseas marcar?");
    if (!choosingType) return;
    const entry = Array.from(document.querySelectorAll("button")).find((button) => {
      if (button.disabled || !button.getClientRects().length) return false;
      const labels = Array.from(button.querySelectorAll("span"), (span) => span.textContent.trim());
      return labels.includes("ENTRADA") && labels.includes("Llegada al turno");
    });
    if (!entry) return;
    observer.disconnect();
    entry.click();
  };
  observer = new MutationObserver(startEntry);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  startEntry();
})();

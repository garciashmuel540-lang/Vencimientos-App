((access) => {
  if (location.origin !== "https://marcajeampm.vercel.app" || location.pathname !== "/"
      || window.top !== window || window.vigiaMarcajeEntry) return;
  window.vigiaMarcajeEntry = true;

  const hasAccess = Array.isArray(access) && /^[A-Z0-9-]{1,16}$/.test(access[0])
    && /^[0-9]{4,8}$/.test(access[1]);
  const deadline = performance.now() + (hasAccess ? 45_000 : 120_000);
  const buttons = () => Array.from(document.querySelectorAll("button"))
    .filter((button) => !button.disabled && button.getClientRects().length);
  const buttonNamed = (label) => buttons().find((button) => button.textContent.trim() === label);
  const hasHeading = (label) => Array.from(document.querySelectorAll("h2"))
    .some((heading) => heading.getClientRects().length && heading.textContent.trim() === label);
  const nextFrame = () => new Promise((resolve) => window.setTimeout(resolve, 80));

  async function waitFor(find) {
    while (performance.now() < deadline && location.pathname === "/") {
      const match = find();
      if (match) return match;
      await nextFrame();
    }
  }

  async function start() {
    const entry = await waitFor(() => hasHeading("¿Qué deseas marcar?") && buttons().find((button) => {
      const labels = Array.from(button.querySelectorAll("span"), (span) => span.textContent.trim());
      return labels.includes("ENTRADA") && labels.includes("Llegada al turno");
    }));
    if (!entry) return;
    entry.click();
    if (!hasAccess) return;

    const codeField = await waitFor(() => hasHeading("Ingresa tu código")
      && document.querySelector('input[placeholder="Ej. GT-A91"]'));
    if (!codeField || codeField.value) return;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(codeField, access[0]);
    codeField.dispatchEvent(new Event("input", { bubbles: true }));
    await nextFrame();
    const lookup = hasHeading("Ingresa tu código") && buttonNamed("Continuar");
    if (!lookup || codeField.value !== access[0]) return;
    lookup.click();

    const method = await waitFor(() => {
      if (hasHeading("Ingresa tu PIN")) return "pin";
      if (hasHeading("¿Cómo quieres autenticarte?")) return "choose";
    });
    if (!method) return;
    if (method === "choose") {
      const pinChoice = buttons().find((button) => Array.from(button.querySelectorAll("div"))
        .some((label) => label.textContent.trim() === "PIN"));
      if (!pinChoice) return;
      pinChoice.click();
    }

    const cleared = await waitFor(() => hasHeading("Ingresa tu PIN") && buttonNamed("Borrar"));
    if (!cleared || buttonNamed("Continuar")) return;
    cleared.click();
    await nextFrame();
    for (const digit of access[1]) {
      const key = hasHeading("Ingresa tu PIN") && buttonNamed(digit);
      if (!key) return;
      key.click();
      await nextFrame();
    }
    // Only advance past the PIN screen. Marcaje handles the remaining
    // verification, including any required area selection and live selfie.
    if (hasHeading("Ingresa tu PIN")) buttonNamed("Continuar")?.click();
  }

  void start().finally(() => {
    if (hasAccess) access.fill("");
  });
})

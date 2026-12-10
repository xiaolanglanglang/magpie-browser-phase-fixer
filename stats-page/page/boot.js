(async () => {
  const fallbackPort = 3491;
  let port = fallbackPort;
  let theme = null;

  try {
    if (window.magpie?.ready) {
      await Promise.race([
        window.magpie.ready,
        new Promise((resolve) => setTimeout(resolve, 1500)),
      ]);
    }
    if (window.magpie?.theme) {
      theme = window.magpie.theme.dark ? "dark" : "light";
    }
    const options = await window.magpie?.options?.get?.();
    const configured = Number(options?.statsPort);
    if (Number.isInteger(configured) && configured > 0) port = configured;
  } catch {
    // The bridge is optional here; the local service is the source of truth.
  }

  try {
    const service = window.magpie?.service;
    const target = service
      ? new URL(service, window.location.href)
      : new URL(`http://127.0.0.1:${port}/`);
    if (theme) target.searchParams.set("theme", theme);
    window.location.replace(target.href);
  } catch {
    window.location.replace(`http://127.0.0.1:${port}/`);
  }
})();

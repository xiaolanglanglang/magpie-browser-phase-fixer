import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  defaultConfigDir,
  defaultLogDir,
  startStatsServer,
} from "./lib/stats.mjs";

const here = dirname(fileURLToPath(import.meta.url));
let running;
let starting;

async function report(input, level, message) {
  const log = input?.client?.app?.log;
  if (typeof log !== "function") {
    console.error("browser-phase stats:", message);
    return;
  }
  try {
    await log({
      body: { service: "browser-phase", level, message },
    });
  } catch (error) {
    console.error("browser-phase stats:", message, error);
  }
}

export async function PageService(input, options = {}) {
  if (running || starting) return {};

  const requested = Number(options?.statsPort);
  const port = Number.isInteger(requested) && requested > 0 ? requested : 3491;
  const configDir =
    input?.directory || process.env.MAGPIE_CONFIG_DIR || defaultConfigDir();
  const statePath =
    process.env.MAGPIE_BROWSER_PHASE_STATE ||
    join(configDir, "browser-phase-stats.json");

  const settings = {
    port,
    logDir: process.env.MAGPIE_LOG_DIR || defaultLogDir(),
    statePath,
    publicDir: join(here, "public"),
  };

  try {
    running = await startStatsServer(settings);
  } catch (error) {
    if (error?.code !== "EADDRINUSE") throw error;
    void report(
      input,
      "warn",
      `port ${port} is busy; retrying for 60s while the previous magpie instance exits`,
    );
    starting = startStatsServer({ ...settings, retryForMs: 60_000 })
      .then((service) => {
        running = service;
      })
      .catch((retryError) => {
        void report(
          input,
          "error",
          `failed to start the stats page: ${retryError?.message ?? retryError}`,
        );
      })
      .finally(() => {
        starting = undefined;
      });
  }
  return {};
}

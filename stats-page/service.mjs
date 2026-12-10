import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  defaultConfigDir,
  defaultLogDir,
  startStatsServer,
} from "./lib/stats.mjs";

const here = dirname(fileURLToPath(import.meta.url));
let running;

export async function PageService(input, options = {}) {
  if (running) return {};

  const requested = Number(options?.statsPort);
  const port = Number.isInteger(requested) && requested > 0 ? requested : 3491;
  const configDir =
    input?.directory || process.env.MAGPIE_CONFIG_DIR || defaultConfigDir();
  const statePath =
    process.env.MAGPIE_BROWSER_PHASE_STATE ||
    join(configDir, "browser-phase-stats.json");

  running = await startStatsServer({
    port,
    logDir: process.env.MAGPIE_LOG_DIR || defaultLogDir(),
    statePath,
    publicDir: join(here, "public"),
  });
  return {};
}

import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { isStandaloneBrowserComplete } from "./lib/phase.mjs";
import { StateStore } from "./lib/state.mjs";

const here = dirname(fileURLToPath(import.meta.url));

let store;

function configDir() {
  if (process.env.MAGPIE_CONFIG_DIR) return process.env.MAGPIE_CONFIG_DIR;
  if (process.platform === "win32") {
    return join(process.env.APPDATA || join(homedir(), "AppData", "Roaming"), "magpie");
  }
  return join(homedir(), ".config", "magpie");
}

function stateStore() {
  if (!store) {
    store = new StateStore({
      // The page reads this file from its own folder; tests point it elsewhere.
      file:
        process.env.MAGPIE_BPS_SNAPSHOT ||
        join(here, "stats-page", "page", "stats.js"),
      legacyFile: join(configDir(), "browser-phase-stats.json"),
    });
  }
  return store;
}

// A page opened before any rewrite still has a snapshot to read.
try {
  stateStore().load();
} catch (error) {
  console.error("browser-phase stats:", error);
}

export function isRewrittenReply(reply) {
  if (!reply || typeof reply !== "object") return false;
  const output = reply.output;
  if (!Array.isArray(output)) return false;
  return output.some(
    (item) => isStandaloneBrowserComplete(item) && item.phase === "commentary",
  );
}

// magpie's host asks every hooks file for onRequest before it loads one.
export function onRequest(body) {
  return body;
}

// The reply here is what the client received, so a rewrite the middleware
// made shows as phase "commentary". Counting is a plain increment, which
// keeps each write the same size.
export async function onResponse(reply, ctx) {
  if (ctx && ctx.protocol && ctx.protocol !== "responses") return;
  if (!isRewrittenReply(reply)) return;
  stateStore().record();
}

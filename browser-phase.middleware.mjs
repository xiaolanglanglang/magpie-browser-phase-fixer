import { isStandaloneBrowserComplete } from "./lib/phase.mjs";

export { isStandaloneBrowserComplete };

export const events = ["response.output_item.done", "response.completed"];

function rewriteMessage(message) {
  if (!isStandaloneBrowserComplete(message)) return false;
  if (message.phase === "commentary") return false;

  message.phase = "commentary";
  return true;
}

// A repeated marker without intervening work must not keep the turn alive.
export function onRequest(body, ctx) {
  if (!ctx || !ctx.state || (ctx.protocol && ctx.protocol !== "responses")) return;
  const input = body && body.input;
  if (!Array.isArray(input)) return;
  for (let i = input.length - 1; i >= 0; i--) {
    const item = input[i];
    if (item && item.type === "reasoning") continue;
    ctx.state.afterBrowserComplete = isStandaloneBrowserComplete(item);
    break;
  }
}

function rewriteResponse(response, ctx) {
  const output = response && response.output;
  if (!Array.isArray(output)) return false;

  let changed = false;
  let markerOnly = true;
  for (let i = 0; i < output.length; i++) {
    const item = output[i];
    if (item && item.type === "reasoning") continue;
    if (rewriteMessage(item)) changed = true;
    else if (!isStandaloneBrowserComplete(item)) markerOnly = false;
  }

  // Codex reads end_turn on the completed response, not on individual items.
  if (
    markerOnly &&
    isStandaloneBrowserComplete(output[output.length - 1]) &&
    (!response.status || response.status === "completed") &&
    !(ctx && ctx.state && ctx.state.afterBrowserComplete) &&
    response.end_turn !== false
  ) {
    response.end_turn = false;
    changed = true;
  }
  return changed;
}

export function onEvent(event, ctx) {
  if (!event || typeof event !== "object") return;
  if (ctx && ctx.protocol && ctx.protocol !== "responses") return;

  if (event.type === "response.output_item.done") {
    return rewriteMessage(event.item) ? event : undefined;
  }

  if (event.type === "response.completed") {
    return rewriteResponse(event.response, ctx) ? event : undefined;
  }
}

export function onResponse(body, ctx) {
  if (!body || typeof body !== "object") return;
  if (ctx && ctx.protocol && ctx.protocol !== "responses") return;

  return rewriteResponse(body, ctx) ? body : undefined;
}

export default {
  events,
  onRequest,
  onEvent,
  onResponse,
};

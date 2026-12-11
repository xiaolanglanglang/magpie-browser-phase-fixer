import { isStandaloneBrowserComplete } from "./lib/phase.mjs";

export { isStandaloneBrowserComplete };

export const events = ["response.output_item.done", "response.completed"];

function rewriteMessage(message) {
  if (!isStandaloneBrowserComplete(message)) return false;
  if (message.phase === "commentary") return false;

  message.phase = "commentary";
  return true;
}

// The rewrite is the whole job here; counting lives in gateway.hooks.mjs,
// which sees the reply the client got.
function rewriteOutput(output) {
  if (!Array.isArray(output)) return 0;

  let changed = 0;
  for (let i = 0; i < output.length; i++) {
    if (rewriteMessage(output[i])) changed += 1;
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
    return event.response && rewriteOutput(event.response.output) > 0
      ? event
      : undefined;
  }
}

export function onResponse(body, ctx) {
  if (!body || typeof body !== "object") return;
  if (ctx && ctx.protocol && ctx.protocol !== "responses") return;

  return rewriteOutput(body.output) > 0 ? body : undefined;
}

export default {
  events,
  onEvent,
  onResponse,
};

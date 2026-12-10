const BROWSER_COMPLETE_PREFIX = "::browser-complete{";
const REWRITE_MARKER = "BROWSER_PHASE_REWRITE_OK";

export const events = ["response.output_item.done", "response.completed"];

function outputText(message) {
  if (!message || typeof message !== "object") return "";
  if (Array.isArray(message.content)) {
    let text = "";
    for (const part of message.content) {
      if (
        part &&
        part.type === "output_text" &&
        typeof part.text === "string"
      ) {
        text += part.text;
      }
    }
    return text;
  }
  return typeof message.text === "string" ? message.text : "";
}

export function isStandaloneBrowserComplete(message) {
  if (!message || message.type !== "message") return false;
  if (message.role && message.role !== "assistant") return false;

  const text = outputText(message).trim();
  return (
    text.startsWith(BROWSER_COMPLETE_PREFIX) &&
    text.endsWith("}") &&
    !text.includes("\n")
  );
}

function rewriteMessage(message) {
  if (!isStandaloneBrowserComplete(message)) return false;
  if (message.phase === "commentary") return false;

  message.phase = "commentary";
  return true;
}

function rewriteKey(message, index) {
  if (message && typeof message.id === "string" && message.id) {
    return "id:" + message.id;
  }
  return "text:" + outputText(message) + ":index:" + index;
}

function noteRewrite(ctx, message, index) {
  let seen = null;
  if (ctx && ctx.state) {
    if (!ctx.state.browserPhaseSeen) ctx.state.browserPhaseSeen = {};
    seen = ctx.state.browserPhaseSeen;
  }
  const key = rewriteKey(message, index);
  if (seen) {
    if (seen[key]) return;
    seen[key] = true;
  }
  const id =
    message && typeof message.id === "string" && message.id
      ? " id=" + message.id
      : "";
  console.log(REWRITE_MARKER + id);
}

function rewriteOutput(output, ctx, offset = 0) {
  if (!Array.isArray(output)) return 0;

  let changed = 0;
  for (let i = 0; i < output.length; i++) {
    const item = output[i];
    if (rewriteMessage(item)) {
      changed += 1;
      noteRewrite(ctx, item, offset + i);
    }
  }
  return changed;
}

export function onEvent(event, ctx) {
  if (!event || typeof event !== "object") return;
  if (ctx && ctx.protocol && ctx.protocol !== "responses") return;

  if (event.type === "response.output_item.done") {
    if (!rewriteMessage(event.item)) return;
    noteRewrite(ctx, event.item, event.output_index ?? 0);
    return event;
  }

  if (event.type === "response.completed") {
    return event.response &&
      rewriteOutput(event.response.output, ctx) > 0
      ? event
      : undefined;
  }
}

export function onResponse(body, ctx) {
  if (!body || typeof body !== "object") return;
  if (ctx && ctx.protocol && ctx.protocol !== "responses") return;

  return rewriteOutput(body.output, ctx) > 0 ? body : undefined;
}

export default {
  events,
  onEvent,
  onResponse,
};

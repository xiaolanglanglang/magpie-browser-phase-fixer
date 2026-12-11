// Shared by the gateway middleware (moejs) and the Bun response hook, so the
// two can never disagree about what a browser-complete message looks like.

export const BROWSER_COMPLETE_PREFIX = "::browser-complete{";

export function outputText(message) {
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

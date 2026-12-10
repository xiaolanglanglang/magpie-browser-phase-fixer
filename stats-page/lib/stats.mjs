import { createServer } from "node:http";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export const REWRITE_MARKER = "BROWSER_PHASE_REWRITE_OK";
const LOG_FILES = ["app.log", "app.old.log"];

export function defaultConfigDir() {
  if (process.env.MAGPIE_CONFIG_DIR) return process.env.MAGPIE_CONFIG_DIR;
  if (process.platform === "win32") {
    return join(process.env.APPDATA || join(homedir(), "AppData", "Roaming"), "magpie");
  }
  return join(homedir(), ".config", "magpie");
}

export function defaultLogDir() {
  if (process.env.MAGPIE_LOG_DIR) return process.env.MAGPIE_LOG_DIR;
  if (process.platform === "darwin") {
    return join(homedir(), "Library", "Logs", "magpie");
  }
  if (process.platform === "win32") {
    return join(
      process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"),
      "magpie",
      "logs",
    );
  }
  return join(process.env.XDG_STATE_HOME || join(homedir(), ".local", "state"), "magpie");
}

export function parseLogTime(line) {
  const match = String(line).match(
    /^(\d{4})\/(\d{2})\/(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/,
  );
  if (!match) return null;
  const [, year, month, day, hour, minute, second] = match;
  const at = new Date(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second),
  );
  return Number.isNaN(at.getTime()) ? null : at;
}

export function parseMarkerLine(line) {
  const match = String(line).match(
    new RegExp(`\\b${REWRITE_MARKER}\\b(?:\\s+id=([^\\s]+))?`),
  );
  if (!match) return null;
  return {
    id: match[1] || "",
    at: parseLogTime(line),
  };
}

export function localDateKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function emptyState() {
  return {
    version: 1,
    total: 0,
    days: {},
    seen: {},
    lastRewriteAt: null,
  };
}

function loadState(path) {
  if (!path) return emptyState();
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    const state = emptyState();
    if (parsed && typeof parsed === "object") {
      if (Number.isFinite(parsed.total)) {
        state.total = Math.max(0, Math.floor(parsed.total));
      }
      if (parsed.days && typeof parsed.days === "object") {
        for (const [day, count] of Object.entries(parsed.days)) {
          if (/^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(count)) {
            state.days[day] = Math.max(0, Math.floor(count));
          }
        }
      }
      if (parsed.seen && typeof parsed.seen === "object") {
        for (const [key, seen] of Object.entries(parsed.seen)) {
          if (seen) state.seen[key] = true;
        }
      }
      if (typeof parsed.lastRewriteAt === "string") {
        state.lastRewriteAt = parsed.lastRewriteAt;
      }
    }
    return state;
  } catch {
    return emptyState();
  }
}

export class StatsTracker {
  constructor({ logDir, statePath, now = () => new Date() } = {}) {
    this.logDir = logDir;
    this.statePath = statePath;
    this.now = now;
    this.state = loadState(statePath);
    this.signatures = new Map();
  }

  refresh() {
    let changed = false;
    for (const name of LOG_FILES) {
      const file = join(this.logDir, name);
      let info;
      try {
        info = statSync(file);
      } catch {
        this.signatures.delete(file);
        continue;
      }
      const signature = `${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}`;
      if (this.signatures.get(file) === signature) continue;

      let text;
      try {
        text = readFileSync(file, "utf8");
      } catch {
        continue;
      }
      this.signatures.set(file, signature);

      for (const line of text.split(/\r?\n/)) {
        const marker = parseMarkerLine(line);
        if (!marker) continue;
        const stamp = marker.at ? marker.at.toISOString() : line;
        const key = marker.id
          ? `${stamp}|id:${marker.id}`
          : `line:${line}`;
        if (this.state.seen[key]) continue;

        this.state.seen[key] = true;
        this.state.total += 1;
        const at = marker.at || this.now();
        const day = localDateKey(at);
        this.state.days[day] = (this.state.days[day] || 0) + 1;
        const iso = at.toISOString();
        if (!this.state.lastRewriteAt || iso > this.state.lastRewriteAt) {
          this.state.lastRewriteAt = iso;
        }
        changed = true;
      }
    }

    if (changed) this.save();
    return this.state;
  }

  save() {
    if (!this.statePath) return;
    mkdirSync(dirname(this.statePath), { recursive: true, mode: 0o700 });
    const temp = `${this.statePath}.tmp`;
    writeFileSync(temp, JSON.stringify(this.state, null, 2) + "\n", {
      encoding: "utf8",
      mode: 0o600,
    });
    renameSync(temp, this.statePath);
  }

  snapshot() {
    this.refresh();
    const now = this.now();
    const today = localDateKey(now);
    const days = [];
    let last7Days = 0;

    for (let ago = 13; ago >= 0; ago -= 1) {
      const date = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() - ago,
      );
      const key = localDateKey(date);
      const count = this.state.days[key] || 0;
      days.push({ date: key, count });
      if (ago < 7) last7Days += count;
    }

    return {
      total: this.state.total,
      today: this.state.days[today] || 0,
      last7Days,
      lastRewriteAt: this.state.lastRewriteAt,
      days,
      generatedAt: now.toISOString(),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    };
  }
}

function pagePolicy(port) {
  const own = [
    `http://127.0.0.1:${port}`,
    `http://localhost:${port}`,
  ];
  return [
    "sandbox allow-scripts",
    "default-src 'none'",
    `script-src 'self' ${own.join(" ")}`,
    `style-src 'self' 'unsafe-inline' ${own.join(" ")}`,
    `connect-src 'self' ${own.join(" ")}`,
    "img-src 'self' data:",
    "font-src 'self'",
    "frame-ancestors * wails:",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
}

function sendJson(res, status, value, head = false) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Cache-Control": "no-store",
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(head ? undefined : body);
}

function sendText(res, status, text) {
  res.writeHead(status, {
    "Cache-Control": "no-store",
    "Content-Type": "text/plain; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(text);
}

function sendPage(res, html, port, head = false) {
  res.writeHead(200, {
    "Cache-Control": "no-store",
    "Content-Security-Policy": pagePolicy(port),
    "Content-Type": "text/html; charset=utf-8",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(head ? undefined : html);
}

function sendAsset(res, body, type, head = false) {
  res.writeHead(200, {
    "Cache-Control": "no-store",
    "Content-Type": type,
    "X-Content-Type-Options": "nosniff",
  });
  res.end(head ? undefined : body);
}

function listenOnce(server, port, host) {
  return new Promise((resolve, reject) => {
    const onError = (error) => {
      server.off("listening", onListening);
      reject(error);
    };
    const onListening = () => {
      server.off("error", onError);
      resolve();
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, host);
  });
}

async function listenWithRetry(
  server,
  port,
  host,
  { retryForMs, retryDelayMs },
) {
  const deadline = Date.now() + Math.max(0, retryForMs);
  let delay = Math.max(1, retryDelayMs);

  for (;;) {
    try {
      await listenOnce(server, port, host);
      return;
    } catch (error) {
      if (error?.code !== "EADDRINUSE" || Date.now() >= deadline) throw error;
      const wait = Math.min(delay, Math.max(1, deadline - Date.now()));
      await new Promise((resolve) => setTimeout(resolve, wait));
      delay = Math.min(Math.round(delay * 1.5), 2000);
    }
  }
}

export async function startStatsServer({
  port = 3491,
  host = "127.0.0.1",
  logDir = defaultLogDir(),
  statePath,
  publicDir,
  now,
  retryForMs = 0,
  retryDelayMs = 500,
} = {}) {
  if (!publicDir) throw new Error("publicDir is required");
  const tracker = new StatsTracker({ logDir, statePath, now });
  tracker.refresh();

  let boundPort = port;
  const server = createServer((req, res) => {
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Headers": "Content-Type",
        "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "no-store",
      });
      res.end();
      return;
    }

    const method = req.method || "GET";
    if (method !== "GET" && method !== "HEAD") {
      sendText(res, 405, "method not allowed");
      return;
    }
    const url = new URL(req.url || "/", "http://127.0.0.1");
    if (url.pathname === "/api/stats") {
      sendJson(res, 200, tracker.snapshot(), method === "HEAD");
      return;
    }
    if (url.pathname === "/favicon.ico") {
      res.writeHead(204);
      res.end();
      return;
    }

    let file;
    let type;
    if (url.pathname === "/" || url.pathname === "/index.html") {
      file = join(publicDir, "index.html");
      type = "text/html; charset=utf-8";
    } else if (url.pathname === "/app.js") {
      file = join(publicDir, "app.js");
      type = "text/javascript; charset=utf-8";
    } else if (url.pathname === "/style.css") {
      file = join(publicDir, "style.css");
      type = "text/css; charset=utf-8";
    } else {
      sendText(res, 404, "not found");
      return;
    }

    if (!existsSync(file)) {
      sendText(res, 404, "not found");
      return;
    }
    const body = readFileSync(file, "utf8");
    if (type.startsWith("text/html")) {
      sendPage(res, body, boundPort, method === "HEAD");
    } else {
      sendAsset(res, body, type, method === "HEAD");
    }
  });

  await listenWithRetry(server, port, host, { retryForMs, retryDelayMs });

  const address = server.address();
  if (address && typeof address === "object") boundPort = address.port;
  const timer = setInterval(() => {
    try {
      tracker.refresh();
    } catch (error) {
      console.error("browser-phase stats:", error);
    }
  }, 3000);
  timer.unref?.();

  return {
    server,
    tracker,
    url: `http://${host}:${boundPort}`,
    close: () =>
      new Promise((resolve, reject) => {
        clearInterval(timer);
        server.closeAllConnections?.();
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

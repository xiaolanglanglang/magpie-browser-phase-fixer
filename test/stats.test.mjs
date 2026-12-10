import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  StatsTracker,
  localDateKey,
  parseMarkerLine,
  startStatsServer,
} from "../stats-page/lib/stats.mjs";

function line(date, id) {
  return `${date} middleware browser-phase [info]: BROWSER_PHASE_REWRITE_OK id=${id}`;
}

function tempDir(t) {
  const root = mkdtempSync(join(tmpdir(), "magpie-browser-phase-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test("parses the rewrite marker and its local timestamp", () => {
  const marker = parseMarkerLine(line("2026/12/10 12:34:56", "msg_1"));
  assert.equal(marker.id, "msg_1");
  assert.equal(localDateKey(marker.at), "2026-12-10");
  assert.equal(marker.at.getHours(), 12);
});

test("counts unique markers across log rotation", (t) => {
  const root = tempDir(t);
  const logDir = join(root, "logs");
  const statePath = join(root, "stats.json");
  mkdirSync(logDir);

  writeFileSync(
    join(logDir, "app.old.log"),
    line("2026/12/10 10:00:00", "msg_a") + "\n",
  );
  writeFileSync(
    join(logDir, "app.log"),
    line("2026/12/10 10:01:00", "msg_b") + "\n",
  );

  const tracker = new StatsTracker({
    logDir,
    statePath,
    now: () => new Date(2026, 11, 10, 12),
  });
  tracker.refresh();
  assert.equal(tracker.state.total, 2);

  // The same marker appearing again is not a second rewrite.
  writeFileSync(
    join(logDir, "app.log"),
    [
      line("2026/12/10 10:01:00", "msg_b"),
      line("2026/12/10 10:02:00", "msg_c"),
    ].join("\n") + "\n",
  );
  tracker.refresh();
  assert.equal(tracker.state.total, 3);

  // Rotation replaces the old file with the previous current log.
  renameSync(join(logDir, "app.log"), join(logDir, "app.old.log"));
  writeFileSync(
    join(logDir, "app.log"),
    line("2026/12/10 10:03:00", "msg_d") + "\n",
  );
  tracker.refresh();
  assert.equal(tracker.state.total, 4);

  const reloaded = new StatsTracker({
    logDir,
    statePath,
    now: () => new Date(2026, 11, 10, 12),
  });
  reloaded.refresh();
  assert.equal(reloaded.state.total, 4);
});

test("treats the same message id at different times as separate rewrites", (t) => {
  const root = tempDir(t);
  const logDir = join(root, "logs");
  mkdirSync(logDir);
  writeFileSync(
    join(logDir, "app.log"),
    [
      line("2026/12/10 10:00:00", "msg_reused"),
      line("2026/12/10 10:01:00", "msg_reused"),
    ].join("\n") + "\n",
  );

  const tracker = new StatsTracker({
    logDir,
    statePath: join(root, "stats.json"),
    now: () => new Date(2026, 11, 10, 12),
  });
  tracker.refresh();

  assert.equal(tracker.state.total, 2);
});

test("builds today, seven-day, and fourteen-day summaries", (t) => {
  const root = tempDir(t);
  const logDir = join(root, "logs");
  mkdirSync(logDir);
  writeFileSync(
    join(logDir, "app.log"),
    [
      line("2026/12/10 09:00:00", "msg_today_1"),
      line("2026/12/10 10:00:00", "msg_today_2"),
      line("2026/12/04 10:00:00", "msg_week"),
      line("2026/12/03 10:00:00", "msg_old"),
    ].join("\n") + "\n",
  );

  const tracker = new StatsTracker({
    logDir,
    statePath: join(root, "stats.json"),
    now: () => new Date(2026, 11, 10, 12),
  });
  const result = tracker.snapshot();

  assert.equal(result.total, 4);
  assert.equal(result.today, 2);
  assert.equal(result.last7Days, 3);
  assert.equal(result.days.length, 14);
  assert.equal(result.days.at(-1).date, "2026-12-10");
  assert.deepEqual(
    result.days.filter((day) => day.count > 0),
    [
      { date: "2026-12-03", count: 1 },
      { date: "2026-12-04", count: 1 },
      { date: "2026-12-10", count: 2 },
    ],
  );
});

test("serves the stats API and dashboard", async (t) => {
  const root = tempDir(t);
  const logDir = join(root, "logs");
  mkdirSync(logDir);
  writeFileSync(
    join(logDir, "app.log"),
    line("2026/12/10 10:00:00", "msg_http") + "\n",
  );

  const publicDir = fileURLToPath(
    new URL("../stats-page/public", import.meta.url),
  );
  const service = await startStatsServer({
    port: 0,
    logDir,
    statePath: join(root, "stats.json"),
    publicDir,
  });

  try {
    const response = await fetch(service.url + "/api/stats");
    assert.equal(response.status, 200);
    const stats = await response.json();
    assert.equal(stats.total, 1);

    const page = await fetch(service.url + "/");
    assert.equal(page.status, 200);
    assert.match(await page.text(), /改写统计/);

    const script = await fetch(service.url + "/app.js");
    assert.equal(script.status, 200);
    assert.match(await script.text(), /api\/stats/);
  } finally {
    await service.close();
  }
});

test("waits for a busy port to be released, then serves stats", async (t) => {
  const root = tempDir(t);
  const logDir = join(root, "logs");
  mkdirSync(logDir);
  writeFileSync(
    join(logDir, "app.log"),
    line("2026/12/10 10:00:00", "msg_retry") + "\n",
  );

  const blocker = createNetServer();
  await new Promise((resolve) => blocker.listen(0, "127.0.0.1", resolve));
  const port = blocker.address().port;
  const release = setTimeout(() => blocker.close(), 80);
  t.after(() => {
    clearTimeout(release);
    if (blocker.listening) blocker.close();
  });

  const publicDir = fileURLToPath(
    new URL("../stats-page/public", import.meta.url),
  );
  const service = await startStatsServer({
    port,
    retryForMs: 2000,
    retryDelayMs: 10,
    logDir,
    statePath: join(root, "stats.json"),
    publicDir,
  });

  try {
    const response = await fetch(service.url + "/api/stats");
    assert.equal(response.status, 200);
    const stats = await response.json();
    assert.equal(stats.total, 1);
  } finally {
    await service.close();
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  SLOTS,
  StateStore,
  alignTo,
  bump,
  dateKey,
  emptyState,
  migrateLegacy,
  parseScript,
  toScript,
} from "../lib/state.mjs";

function tempDir(t) {
  const root = mkdtempSync(join(tmpdir(), "magpie-bps-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test("an empty state ends its window on today", () => {
  const now = new Date(2026, 11, 10, 12);
  const state = emptyState(now);

  assert.equal(state.n, 0);
  assert.equal(state.l, null);
  assert.equal(state.d.length, SLOTS);
  assert.equal(state.s, "2026-11-27");
});

test("each rewrite bumps the total and today's slot", () => {
  const now = new Date(2026, 11, 10, 12);
  const state = emptyState(now);

  bump(state, new Date(2026, 11, 10, 9));
  bump(state, new Date(2026, 11, 10, 10));

  assert.equal(state.n, 2);
  assert.equal(state.d.at(-1), 2);
  assert.equal(state.l, new Date(2026, 11, 10, 10).getTime());
});

test("the window rolls forward across days, dropping what fell off", () => {
  const state = emptyState(new Date(2026, 11, 10, 12));
  state.d[SLOTS - 1] = 5;
  state.n = 5;

  alignTo(state, "2026-12-13");

  assert.equal(state.s, "2026-11-30");
  assert.equal(state.d[SLOTS - 4], 5);
  assert.equal(state.d.at(-1), 0);

  alignTo(state, "2027-01-10");
  assert.equal(state.s, "2026-12-28");
  assert.deepEqual(state.d, Array(SLOTS).fill(0));
});

test("a backdated day stays out of the window", () => {
  const state = emptyState(new Date(2026, 11, 10, 12));
  bump(state, new Date(2026, 11, 10, 10));

  bump(state, new Date(2026, 10, 1, 10));

  assert.equal(state.n, 2);
  assert.equal(state.d.at(-1), 1);
});

test("the snapshot script carries the state and reads back", () => {
  const state = emptyState(new Date(2026, 11, 10, 12));
  bump(state, new Date(2026, 11, 10, 10));

  const text = toScript(state);
  assert.match(text, /^globalThis\.__BPS__=\{/);
  assert.deepEqual(parseScript(text), state);
});

test("the legacy file migrates its total and the days still in range", () => {
  const now = new Date(2026, 11, 10, 12);
  const state = migrateLegacy(
    {
      version: 1,
      total: 4,
      days: { "2026-12-10": 2, "2026-12-04": 1, "2026-11-01": 1 },
      seen: { a: true, b: true, c: true, d: true },
      lastRewriteAt: "2026-12-10T02:00:00.000Z",
    },
    now,
  );

  assert.equal(state.n, 4);
  assert.equal(state.d.at(-1), 2);
  assert.equal(state.d.reduce((sum, count) => sum + count, 0), 3);
  assert.equal(state.l, Date.parse("2026-12-10T02:00:00.000Z"));
  assert.equal("seen" in state, false);
});

test("the store writes where the page reads, and keeps counting", (t) => {
  const root = tempDir(t);
  const file = join(root, "stats-page", "page", "stats.js");
  const store = new StateStore({ file, now: () => new Date(2026, 11, 10, 12) });

  store.load();
  assert.match(readFileSync(file, "utf8"), /"n":0/);

  store.record();
  store.record();

  const reopened = new StateStore({
    file,
    now: () => new Date(2026, 11, 10, 12),
  });
  assert.equal(reopened.load().n, 2);
});

test("the legacy JSON is read once, then the snapshot leads", (t) => {
  const root = tempDir(t);
  const file = join(root, "stats.js");
  const legacyFile = join(root, "browser-phase-stats.json");
  mkdirSync(root, { recursive: true });
  writeFileSync(
    legacyFile,
    JSON.stringify({ total: 7, days: { [dateKey(new Date())]: 7 } }),
  );

  const store = new StateStore({
    file,
    legacyFile,
    now: () => new Date(2026, 11, 10, 12),
  });
  assert.equal(store.load().n, 7);

  store.record();
  assert.equal(store.state.n, 8);

  const again = new StateStore({
    file,
    legacyFile,
    now: () => new Date(2026, 11, 10, 12),
  });
  assert.equal(again.load().n, 8);
});

test("a half-written snapshot is ignored rather than trusted", () => {
  assert.equal(parseScript('globalThis.__BPS__={"v":1,"n":3'), null);
  assert.equal(parseScript("not a snapshot"), null);
});

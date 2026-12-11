import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

// The page reads a fixed-size snapshot: a 14-slot ring of day counts, the
// running total and the last rewrite's time. No date keys and no per-message
// bookkeeping, so every write costs the same whatever the history.
export const SLOTS = 14;
export const SNAPSHOT_GLOBAL = "__BPS__";

export function dateKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

const DAY_MS = 86_400_000;

export function isDateKey(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

// Whole days from one local date key to another, rounded so a daylight
// saving change is still one day.
export function dayOffset(fromKey, toKey) {
  const from = Date.parse(`${fromKey}T00:00:00`);
  const to = Date.parse(`${toKey}T00:00:00`);
  if (Number.isNaN(from) || Number.isNaN(to)) return 0;
  return Math.round((to - from) / DAY_MS);
}

export function shiftDayKey(key, days) {
  const at = new Date(`${key}T00:00:00`);
  at.setDate(at.getDate() + days);
  return dateKey(at);
}

export function emptyState(now = new Date()) {
  return {
    v: 1,
    n: 0,
    l: null,
    s: shiftDayKey(dateKey(now), -(SLOTS - 1)),
    d: Array(SLOTS).fill(0),
  };
}

// Moves the window so its last slot is todayKey, keeping what still fits.
export function alignTo(state, todayKey) {
  const offset = dayOffset(state.s, shiftDayKey(todayKey, -(SLOTS - 1)));
  if (offset === 0) return state;

  if (offset > 0) {
    const kept = offset >= SLOTS ? [] : state.d.slice(offset);
    state.d = [...kept, ...Array(SLOTS - kept.length).fill(0)];
  } else {
    const back = Math.min(-offset, SLOTS);
    state.d = [...Array(back).fill(0), ...state.d.slice(0, SLOTS - back)];
  }
  state.s = shiftDayKey(todayKey, -(SLOTS - 1));
  return state;
}

export function bump(state, at) {
  const day = dateKey(at);
  // A rewrite dated after the window rolls it forward; one dated before it
  // still counts toward the total, but has no slot to land in.
  if (dayOffset(state.s, day) >= SLOTS) alignTo(state, day);

  state.n += 1;
  const index = dayOffset(state.s, day);
  if (index >= 0 && index < SLOTS) state.d[index] += 1;

  const ms = at.getTime();
  if (!state.l || ms > state.l) state.l = ms;
  return state;
}

export function toScript(state) {
  return `globalThis.${SNAPSHOT_GLOBAL}=${JSON.stringify(state)};\n`;
}

function normalize(raw) {
  if (!raw || typeof raw !== "object") return null;
  if (!isDateKey(raw.s)) return null;

  const state = {
    v: 1,
    n: Number.isFinite(raw.n) && raw.n > 0 ? Math.floor(raw.n) : 0,
    l: Number.isFinite(raw.l) && raw.l > 0 ? Math.floor(raw.l) : null,
    s: raw.s,
    d: Array(SLOTS).fill(0),
  };
  const days = Array.isArray(raw.d) ? raw.d : [];
  for (let i = 0; i < SLOTS; i += 1) {
    const count = Number(days[i]);
    state.d[i] = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
  }
  return state;
}

export function parseScript(text) {
  if (typeof text !== "string") return null;
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return normalize(JSON.parse(text.slice(start, end + 1)));
  } catch {
    return null;
  }
}

// The version this replaces kept a `seen` entry per rewrite and a date key
// per day. Only the totals are carried over; `seen` is dropped, since a
// response hook sees each rewrite once.
export function migrateLegacy(legacy, now = new Date()) {
  if (!legacy || typeof legacy !== "object") return null;

  const state = emptyState(now);
  const today = dateKey(now);
  state.s = shiftDayKey(today, -(SLOTS - 1));

  const days = legacy.days && typeof legacy.days === "object" ? legacy.days : {};
  let summed = 0;
  for (const [key, count] of Object.entries(days)) {
    if (!isDateKey(key) || !Number.isFinite(count) || count <= 0) continue;
    summed += Math.floor(count);
    const index = dayOffset(state.s, key);
    if (index >= 0 && index < SLOTS) state.d[index] += Math.floor(count);
  }

  const total = Number.isFinite(legacy.total) ? Math.floor(legacy.total) : summed;
  state.n = Math.max(0, total);

  const last = Date.parse(legacy.lastRewriteAt);
  state.l = Number.isNaN(last) ? null : last;
  return state;
}

export function writeAtomic(file, text) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.tmp`;
  writeFileSync(temp, text, { encoding: "utf8", mode: 0o600 });
  renameSync(temp, file);
}

// Holds the snapshot in memory and writes it where the page reads it. The
// snapshot file is the source of truth; the old JSON is read once, only when
// no snapshot exists yet.
export class StateStore {
  constructor({ file, legacyFile, now = () => new Date() } = {}) {
    this.file = file;
    this.legacyFile = legacyFile;
    this.now = now;
    this.state = null;
  }

  load() {
    let state = null;

    if (this.file && existsSync(this.file)) {
      state = parseScript(readFileSync(this.file, "utf8"));
    }
    if (!state && this.legacyFile && existsSync(this.legacyFile)) {
      try {
        state = migrateLegacy(
          JSON.parse(readFileSync(this.legacyFile, "utf8")),
          this.now(),
        );
      } catch {
        state = null;
      }
    }
    if (!state) state = emptyState(this.now());

    this.state = alignTo(state, dateKey(this.now()));
    this.write();
    return this.state;
  }

  record(at = this.now()) {
    if (!this.state) this.load();
    bump(this.state, at);
    this.write();
    return this.state;
  }

  write() {
    if (!this.file || !this.state) return;
    writeAtomic(this.file, toScript(this.state));
  }
}


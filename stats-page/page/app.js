const $ = (id) => document.getElementById(id);
const number = new Intl.NumberFormat("zh-CN");
const timeFormat = new Intl.DateTimeFormat("zh-CN", {
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

const SLOTS = 14;
const POLL_MS = 3000;

const chart = $("chart");
const status = $("status");
const refresh = $("refresh");

let timer;
let loading;
let visible = true;

function setStatus(text, error = false) {
  status.classList.toggle("error", error);
  status.replaceChildren();
  const dot = document.createElement("span");
  dot.className = "dot";
  dot.setAttribute("aria-hidden", "true");
  status.append(dot, document.createTextNode(text));
}

function showTime(value) {
  if (!value) return "还没有记录";
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return "还没有记录";
  return timeFormat.format(at);
}

function dayKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

// The snapshot names the day its first slot is; the rest follow from it. The
// file is only re-aligned when the hook starts, so a page left open past
// midnight moves the window to its own today before drawing.
function daysFrom(snapshot) {
  const start = new Date(`${snapshot.s}T00:00:00`);
  if (Number.isNaN(start.getTime())) return [];
  const days = Array.from({ length: SLOTS }, (_, index) => {
    const at = new Date(start);
    at.setDate(at.getDate() + index);
    const count = Number(snapshot.d?.[index]);
    return {
      date: dayKey(at),
      count: Number.isFinite(count) && count > 0 ? count : 0,
    };
  });

  const today = dayKey(new Date());
  while (days.length && days.at(-1).date < today) {
    days.shift();
    days.push({ date: today, count: 0 });
  }
  return days;
}

let drawn;

function render(snapshot) {
  const days = daysFrom(snapshot);
  if (!days.length) return;
  const counts = days.map((day) => day.count);

  const signature = `${snapshot.n}|${snapshot.l}|${counts.join(",")}`;
  if (signature === drawn) {
    setStatus("已连接 · 自动刷新");
    return;
  }
  drawn = signature;

  $("total").textContent = number.format(snapshot.n || 0);
  $("today").textContent = number.format(counts.at(-1) || 0);
  $("week").textContent = number.format(
    counts.slice(-7).reduce((sum, count) => sum + count, 0),
  );
  $("last").textContent = showTime(snapshot.l);

  const max = Math.max(1, ...counts);
  chart.replaceChildren();
  for (const [index, day] of days.entries()) {
    const item = document.createElement("div");
    item.className =
      "day" + (index === days.length - 1 ? " today" : "");
    item.title = `${day.date}: ${number.format(day.count)} 次`;

    const wrap = document.createElement("div");
    wrap.className = "bar-wrap";
    const bar = document.createElement("div");
    bar.className = "bar" + (day.count ? "" : " zero");
    bar.style.height = `${
      day.count ? Math.max(8, (day.count / max) * 100) : 3
    }px`;
    wrap.append(bar);

    const label = document.createElement("span");
    label.className = "day-label";
    label.textContent = day.date.slice(5).replace("-", "/");

    item.append(wrap, label);
    chart.append(item);
  }

  setStatus("已连接 · 自动刷新");
}

// The page's own folder is the only thing its sandbox can load, so a fresh
// snapshot arrives as a script rather than a request: a new query string
// keeps it out of any cache.
function load() {
  if (loading) return loading;
  refresh.disabled = true;

  loading = new Promise((resolve) => {
    const script = document.createElement("script");
    const timeout = setTimeout(() => done(false), 5000);
    const done = (ok) => {
      clearTimeout(timeout);
      script.remove();
      resolve(ok);
    };
    script.onload = () => {
      const snapshot = globalThis.__BPS__;
      if (snapshot && typeof snapshot === "object") {
        render(snapshot);
        done(true);
      } else {
        done(false);
      }
    };
    script.onerror = () => done(false);
    script.src = `stats.js?t=${Date.now()}`;
    document.head.append(script);
  })
    .then((ok) => {
      if (!ok) setStatus("读取失败，点击刷新重试", true);
      return ok;
    })
    .finally(() => {
      loading = undefined;
      refresh.disabled = false;
    });

  return loading;
}

function schedule() {
  clearInterval(timer);
  timer = undefined;
  if (!visible) return;
  timer = setInterval(load, POLL_MS);
}

refresh.addEventListener("click", load);

async function start() {
  try {
    if (window.magpie?.ready) {
      await Promise.race([
        window.magpie.ready,
        new Promise((resolve) => setTimeout(resolve, 1500)),
      ]);
    }
    if (window.magpie?.onVisibility) {
      window.magpie.onVisibility((next) => {
        visible = next;
        if (visible) {
          load();
          schedule();
        } else {
          schedule();
        }
      });
    }
  } catch {
    // The bridge is optional; the snapshot is the source of truth.
  }

  load();
  schedule();
}

start();

const $ = (id) => document.getElementById(id);
const number = new Intl.NumberFormat("zh-CN");
const timeFormat = new Intl.DateTimeFormat("zh-CN", {
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

const queryTheme = new URLSearchParams(location.search).get("theme");
if (queryTheme === "dark" || queryTheme === "light") {
  document.documentElement.dataset.theme = queryTheme;
}

const endpoint = new URL("api/stats", location.href);
const chart = $("chart");
const status = $("status");
const refresh = $("refresh");
let busy = false;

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

function render(data) {
  $("total").textContent = number.format(data.total || 0);
  $("today").textContent = number.format(data.today || 0);
  $("week").textContent = number.format(data.last7Days || 0);
  $("last").textContent = showTime(data.lastRewriteAt);

  const days = Array.isArray(data.days) ? data.days : [];
  const max = Math.max(1, ...days.map((day) => Number(day.count) || 0));
  chart.replaceChildren();
  for (const day of days) {
    const item = document.createElement("div");
    item.className = "day" + (day.date === days.at(-1)?.date ? " today" : "");
    item.title = `${day.date}: ${number.format(day.count || 0)} 次`;

    const wrap = document.createElement("div");
    wrap.className = "bar-wrap";
    const bar = document.createElement("div");
    bar.className = "bar" + (day.count ? "" : " zero");
    bar.style.height = `${day.count ? Math.max(8, (day.count / max) * 100) : 3}px`;
    wrap.append(bar);

    const label = document.createElement("span");
    label.className = "day-label";
    label.textContent = day.date.slice(5).replace("-", "/");

    item.append(wrap, label);
    chart.append(item);
  }

  setStatus("已连接 · 自动刷新");
}

async function load() {
  if (busy) return;
  busy = true;
  refresh.disabled = true;
  try {
    const response = await fetch(endpoint, { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    render(await response.json());
  } catch (error) {
    setStatus("读取失败，点击刷新重试", true);
    console.error(error);
  } finally {
    busy = false;
    refresh.disabled = false;
  }
}

refresh.addEventListener("click", load);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) load();
});

load();
setInterval(load, 5000);

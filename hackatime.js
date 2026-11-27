// ============ Hackatime (public stats: no API key needed) ============
const HK = CONFIG.hackatime;

function todayString() {
  const d = new Date();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${month}-${day}`;
}

function formatTime(seconds) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return h ? `${h}h ${m}m` : `${m}m`;
}

function drawList(listEl, items, total) {
  const rows = items
    .map((it) => ({ name: it.name, seconds: it.total_seconds ?? it.seconds ?? 0 }))
    .filter((it) => it.seconds > 0)
    .sort((a, b) => b.seconds - a.seconds)
    .slice(0, HK.maxItems);
  listEl.innerHTML = "";
  if (!rows.length) {
    listEl.innerHTML = '<li class="sub">Nothing yet today</li>';
    return;
  }
  rows.forEach((it) => {
    const percent = total ? Math.max(3, (it.seconds / total) * 100) : 0;
    const li = document.createElement("li");
    li.innerHTML =
      '<div class="row"><span class="name"></span><span class="sub"></span></div>' +
      `<div class="bar"><i style="width:${percent}%"></i></div>`;
    li.querySelector(".name").textContent = it.name;
    li.querySelector(".sub").textContent = formatTime(it.seconds);
    listEl.appendChild(li);
  });
}

async function loadHackatime() {
  if (HK.username.startsWith("YOUR")) {
    $("hk-status").textContent = "Add your username in config.js";
    return;
  }
  const url = "https://hackatime.hackclub.com/api/v1/users/" +
    encodeURIComponent(HK.username) + "/stats" +
    "?features=projects,languages&start_date=" + todayString();
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error("HTTP " + res.status);
    const json = await res.json();
    const data = json.data || json;
    const total = data.total_seconds || 0;
    $("hk-total").textContent = formatTime(total);
    drawList($("hk-projects"), data.projects || [], total);
    drawList($("hk-langs"), data.languages || [], total);
    $("hk-status").textContent = "Updated " +
      new Date().toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
  } catch (err) {
    $("hk-status").textContent = "Couldn't load Hackatime (" + err.message + ")";
  }
}
loadHackatime();
setInterval(loadHackatime, HK.refreshMin * 60 * 1000);

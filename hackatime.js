// ============ Hackatime (public stats: no API key needed) ============
const HK = CONFIG.hackatime;
const HK_RING = 263.9; // length of the ring's circle (2 x pi x 42)

// Date as YYYY-MM-DD, `daysAgo` days before today
function hkDate(daysAgo) {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${month}-${day}`;
}

function formatTime(seconds) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return h ? `${h}h ${m}m` : `${m}m`;
}

async function hkStats(startDate) {
  const url = "https://hackatime.hackclub.com/api/v1/users/" +
    encodeURIComponent(HK.username) + "/stats" +
    "?features=projects,languages&start_date=" + startDate;
  const res = await fetch(url);
  if (!res.ok) throw new Error("HTTP " + res.status);
  const json = await res.json();
  return json.data || json;
}

function drawList(listEl, items, total) {
  const rows = items
    .map((it) => ({ name: it.name, seconds: it.total_seconds ?? it.seconds ?? 0 }))
    .filter((it) => it.seconds > 0)
    .sort((a, b) => b.seconds - a.seconds)
    .slice(0, HK.maxItems);
  listEl.innerHTML = "";
  if (!rows.length) {
    // Empty day: a short note plus two faint placeholder bars, so the layout still looks full
    listEl.innerHTML = '<li class="empty">Nothing yet today</li>' +
      '<li class="ghost"><div class="bar"><i></i></div></li>' +
      '<li class="ghost"><div class="bar"><i></i></div></li>';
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

function drawRing(total) {
  const goalMin = HK.goalMin || 120;
  const percent = (total / (goalMin * 60)) * 100;
  $("hk-ring-fill").style.strokeDashoffset = HK_RING * (1 - Math.min(100, percent) / 100);
  $("hk-percent").textContent = Math.round(percent) + "%";
  const goalText = goalMin % 60 === 0 ? goalMin / 60 + "h" : formatTime(goalMin * 60);
  $("hk-goal").textContent = "of " + goalText + " goal";
}

async function loadHackatime() {
  if (HK.username.startsWith("YOUR")) {
    $("hk-status").textContent = "Add your username in config.js";
    return;
  }
  try {
    const today = await hkStats(hkDate(0));
    const total = today.total_seconds || 0;
    $("hk-total").textContent = formatTime(total);
    drawRing(total);
    drawList($("hk-projects"), today.projects || [], total);
    drawList($("hk-langs"), today.languages || [], total);
    $("hk-status").textContent = "Updated " + new Date().toLocaleTimeString("en-US", {
      hour: "2-digit", minute: "2-digit", hour12: !CONFIG.use24h
    });
  } catch (err) {
    $("hk-status").textContent = "Couldn't load Hackatime (" + err.message + ")";
  }
  try {
    const week = await hkStats(hkDate(6));
    $("hk-week").textContent = formatTime(week.total_seconds || 0);
  } catch {
    $("hk-week").textContent = "--";
  }
}

drawRing(0);
loadHackatime();
setInterval(loadHackatime, HK.refreshMin * 60 * 1000);

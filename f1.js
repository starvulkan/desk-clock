const F1 = CONFIG.f1;
const F1_API = "https://api.openf1.org/v1";
const F1_HOUR = 60 * 60 * 1000;
const F1_DAY = 24 * F1_HOUR;
const F1_PAD = 12 * F1_HOUR;          // padding around bundled calendar weekends
const F1_LIVE_PAD = 2 * F1_HOUR;      // padding around OpenF1-derived weekends
const F1_LEAD = 5 * 60 * 1000;        // "live" window opens 5 min before a session
const F1_LAG = 90 * 60 * 1000;        // and can run 90 min past its planned end
const F1_SESSIONS_TTL = 30 * F1_DAY;
const F1_CALENDAR_TTL = 60 * F1_DAY;

const F1_SHORT = {
  "Practice 1": "FP1",
  "Practice 2": "FP2",
  "Practice 3": "FP3",
  "Sprint Qualifying": "Sprint Quali",
  "Sprint": "Sprint",
  "Qualifying": "Qualifying",
  "Race": "Race"
};

// Same track slugs as P1xp's tracks.js, so image names match both projects
const F1_BY_CIRCUIT = {
  "sakhir": "bahrain", "jeddah": "saudi-arabia", "melbourne": "australia",
  "albert park": "australia", "suzuka": "japan", "shanghai": "china",
  "miami": "miami", "imola": "emilia-romagna", "monaco": "monaco",
  "montreal": "canada", "gilles villeneuve": "canada", "catalunya": "barcelona",
  "barcelona": "barcelona", "madrid": "madrid", "madring": "madrid",
  "spielberg": "austria", "red bull ring": "austria", "silverstone": "britain",
  "hungaroring": "hungary", "spa": "belgium", "zandvoort": "netherlands",
  "monza": "italy", "baku": "azerbaijan", "singapore": "singapore",
  "marina bay": "singapore", "austin": "united-states", "cota": "united-states",
  "americas": "united-states", "mexico": "mexico", "interlagos": "brazil",
  "sao paulo": "brazil", "las vegas": "las-vegas", "lusail": "qatar",
  "losail": "qatar", "yas marina": "abu-dhabi", "kuala lumpur": "malaysia",
  "portimao": "portugal", "algarve": "portugal", "istanbul": "turkiye"
};

const F1_BY_COUNTRY = {
  "bahrain": "bahrain", "saudi arabia": "saudi-arabia", "australia": "australia",
  "japan": "japan", "china": "china", "italy": "italy", "monaco": "monaco",
  "canada": "canada", "spain": "barcelona", "austria": "austria",
  "united kingdom": "britain", "great britain": "britain", "hungary": "hungary",
  "belgium": "belgium", "netherlands": "netherlands", "azerbaijan": "azerbaijan",
  "singapore": "singapore", "united states": "united-states", "mexico": "mexico",
  "brazil": "brazil", "qatar": "qatar", "united arab emirates": "abu-dhabi",
  "malaysia": "malaysia", "portugal": "portugal", "turkey": "turkiye",
  "turkiye": "turkiye"
};

let f1Sessions = [];
let f1Weekends = [];
let f1Track = null;
let f1WasLive = false;
let f1PhotoUrl = null;

// ---------- One-time setup through the address (never stored in the code) ----------
// #ghtoken=...    saves the banner token on this device
// #clearbanners   forgets downloaded banners so they download fresh
(function f1HashCommands() {
  const hash = location.hash;
  if (!hash) return;
  const token = hash.match(/ghtoken=([\w-]+)/);
  if (token) localStorage.setItem("f1:ghToken", token[1]);
  if (hash.includes("clearbanners") && window.caches) caches.delete("f1-tracks");
  if (token || hash.includes("clearbanners")) {
    history.replaceState(null, "", location.pathname + location.search);
  }
})();

// ---------- Saved copies (localStorage) ----------
function f1Read(key) {
  try { return JSON.parse(localStorage.getItem("f1:" + key)); } catch { return null; }
}

function f1Write(key, value) {
  try { localStorage.setItem("f1:" + key, JSON.stringify(value)); } catch { /* storage full: skip */ }
}

function f1Fresh(entry, year, ttl) {
  return !!(entry && Array.isArray(entry.rows) && entry.rows.length &&
    entry.year === year && Date.now() - entry.savedAt < ttl);
}

// ---------- Shaping the data ----------
function f1Normalise(raw) {
  return {
    key: raw.session_key,
    meeting: raw.meeting_key,
    short: F1_SHORT[raw.session_name] || raw.session_name,
    circuit: raw.circuit_short_name || raw.location || "",
    gp: raw.meeting_name || "",
    country: raw.country_name || "",
    start: new Date(raw.date_start).getTime(),
    end: new Date(raw.date_end).getTime()
  };
}

function f1Valid(s) {
  return Number.isFinite(s.start) && Number.isFinite(s.end);
}

function f1ParseRound(round) {
  const at = Date.parse(round.start + "T00:00:00Z");
  const shut = Date.parse(round.end + "T23:59:59Z");
  return { ...round, at, from: at - F1_PAD, to: shut + F1_PAD };
}

function f1WeekendsFrom(rows) {
  const meetings = new Map();
  for (const s of rows) {
    const m = meetings.get(s.meeting);
    if (!m) {
      meetings.set(s.meeting, {
        name: s.gp || s.country || s.circuit, country: s.country,
        circuit: s.circuit, at: s.start, shut: s.end
      });
    } else {
      m.at = Math.min(m.at, s.start);
      m.shut = Math.max(m.shut, s.end);
    }
  }
  return [...meetings.values()]
    .map((m) => ({
      ...m, from: m.at - F1_LIVE_PAD, to: m.shut + F1_LIVE_PAD,
      end: new Date(m.shut).toISOString().slice(0, 10)
    }))
    .sort((a, b) => a.from - b.from);
}

// ---------- Loading: saved copy -> bundled file -> OpenF1 ----------
async function f1LoadWeekends(year) {
  const saved = f1Read("calendar");
  if (f1Fresh(saved, year, F1_CALENDAR_TTL)) return saved.rows;
  try {
    const res = await fetch("f1/calendar.json");
    const file = await res.json();
    const rounds = (file.seasons && file.seasons[year]) || [];
    return rounds.map(f1ParseRound).sort((a, b) => a.from - b.from);
  } catch {
    return [];
  }
}

async function f1LoadSessions(year) {
  const saved = f1Read("sessions");
  if (f1Fresh(saved, year, F1_SESSIONS_TTL)) return saved.rows;
  try {
    const res = await fetch("f1/sessions.json");
    const file = await res.json();
    if (file.year !== year || !Array.isArray(file.rows)) return [];
    return file.rows.map(f1Normalise).filter(f1Valid).sort((a, b) => a.start - b.start);
  } catch {
    return [];
  }
}

async function f1Refresh(year) {
  try {
    const res = await fetch(`${F1_API}/sessions?year=${year}`);
    if (!res.ok) return null; // 401/403 = locked right now: keep the local data
    const raw = await res.json();
    if (!Array.isArray(raw) || !raw.length) return null;
    const rows = raw.map(f1Normalise).filter(f1Valid).sort((a, b) => a.start - b.start);

    try {
      const meta = await fetch(`${F1_API}/meetings?year=${year}`);
      if (meta.ok) {
        const names = new Map((await meta.json()).map((m) => [m.meeting_key, m.meeting_name]));
        for (const r of rows) if (!r.gp) r.gp = names.get(r.meeting) || r.country;
      }
    } catch { /* GP names are optional */ }

    f1Write("sessions", { year, savedAt: Date.now(), rows });
    const weekends = f1WeekendsFrom(rows);
    if (weekends.length) {
      f1Weekends = weekends;
      f1Write("calendar", { year, savedAt: Date.now(), rows: weekends });
    }
    return rows;
  } catch {
    return null;
  }
}

// ---------- What to show (same rules as P1xp's targetFrom) ----------
function f1Target(now) {
  const rows = f1Sessions;

  const exact = rows.find((s) => now >= s.start && now <= s.end);
  if (exact) return { kind: "live", session: exact, at: exact.start, slack: false };

  let loose = null;
  rows.forEach((s, i) => {
    const after = rows[i + 1];
    const until = Math.min(s.end + F1_LAG, after ? after.start - F1_LEAD : Infinity);
    if (now >= s.start - F1_LEAD && now <= until) loose = s;
  });
  if (loose) return { kind: "live", session: loose, at: loose.start, slack: true };

  const next = rows.find((s) => s.start > now);
  if (next) return { kind: "session", session: next, at: next.start };
  const here = f1Weekends.find((w) => now >= w.from && now <= w.to);
  if (here) return { kind: "weekend", weekend: here, at: here.at };
  const soon = f1Weekends.find((w) => w.from > now);
  if (soon) return { kind: "weekend", weekend: soon, at: soon.at };
  return { kind: "none", at: null };
}

// ---------- Formatting ----------
function f1Pad(n) {
  return String(n).padStart(2, "0");
}

function f1Countdown(target, now) {
  const total = Math.max(0, Math.floor((target - now) / 1000));
  const days = Math.floor(total / 86400);
  const clock = `${f1Pad(Math.floor(total / 3600) % 24)}:${f1Pad(Math.floor(total / 60) % 60)}:${f1Pad(total % 60)}`;
  return days > 0 ? `${days}d ${clock}` : clock;
}

function f1Elapsed(start, now) {
  const total = Math.max(0, Math.floor((now - start) / 1000));
  return `${f1Pad(Math.floor(total / 3600))}:${f1Pad(Math.floor(total / 60) % 60)}:${f1Pad(total % 60)}`;
}

function f1LocalTime(ms) {
  return new Date(ms).toLocaleString("en-US", {
    weekday: "short", hour: "2-digit", minute: "2-digit", hour12: !CONFIG.use24h
  });
}

function f1Day(ms) {
  return new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

// ---------- Your own track banner images ----------
function f1Plain(text) {
  return String(text || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

function f1SlugFor(place) {
  if (!place) return null;
  const circuit = f1Plain(place.circuit);
  for (const [needle, slug] of Object.entries(F1_BY_CIRCUIT)) {
    if (circuit.includes(needle)) return slug;
  }
  return F1_BY_COUNTRY[f1Plain(place.country)] || null;
}

async function f1TrackUrl(slug) {
  const key = `${location.origin}/__tracks/${slug}.jpg`;
  const cache = window.caches ? await caches.open("f1-tracks") : null;

  let res = cache ? await cache.match(key) : null;
  if (!res) {
    const token = localStorage.getItem("f1:ghToken");
    if (!token) return null;
    const download = await fetch(`https://api.github.com/repos/${F1.imagesRepo}/contents/${slug}.jpg`, {
      headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github.raw+json" }
    });
    if (!download.ok) return null;
    if (cache) await cache.put(key, download.clone());
    res = download;
  }
  return URL.createObjectURL(await res.blob());
}

async function f1SetTrack(place) {
  const slug = f1SlugFor(place);
  if (slug === f1Track) return;
  f1Track = slug;
  const photo = $("f1-photo");
  photo.classList.remove("on");
  if (!slug) return;

  try {
    const url = await f1TrackUrl(slug);
    if (f1Track !== slug) return;           // track changed while downloading
    if (!url) { f1Track = null; return; }   // no token or no image yet: retry next minute
    if (f1PhotoUrl) URL.revokeObjectURL(f1PhotoUrl);
    f1PhotoUrl = url;
    photo.style.backgroundImage = `url("${url}")`;
    photo.classList.add("on");
  } catch {
    f1Track = null; // network hiccup: retry next minute
  }
}

// ---------- Drawing ----------
function renderF1Countdown() {
  const now = Date.now();
  const pick = f1Target(now);
  const time = $("f1-time");
  let running = false;

  if (pick.kind === "none") {
    $("f1-label").textContent = "Season finished. See ya next year!";
    time.textContent = "--:--:--";
    $("f1-when").textContent = "";
  } else if (pick.kind === "weekend") {
    const started = pick.at <= now;
    $("f1-label").textContent = started ? "Race weekend" : "Next race weekend";
    time.textContent = started ? "--:--:--" : f1Countdown(pick.at, now);
    $("f1-when").textContent = f1Day(pick.at) + " – " + f1Day(Date.parse(pick.weekend.end + "T12:00:00Z"));
  } else if (pick.kind === "live" && pick.slack && now > pick.session.end) {
    // No live feed on the clock, so once the planned end passes we call it finished
    const next = f1Sessions.find((s) => s.start > now);
    $("f1-label").textContent = pick.session.short + " ┃ just finished";
    time.textContent = "--:--:--";
    $("f1-when").textContent = next ? "Next: " + next.short + " · " + f1LocalTime(next.start) : "";
  } else {
    const live = pick.kind === "live";
    const short = pick.session.short;
    running = live && !pick.slack;
    $("f1-label").textContent = !live ? "Next up: " + short
    : running ? short + " is live" : short + " ┃ waiting for the session";
    time.textContent = !live ? f1Countdown(pick.at, now)
    : running ? f1Elapsed(pick.session.start, now) : "--:--:--";
    $("f1-when").textContent = f1LocalTime(pick.at);
  }

  $("screen-f1").classList.toggle("live", running);
  if (running && !f1WasLive && F1.autoSwitch) goTo(3);
  f1WasLive = running;
}

function renderF1Weekend() {
  const now = Date.now();
  const pick = f1Target(now);
  const list = $("f1-sched");
  list.textContent = "";

  if (pick.kind === "none") {
    $("f1-gp").textContent = "Formula 1";
    $("f1-circuit").textContent = "";
    f1SetTrack(null);
    return;
  }

  if (pick.kind === "weekend") {
    $("f1-gp").textContent = pick.weekend.name;
    $("f1-circuit").textContent = pick.weekend.circuit;
    f1SetTrack(pick.weekend);
    list.innerHTML = '<li class="sub">Session times not out yet</li>';
    return;
  }

  const target = pick.session;
  $("f1-gp").textContent = target.gp || target.country;
  $("f1-circuit").textContent = target.circuit;
  f1SetTrack(target);

  for (const s of f1Sessions.filter((x) => x.meeting === target.meeting)) {
    const li = document.createElement("li");
    li.dataset.state = now < s.start ? "upcoming" : now <= s.end ? "live" : "finished";
    const name = document.createElement("span");
    name.className = "name";
    name.textContent = s.short;
    const when = document.createElement("span");
    when.className = "when";
    when.textContent = f1LocalTime(s.start);
    li.append(name, when);
    list.append(li);
  }
}

// ---------- Start ----------
async function loadF1() {
  const year = new Date().getUTCFullYear();
  f1Weekends = await f1LoadWeekends(year);
  f1Sessions = await f1LoadSessions(year);
  renderF1Weekend();
  renderF1Countdown();

  const fresh = await f1Refresh(year);
  if (fresh) {
    f1Sessions = fresh;
    renderF1Weekend();
  }
}

loadF1();
setInterval(renderF1Countdown, 1000);
setInterval(renderF1Weekend, 60 * 1000);
setInterval(loadF1, F1.refreshMin * 60 * 1000);

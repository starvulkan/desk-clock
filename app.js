// ============ Helpers ============
const $ = (id) => document.getElementById(id);

// ============ Theme (colors from config.js) ============
const rootStyle = document.documentElement.style;
rootStyle.setProperty("--c1", CONFIG.colors.c1);
rootStyle.setProperty("--c2", CONFIG.colors.c2);
rootStyle.setProperty("--c3", CONFIG.colors.c3);
if (CONFIG.lite) document.body.classList.add("lite");

// ============ Swipeable screens + dots ============
const screens = $("screens");
const dots = document.querySelectorAll(".dots span");

function currentScreen() {
  return Math.round(screens.scrollLeft / screens.clientWidth);
}

function goTo(index) {
  screens.scrollTo({ left: index * screens.clientWidth, behavior: "smooth" });
}

function updateDots() {
  const active = currentScreen();
  dots.forEach((dot, n) => dot.classList.toggle("on", n === active));
}

screens.addEventListener("scroll", updateDots, { passive: true });
dots.forEach((dot, n) => dot.addEventListener("click", () => goTo(n)));
updateDots();

// ============ Clock + date ============
function tick() {
  const now = new Date();
  let hours = now.getHours();
  const ampm = hours >= 12 ? "PM" : "AM";
  if (!CONFIG.use24h) hours = hours % 12 || 12;
  const h = CONFIG.use24h ? String(hours).padStart(2, "0") : String(hours);
  const m = String(now.getMinutes()).padStart(2, "0");
  const s = now.getSeconds();

  $("time").innerHTML = `${h}<span class="colon${s % 2 ? " dim" : ""}">:</span>${m}`;
  $("ampm").textContent = CONFIG.use24h ? "" : ampm;
  $("date").textContent = now.toLocaleDateString("en-US", {
    weekday: "long", month: "long", day: "numeric"
  });

  // Small clock on the other screens
  const mini = CONFIG.use24h ? `${h}:${m}` : `${h}:${m} ${ampm}`;
  document.querySelectorAll(".mini-clock").forEach((el) => { el.textContent = mini; });

  // Seconds bar: fills across the minute, snaps back at :00
  const bar = $("sec-bar");
  bar.style.transition = s === 0 ? "none" : "width 1s linear";
  bar.style.width = (s / 59) * 100 + "%";
}

// Make the time as big as the card allows: size it so the widest time ("00:00") just fits
function fitClock() {
  const box = document.querySelector(".clock-time");
  const probe = document.createElement("span");
  probe.className = "time";
  probe.style.cssText = "position:absolute;visibility:hidden;font-size:100px;white-space:nowrap";
  probe.textContent = "00:00";
  box.appendChild(probe);
  const widthPerPx = probe.offsetWidth / 100;
  probe.remove();
  const room = box.clientWidth - $("ampm").offsetWidth - 10;
  const size = Math.min(room / widthPerPx, box.clientHeight * 0.95);
  $("time").style.fontSize = Math.floor(size) + "px";
}

tick();
setInterval(tick, 1000);
fitClock();
if (document.fonts) document.fonts.ready.then(fitClock);
window.addEventListener("resize", fitClock);

// ============ Weather (Open-Meteo: free, no API key) ============
function weatherInfo(code, isDay) {
  if (code === 0) return [isDay ? "☀️" : "🌙", "Clear"];
  if (code <= 2) return [isDay ? "🌤️" : "☁️", "Partly cloudy"];
  if (code === 3) return ["☁️", "Overcast"];
  if (code <= 48) return ["🌫️", "Fog"];
  if (code <= 57) return ["🌦️", "Drizzle"];
  if (code <= 67) return ["🌧️", "Rain"];
  if (code <= 77) return ["❄️", "Snow"];
  if (code <= 82) return ["🌧️", "Showers"];
  if (code <= 86) return ["🌨️", "Snow showers"];
  return ["⛈️", "Thunderstorm"];
}

async function loadWeather() {
  const w = CONFIG.weather;
  const url = "https://api.open-meteo.com/v1/forecast" +
    `?latitude=${w.lat}&longitude=${w.lon}` +
    "&current=temperature_2m,weather_code,is_day" +
    "&daily=temperature_2m_max,temperature_2m_min" +
    `&temperature_unit=${w.unit}&timezone=auto`;
  try {
    const res = await fetch(url);
    const data = await res.json();
    const [icon, desc] = weatherInfo(data.current.weather_code, data.current.is_day);
    $("w-icon").textContent = icon;
    $("w-temp").textContent = Math.round(data.current.temperature_2m) + "°";
    $("w-desc").textContent = desc;
    $("w-range").textContent =
      "↑ " + Math.round(data.daily.temperature_2m_max[0]) + "°   ↓ " +
      Math.round(data.daily.temperature_2m_min[0]) + "°";
  } catch (err) {
    $("w-desc").textContent = "Weather unavailable";
  }
}
loadWeather();
setInterval(loadWeather, CONFIG.weather.refreshMin * 60 * 1000);

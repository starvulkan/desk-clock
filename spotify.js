window.addEventListener("error", (e) => console.log("[desk-clock] JS error: " + e.message + " @ " + e.filename + ":" + e.lineno));

// ============ Spotify (Authorization Code + PKCE: no client secret needed) ============
const SP = CONFIG.spotify;
const SCOPES = "user-read-currently-playing user-read-playback-state user-modify-playback-state";
const ICON_PLAY = "M8 5v14l11-7z";
const ICON_PAUSE = "M6 5h4v14H6zM14 5h4v14h-4z";

const sp = { playing: false, progress: 0, duration: 0, polledAt: 0, trackId: null };
let wasPlaying = false;

// "What Lovers Do (feat. SZA)" -> "What Lovers Do" (featured artists already show in the artist line)
function spCleanTitle(name) {
  const clean = name
    .replace(/\s*[(\[](feat\.?|ft\.?|with)\s[^)\]]*[)\]]/gi, "")
    .replace(/\s+-\s+.*\b(remaster(ed)?|version|edit|mix|live)\b.*$/i, "")
    .trim();
  return clean || name;
}

// 83000 ms -> "1:23"
function spTime(ms) {
  const total = Math.floor((ms || 0) / 1000);
  return Math.floor(total / 60) + ":" + String(total % 60).padStart(2, "0");
}

// ---------- Logging in ----------
function randomString(length) {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const values = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(values, (v) => chars[v % chars.length]).join("");
}

async function makeChallenge(verifier) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return btoa(String.fromCharCode(...new Uint8Array(hash)))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function login() {
  const verifier = randomString(64);
  localStorage.setItem("sp_verifier", verifier);
  const params = new URLSearchParams({
    client_id: SP.clientId,
    response_type: "code",
    redirect_uri: SP.redirectUri,
    scope: SCOPES,
    code_challenge_method: "S256",
    code_challenge: await makeChallenge(verifier)
  });
  console.log("[desk-clock] login: going to Spotify, will return to " + SP.redirectUri);
  location.href = "https://accounts.spotify.com/authorize?" + params;
}

function saveTokens(data) {
  localStorage.setItem("sp_access", data.access_token);
  localStorage.setItem("sp_expires", Date.now() + (data.expires_in - 60) * 1000);
  if (data.refresh_token) localStorage.setItem("sp_refresh", data.refresh_token);
}

let spRefreshing = null; // the refresh in progress, shared so two polls never refresh at once

let spLastError = ""; // last login problem, shown on the Connect screen

async function requestToken(body) {
  const res = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body)
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    const detail = err.error_description || err.error || "";
    spLastError = "Spotify login failed (" + res.status + (detail ? ": " + detail : "") + ")";
    console.log("[desk-clock] " + spLastError);
    // Only forget the refresh token if Spotify says it's dead AND no newer one was saved meanwhile
    if (res.status === 400 && body.grant_type === "refresh_token" && err.error === "invalid_grant" &&
        localStorage.getItem("sp_refresh") === body.refresh_token) {
      localStorage.removeItem("sp_refresh");
    }
    return null;
  }
  const data = await res.json();
  spLastError = "";
  console.log("[desk-clock] token OK (" + body.grant_type + ")");
  saveTokens(data);
  return data.access_token;
}

async function handleRedirect() {
  console.log("[desk-clock] page loaded: " + location.href.replace(/code=[^&]+/, "code=(hidden)"));
  const params = new URLSearchParams(location.search);
  const code = params.get("code");
  const error = params.get("error");
  if (!code && !error) return;
  history.replaceState(null, "", location.pathname); // clean the address right away

  if (error) {
    spLastError = "Spotify refused the login (" + error + ")";
  } else if (!localStorage.getItem("sp_verifier")) {
    spLastError = "Login data was lost before Spotify came back. Tap Connect again.";
  } else {
    await requestToken({
      client_id: SP.clientId,
      grant_type: "authorization_code",
      code: code,
      redirect_uri: SP.redirectUri,
      code_verifier: localStorage.getItem("sp_verifier")
    });
  }
  setTimeout(() => goTo(1), 300); // land on the Spotify screen to see how it went
}

function refreshToken() {
  const refresh = localStorage.getItem("sp_refresh");
  if (!refresh) return Promise.resolve(null);
  if (!spRefreshing) {
    spRefreshing = requestToken({ client_id: SP.clientId, grant_type: "refresh_token", refresh_token: refresh })
      .finally(() => { spRefreshing = null; });
  }
  return spRefreshing;
}

async function getToken() {
  const expires = Number(localStorage.getItem("sp_expires") || 0);
  if (Date.now() < expires) return localStorage.getItem("sp_access");
  return refreshToken();
}

// ---------- Talking to Spotify ----------
async function spotify(path, method = "GET", retried = false) {
  const token = await getToken();
  // No token: only "logged out" if there's no refresh token left; otherwise it's a hiccup
  if (!token) return localStorage.getItem("sp_refresh") ? { error: "no token" } : { loggedOut: true };
  const res = await fetch("https://api.spotify.com/v1" + path, {
    method: method,
    headers: { Authorization: "Bearer " + token }
  });
  if (res.status === 401 && !retried) {
    // Token rejected early: get a fresh one and try once more
    localStorage.removeItem("sp_expires");
    return spotify(path, method, true);
  }
  if (!res.ok) {
    // 429 = "too many requests": Spotify may say how many seconds to wait in Retry-After
    return { error: res.status, retryAfter: Number(res.headers.get("Retry-After")) || 0 };
  }
  const text = await res.text();
  try { return text ? JSON.parse(text) : {}; } catch { return {}; }
}

// ---------- Drawing the player ----------
function showLogin(message) {
  $("sp-login").classList.remove("hidden");
  $("sp-player").classList.add("hidden");
  if (message || spLastError) $("sp-msg").textContent = message || spLastError;
}

function showTrack(item) {
  const screen = $("screen-spotify");
  if (!item) {
    sp.trackId = null;
    $("sp-title").textContent = "Nothing playing";
    $("sp-title").className = "sp-title";
    $("sp-artist").textContent = "";
    $("sp-cover").style.opacity = 0;
    screen.classList.remove("has-cover");
    return;
  }
  if (item.id === sp.trackId) return;
  sp.trackId = item.id;
  $("sp-artist").classList.remove("status");
  const images = (item.album && item.album.images) || item.images || [];
  const title = spCleanTitle(item.name);
  $("sp-title").textContent = title;
  $("sp-title").className = "sp-title" + (title.length > 34 ? " xlong" : title.length > 20 ? " long" : "");
  $("sp-artist").textContent = item.artists
    ? item.artists.map((a) => a.name).join(", ")
    : (item.show ? item.show.name : "");
  if (images.length) {
    $("sp-cover").src = images[0].url;
    $("sp-cover").style.opacity = 1;
    $("sp-bg").style.backgroundImage = `url("${images[0].url}")`;
    screen.classList.add("has-cover");
  }
}

function setPlaying(playing) {
  sp.playing = playing;
  $("screen-spotify").classList.toggle("playing", playing);
  $("sp-play-icon").setAttribute("d", playing ? ICON_PAUSE : ICON_PLAY);
}

// Status messages use the artist line, but may wrap onto two lines so nothing gets cut off
function spStatus(text) {
  $("sp-artist").textContent = text;
  $("sp-artist").classList.add("status");
}

let spPausedUntil = 0; // when Spotify rate-limits us, we stay quiet until this time
let spBackoff = 60;     // seconds to wait if Spotify doesn't say how long (doubles each time)

function spPauseFor(seconds) {
  spPausedUntil = Date.now() + seconds * 1000;
  const until = new Date(spPausedUntil).toLocaleTimeString("en-US", {
    hour: "2-digit", minute: "2-digit", hour12: !CONFIG.use24h
  });
  console.log("[desk-clock] Spotify rate limit: pausing until " + until);
  return until;
}

async function poll() {
  if (SP.clientId.startsWith("PASTE")) {
    showLogin("Add your Spotify Client ID in config.js");
    return;
  }
  if (Date.now() < spPausedUntil) return; // still waiting out a rate limit
  try {
    const data = await spotify("/me/player/currently-playing?additional_types=episode");
    if (data.loggedOut) { showLogin(); return; }

    // Logged in from here on: always show the player, even when something went wrong
    $("sp-login").classList.add("hidden");
    $("sp-player").classList.remove("hidden");

    if (data.error === 429) {
      const until = spPauseFor(data.retryAfter || spBackoff);
      if (!data.retryAfter) spBackoff = Math.min(spBackoff * 2, 1800);
      showTrack(null);
      setPlaying(false);
      spStatus("Spotify rate limit · retrying at " + until);
      $("glance").textContent = "";
      return;
    }
    if (data.error) {
      if (!sp.trackId) spStatus("Can't reach Spotify (" + data.error + ") · retrying");
      return;
    }
    spBackoff = 60;

    showTrack(data.item || null);
    sp.progress = data.progress_ms || 0;
    sp.duration = data.item ? data.item.duration_ms : 0;
    $("sp-duration").textContent = spTime(sp.duration);
    sp.polledAt = Date.now();
    setPlaying(!!data.is_playing);
    $("glance").textContent = data.is_playing && data.item
      ? "♪ " + spCleanTitle(data.item.name) + (data.item.artists ? " — " + data.item.artists[0].name : "")
      : "";
    if (sp.playing && !wasPlaying && SP.autoSwitch) goTo(1);
    wasPlaying = sp.playing;
  } catch (err) {
    // Network hiccup: show it, and try again on the next poll
    if (!sp.trackId) spStatus("Offline · retrying");
  }
}

// Smooth progress bar between polls
setInterval(() => {
  const elapsed = sp.playing ? Date.now() - sp.polledAt : 0;
  const position = Math.min(sp.duration, sp.progress + elapsed);
  $("sp-bar").style.width = (sp.duration ? (position / sp.duration) * 100 : 0) + "%";
  $("sp-elapsed").textContent = spTime(position);
}, 250);

// ---------- Controls (need Spotify Premium) ----------
async function command(path, method) {
  if (Date.now() < spPausedUntil) return;
  await spotify(path, method);
  setTimeout(poll, 500);
}

$("sp-play").addEventListener("click", () => {
  sp.progress += sp.playing ? Date.now() - sp.polledAt : 0;
  sp.polledAt = Date.now();
  setPlaying(!sp.playing);
  command(sp.playing ? "/me/player/play" : "/me/player/pause", "PUT");
});
$("sp-next").addEventListener("click", () => command("/me/player/next", "POST"));
$("sp-prev").addEventListener("click", () => command("/me/player/previous", "POST"));
$("sp-login-btn").addEventListener("click", login);

// ---------- Start ----------
function spNextDelay() {
  if (Date.now() < spPausedUntil) return spPausedUntil - Date.now() + 1000;
  const busy = sp.playing || currentScreen() === 1;
  return (busy ? SP.pollSec : SP.idleSec || 20) * 1000;
}

async function spLoop() {
  await poll();
  setTimeout(spLoop, spNextDelay());
}

handleRedirect().finally(spLoop);

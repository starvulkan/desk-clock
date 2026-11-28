const CONFIG = {
  // Neon palette (purple, blue, cyan). Change these to re-theme everything.
  colors: { c1: "#8b5cf6", c2: "#3b82f6", c3: "#22d3ee" },

  // true = turn off blur and animations if the clock feels slow
  lite: false,

  // false = 12-hour clock
  use24h: true,

  weather: {
    lat: 14.07,
    lon: -87.19,
    unit: "celsius",
    refreshMin: 15
  },

  spotify: {
    clientId: "532b58df2ba049d3a3ff3a2db3e30460",
    redirectUri: "https://starvulkan.github.io/desk-clock/",
    pollSec: 5,          // seconds between checks while playing or on the Spotify screen
    idleSec: 20,         // seconds between checks otherwise
    autoSwitch: true
  },

  hackatime: {
    username: "3dw97d",
    refreshMin: 5,
    maxItems: 3,
    goalMin: 120         // daily coding goal (in minutes) for the ring
  },

  f1: {
      autoSwitch: true,    // jump to the F1 screen when a session goes live
      refreshMin: 30,      // how often to re-check the calendar / retry OpenF1
      imagesRepo: "starvulkan/desk-clock-tracks"   // private repo with the banners
  }

};

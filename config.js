// UNAUFHALTSAM CONFIG — safe static white-label config only (no secrets).
// A licensee changes this file (brand, symbol, colour, texts). Game rules stay in focus-core.js.
window.UNAUFHALTSAM_CONFIG = {
  id: "leaderboard_eddie-v1",          // existing production leaderboard collection, do not change
  clientVersion: "unaufhaltsam-v4.0-duel",

  pageTitle: "UNAUFHALTSAM | PURPURZUNGE",
  brandTitle: "UNAUFHALTSAM",
  brandSub: "PURPURZUNGE",
  brandColor: "#800080",

  // Symbol on every box and in the header. First file that loads wins.
  symbolFiles: ["purpurzunge.png"],   // small file; if it fails, boxes show a text fallback
  symbolAlt: "Purpurzunge",

  duelsEnabled: true,
  duelCollection: "duels_v1",

  minScoreToSave: 4,
  maxLeaderboardEntries: 10,

  // Optional per-language text overrides, e.g. texts: { de: { intro: "…" }, en: { intro: "…" } }
  texts: {}
};

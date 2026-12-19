/* UNAUFHALTSAM focus core: pure rules, no DOM, no network.
   Used by the browser (window.FocusCore) and by Node tests (module.exports). */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FocusCore = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const START_LEVEL = 2;          // level == number of boxes, as in v3.2
  const WALL_LEVEL = 30;          // THE WALL
  const DUEL_STALE_MS = 60000;    // no sign of life for 60 s = connection lost
  const HISTORY_LIMIT = 50;

  // Difficulty curve, unchanged from v3.2 (score = completed rounds = level - 2).
  function difficulty(level) {
    const score = Math.max(0, level - START_LEVEL);
    return {
      memoryMs: Math.max(650, 1200 - score * 18),
      swaps: Math.min(56, 8 + score * 3),
      moveMs: Math.max(150, 450 - score * 10),
      gapMs: Math.max(30, 100 - score * 3)
    };
  }

  // mulberry32: small deterministic PRNG for duels (identical sequence on every device).
  function seededRandom(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Each level of a duel gets its own stream, so both players see the same
  // target and swap order at a level regardless of anything that happened before.
  function duelRandom(seed, level) {
    return seededRandom(((seed >>> 0) ^ Math.imul(level + 1, 0x9E3779B1)) >>> 0);
  }

  // Random calls happen in the same order as the v3.2 loop: target first, then a/b per swap.
  function planRound(level, random) {
    const count = level;
    const d = difficulty(level);
    const correctId = Math.floor(random() * count);
    const swaps = [];
    for (let i = 0; i < d.swaps; i++) {
      const a = Math.floor(random() * count);
      let b = Math.floor(random() * count);
      while (b === a) b = Math.floor(random() * count);
      swaps.push([a, b]);
    }
    return { level, count, correctId, swaps, memoryMs: d.memoryMs, moveMs: d.moveMs, gapMs: d.gapMs };
  }

  function isWall(level) { return level >= WALL_LEVEL; }

  // Grid geometry: square-ish grid, box size shrinks to fit the available width.
  function layout(count, availableWidth, maxBox, gap) {
    maxBox = maxBox || 82; gap = gap === undefined ? 10 : gap;
    const cols = Math.ceil(Math.sqrt(count));
    let fit = Math.floor((availableWidth - gap * (cols - 1)) / cols);
    if (fit < 34 && gap > 4) {          // very high levels on small phones: tighter gaps before smaller boxes
      gap = 4;
      fit = Math.floor((availableWidth - gap * (cols - 1)) / cols);
    }
    const box = Math.max(16, Math.min(maxBox, fit));
    return { cols, rows: Math.ceil(count / cols), box, gap, width: cols * box + (cols - 1) * gap };
  }

  function round(n) { return Math.round(n); }

  // Statistics over measured decision times (ms). Only what was measured, nothing inferred.
  function decisionStats(times) {
    const list = (times || []).filter(v => Number.isFinite(v) && v >= 0);
    if (!list.length) return { count: 0, totalMs: 0, meanMs: 0, medianMs: 0, minMs: 0, maxMs: 0, sdMs: 0 };
    const sorted = list.slice().sort((a, b) => a - b);
    const total = list.reduce((s, v) => s + v, 0);
    const mean = total / list.length;
    const mid = Math.floor(sorted.length / 2);
    const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    const variance = list.reduce((s, v) => s + (v - mean) * (v - mean), 0) / list.length;
    return {
      count: list.length, totalMs: round(total), meanMs: round(mean), medianMs: round(median),
      minMs: round(sorted[0]), maxMs: round(sorted[sorted.length - 1]), sdMs: round(Math.sqrt(variance))
    };
  }

  // Duel winner: higher level wins; same level -> shorter cumulative decision time.
  // A player who abandoned (forfeit/connection lost) loses a tie in level.
  function duelOutcome(a, b) {
    const la = a.level | 0, lb = b.level | 0;
    if (la !== lb) return { winner: la > lb ? 'a' : 'b', reason: 'level' };
    const fa = !!a.forfeit, fb = !!b.forfeit;
    if (fa !== fb) return { winner: fa ? 'b' : 'a', reason: 'forfeit' };
    const ta = Math.round(a.decisionMs || 0), tb = Math.round(b.decisionMs || 0);
    if (ta !== tb) return { winner: ta < tb ? 'a' : 'b', reason: 'decision_time' };
    return { winner: 'draw', reason: 'draw' };
  }

  // Compare one run with previous local runs (measured values only).
  function compareWithHistory(run, history) {
    const previous = (history || []).filter(h => h && Number.isFinite(h.level));
    if (!previous.length) return { runs: 0 };
    const levels = previous.map(h => h.level);
    const better = previous.filter(h => h.level < run.level || (h.level === run.level && h.totalDecisionMs > run.totalDecisionMs)).length;
    const meanLevel = levels.reduce((s, v) => s + v, 0) / levels.length;
    const timed = previous.filter(h => h.decisions > 0 && Number.isFinite(h.totalDecisionMs));
    const meanDecision = timed.length
      ? timed.reduce((s, h) => s + h.totalDecisionMs / h.decisions, 0) / timed.length : 0;
    return {
      runs: previous.length,
      bestLevel: Math.max.apply(null, levels),
      meanLevel: Math.round(meanLevel * 10) / 10,
      rank: previous.length - better + 1,          // 1 = best of all runs incl. this one
      ofRuns: previous.length + 1,
      meanDecisionMs: Math.round(meanDecision)
    };
  }

  function appendHistory(history, entry) {
    const list = Array.isArray(history) ? history.slice() : [];
    list.push(entry);
    return list.slice(-HISTORY_LIMIT);
  }

  return {
    START_LEVEL, WALL_LEVEL, DUEL_STALE_MS, HISTORY_LIMIT,
    difficulty, seededRandom, duelRandom, planRound, isWall, layout,
    decisionStats, duelOutcome, compareWithHistory, appendHistory
  };
});

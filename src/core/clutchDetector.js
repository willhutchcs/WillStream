'use strict';

const NBA_CLUTCH_MAX_SECONDS = 7 * 60;
const NBA_CLUTCH_MAX_DIFF = 10;
const NFL_CLUTCH_MAX_DIFF = 7;

/**
 * Parse a normalized display clock ("6:45", "45.2", "0:00", "0.0") into seconds.
 * Returns null if the clock cannot be determined.
 */
function parseClockSeconds(clockStr, statusLabel = '') {
  const raw = String(clockStr || '').trim();
  if (!raw) {
    return /end/i.test(String(statusLabel || '')) ? 0 : null;
  }

  const mmss = raw.match(/^(\d+):(\d{1,2}(?:\.\d+)?)$/);
  if (mmss) {
    const mins = Number.parseInt(mmss[1], 10);
    const secs = Number.parseFloat(mmss[2]);
    if (Number.isFinite(mins) && Number.isFinite(secs)) {
      return mins * 60 + secs;
    }
  }

  const secsOnly = raw.match(/^(\d+(?:\.\d+)?)$/);
  if (secsOnly) {
    const secs = Number.parseFloat(secsOnly[1]);
    if (Number.isFinite(secs)) return secs;
  }

  return null;
}

function getClutchPhase(game) {
  const period = Number(game?.period || 0);
  if (period > 4) return 'ot';
  if (period === 4) return 'reg';
  return null;
}

function isClutchGame(game, league = 'nba') {
  if (!game || game.status !== 'live') return false;
  const period = Number(game.period || 0);
  if (period < 4) return false;

  const awayScore = Number(game.awayTeam?.score ?? 0);
  const homeScore = Number(game.homeTeam?.score ?? 0);
  const diff = Math.abs(awayScore - homeScore);

  if (league === 'nfl') {
    return diff <= NFL_CLUTCH_MAX_DIFF;
  }

  if (diff > NBA_CLUTCH_MAX_DIFF) return false;
  if (period > 4) return true;

  const secs = parseClockSeconds(game.clock, game.statusLabel);
  return secs !== null && secs <= NBA_CLUTCH_MAX_SECONDS;
}

function containsWholeToken(haystack, token) {
  const clean = String(token || '').trim().toLowerCase();
  if (!clean) return false;
  const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`).test(haystack);
}

function isGameCurrentlyWatched(game, watchedSlots = []) {
  if (!game || !Array.isArray(watchedSlots) || watchedSlots.length === 0) return false;
  const targetId = String(game.gameId || '');
  const awayCode = String(game.awayTeam?.tricode || '');
  const homeCode = String(game.homeTeam?.tricode || '');
  const awayCity = String(game.awayTeam?.city || '');
  const homeCity = String(game.homeTeam?.city || '');

  for (const slot of watchedSlots) {
    if (!slot) continue;
    if (targetId && slot.gameId && String(slot.gameId) === targetId) {
      return true;
    }

    const text = [slot.keywords, slot.label, slot.title]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    if (!text) continue;

    const matchesAway =
      containsWholeToken(text, awayCode) || containsWholeToken(text, awayCity);
    const matchesHome =
      containsWholeToken(text, homeCode) || containsWholeToken(text, homeCity);
    if (matchesAway && matchesHome) {
      return true;
    }
  }
  return false;
}

class ClutchTracker {
  constructor() {
    this.dismissedByGame = new Map();
  }

  dismiss(gameId, phase) {
    if (!gameId || !phase) return;
    let set = this.dismissedByGame.get(String(gameId));
    if (!set) {
      set = new Set();
      this.dismissedByGame.set(String(gameId), set);
    }
    set.add(phase);
  }

  isDismissed(gameId, phase) {
    if (!gameId || !phase) return false;
    const set = this.dismissedByGame.get(String(gameId));
    return Boolean(set && set.has(phase));
  }

  shouldNotify(game, league, watchedSlots = []) {
    if (!isClutchGame(game, league)) return false;
    if (isGameCurrentlyWatched(game, watchedSlots)) return false;
    const phase = getClutchPhase(game);
    if (!phase) return false;
    return !this.isDismissed(game.gameId, phase);
  }

  pickNextAlert(candidates = [], watchedSlots = []) {
    const matches = [];
    for (const item of candidates) {
      const game = item?.game;
      const league = item?.league || game?.league || 'nba';
      if (!this.shouldNotify(game, league, watchedSlots)) continue;
      const awayScore = Number(game.awayTeam?.score ?? 0);
      const homeScore = Number(game.homeTeam?.score ?? 0);
      const diff = Math.abs(awayScore - homeScore);
      const secs = parseClockSeconds(game.clock, game.statusLabel);
      matches.push({
        game,
        league,
        phase: getClutchPhase(game),
        diff,
        secondsRemaining: secs === null ? 9999 : secs,
      });
    }

    if (matches.length === 0) return null;

    matches.sort((a, b) => {
      if (a.phase !== b.phase) return a.phase === 'ot' ? -1 : 1;
      if (a.diff !== b.diff) return a.diff - b.diff;
      return a.secondsRemaining - b.secondsRemaining;
    });

    return matches[0];
  }
}

module.exports = {
  NBA_CLUTCH_MAX_SECONDS,
  NBA_CLUTCH_MAX_DIFF,
  NFL_CLUTCH_MAX_DIFF,
  parseClockSeconds,
  getClutchPhase,
  isClutchGame,
  isGameCurrentlyWatched,
  ClutchTracker,
};

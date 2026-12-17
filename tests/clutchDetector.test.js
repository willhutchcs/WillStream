'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseClockSeconds,
  getClutchPhase,
  isClutchGame,
  isGameCurrentlyWatched,
  ClutchTracker,
} = require('../src/core/clutchDetector');

function makeGame(overrides = {}) {
  return {
    gameId: '0022600400',
    status: 'live',
    period: 4,
    clock: '4:30',
    statusLabel: 'Q4 • 4:30',
    awayTeam: { tricode: 'TOR', city: 'Toronto', score: 98 },
    homeTeam: { tricode: 'CHA', city: 'Charlotte', score: 102 },
    ...overrides,
  };
}

test('parseClockSeconds parses mm:ss, decimal seconds, and End of period', () => {
  assert.equal(parseClockSeconds('7:00'), 420);
  assert.equal(parseClockSeconds('6:45'), 405);
  assert.equal(parseClockSeconds('45.2'), 45.2);
  assert.equal(parseClockSeconds('0:00'), 0);
  assert.equal(parseClockSeconds('', 'End Q4'), 0);
  assert.equal(parseClockSeconds('', 'Q4'), null);
});

test('isClutchGame enforces NBA rules (Q4 <= 7:00 & diff <= 10, or OT & diff <= 10)', () => {
  assert.equal(isClutchGame(makeGame({ clock: '7:00', awayTeam: { score: 90 }, homeTeam: { score: 100 } }), 'nba'), true);
  assert.equal(isClutchGame(makeGame({ clock: '7:01', awayTeam: { score: 98 }, homeTeam: { score: 100 } }), 'nba'), false);
  assert.equal(isClutchGame(makeGame({ clock: '3:00', awayTeam: { score: 89 }, homeTeam: { score: 100 } }), 'nba'), false);
  assert.equal(isClutchGame(makeGame({ period: 3, clock: '1:00', awayTeam: { score: 99 }, homeTeam: { score: 100 } }), 'nba'), false);
  assert.equal(isClutchGame(makeGame({ period: 5, clock: '4:50', awayTeam: { score: 105 }, homeTeam: { score: 108 } }), 'nba'), true);
  assert.equal(isClutchGame(makeGame({ status: 'final', period: 4, clock: '0:00' }), 'nba'), false);
});

test('isClutchGame enforces NFL rules (Q4 or OT & diff <= 7)', () => {
  assert.equal(isClutchGame(makeGame({ period: 4, clock: '12:40', awayTeam: { score: 21 }, homeTeam: { score: 28 } }), 'nfl'), true);
  assert.equal(isClutchGame(makeGame({ period: 4, clock: '2:00', awayTeam: { score: 20 }, homeTeam: { score: 28 } }), 'nfl'), false);
  assert.equal(isClutchGame(makeGame({ period: 3, clock: '0:30', awayTeam: { score: 21 }, homeTeam: { score: 21 } }), 'nfl'), false);
  assert.equal(isClutchGame(makeGame({ period: 5, clock: '8:10', awayTeam: { score: 24 }, homeTeam: { score: 24 } }), 'nfl'), true);
});

test('isGameCurrentlyWatched detects matches by gameId or slot labels/keywords', () => {
  const game = makeGame();
  assert.equal(isGameCurrentlyWatched(game, [{ gameId: '0022600400', label: 'Stream 1' }]), true);
  assert.equal(isGameCurrentlyWatched(game, [{ gameId: '', label: 'TOR @ CHA' }]), true);
  assert.equal(isGameCurrentlyWatched(game, [{ gameId: 'other', label: 'BOS @ MIA' }]), false);
});

test('ClutchTracker suppresses dismissed Q4 games until they reach Overtime', () => {
  const tracker = new ClutchTracker();
  const q4Game = makeGame({ period: 4, clock: '5:00' });

  assert.equal(getClutchPhase(q4Game), 'reg');
  assert.equal(tracker.shouldNotify(q4Game, 'nba', []), true);

  tracker.dismiss(q4Game.gameId, 'reg');
  assert.equal(tracker.shouldNotify(q4Game, 'nba', []), false);

  // Still in Q4 later -> remains suppressed
  const laterQ4 = makeGame({ period: 4, clock: '0:12' });
  assert.equal(tracker.shouldNotify(laterQ4, 'nba', []), false);

  // Goes to Overtime -> re-notifies!
  const otGame = makeGame({ period: 5, clock: '4:40', awayTeam: { tricode: 'TOR', city: 'Toronto', score: 108 }, homeTeam: { tricode: 'CHA', city: 'Charlotte', score: 108 } });
  assert.equal(getClutchPhase(otGame), 'ot');
  assert.equal(tracker.shouldNotify(otGame, 'nba', []), true);

  // Dismissed in OT -> suppressed again
  tracker.dismiss(otGame.gameId, 'ot');
  assert.equal(tracker.shouldNotify(otGame, 'nba', []), false);

  // Watched in single or multistream -> never notifies
  const otherOt = makeGame({ gameId: 'other-game', period: 5, clock: '3:00' });
  assert.equal(tracker.shouldNotify(otherOt, 'nba', [{ gameId: 'other-game' }]), false);
});

test('ClutchTracker.pickNextAlert prioritizes OT and closest score', () => {
  const tracker = new ClutchTracker();
  const g1 = makeGame({ gameId: 'g1', period: 4, clock: '2:00', awayTeam: { score: 92 }, homeTeam: { score: 100 } });
  const g2 = makeGame({ gameId: 'g2', period: 4, clock: '1:10', awayTeam: { score: 99 }, homeTeam: { score: 100 } });
  const pick = tracker.pickNextAlert([
    { game: g1, league: 'nba' },
    { game: g2, league: 'nba' },
  ], []);
  assert.equal(pick.game.gameId, 'g2');
  assert.equal(pick.diff, 1);
});

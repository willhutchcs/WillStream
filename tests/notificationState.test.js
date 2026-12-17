'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  buildFloatingNotifications,
  reconcileNotificationFocus,
  stepNotificationFocus,
  computeFloatingNotificationBounds,
} = require('../src/core/notificationState');

test('buildFloatingNotifications formats buffering and overtime/clutch cards with expected actions', () => {
  const items = buildFloatingNotifications({
    bufferingPrompt: {
      reason: 'stalled',
      next: {
        shortTitle: 'streameast.com 2',
        bitrateBps: 2_500_000,
        bitrateLabel: '2.5 Mbps',
        width: 1280,
        height: 720,
      },
    },
    clutchAlert: {
      league: 'nba',
      phase: 'ot',
      game: {
        gameId: '0022500999',
        statusLabel: 'OT • 1:12',
        awayTeam: { tricode: 'BOS', score: 118 },
        homeTeam: { tricode: 'NYK', score: 116 },
      },
    },
    slotsCount: 1,
  });

  assert.equal(items.length, 2);
  assert.equal(items[0].kind, 'buffering');
  assert.deepEqual(items[0].buttons.map((b) => b.id), ['switch', 'keep']);
  assert.equal(items[1].kind, 'clutch');
  assert.equal(items[1].badge, 'NBA OVERTIME');
  assert.ok(items[1].title.includes('BOS 118 @ NYK 116'));
  assert.deepEqual(items[1].buttons.map((b) => b.id), ['add', 'switch', 'dismiss']);
});

test('stepNotificationFocus navigates buttons with Left/Right and notifications with Up/Down', () => {
  const items = buildFloatingNotifications({
    bufferingPrompt: { reason: 'stalled', next: { shortTitle: 'backup 1', bitrateBps: 0 } },
    clutchAlert: {
      league: 'nba',
      phase: 'q4',
      game: { gameId: '1', awayTeam: { tricode: 'LAL', score: 101 }, homeTeam: { tricode: 'DEN', score: 100 } },
    },
    slotsCount: 1,
  });

  let st = reconcileNotificationFocus(items, {});
  assert.deepEqual(st, { focusedKind: 'buffering', focusedButtonIndex: 0 });

  st = stepNotificationFocus(items, st, 'ArrowRight');
  assert.deepEqual(st, { focusedKind: 'buffering', focusedButtonIndex: 1 });

  st = stepNotificationFocus(items, st, 'ArrowRight');
  assert.deepEqual(st, { focusedKind: 'buffering', focusedButtonIndex: 0 });

  st = stepNotificationFocus(items, st, 'ArrowLeft');
  assert.deepEqual(st, { focusedKind: 'buffering', focusedButtonIndex: 1 });

  st = stepNotificationFocus(items, st, 'ArrowDown');
  assert.deepEqual(st, { focusedKind: 'clutch', focusedButtonIndex: 1 });

  st = stepNotificationFocus(items, st, 'ArrowRight');
  assert.deepEqual(st, { focusedKind: 'clutch', focusedButtonIndex: 2 });

  st = stepNotificationFocus(items, st, 'ArrowUp');
  assert.deepEqual(st, { focusedKind: 'buffering', focusedButtonIndex: 1 });
});

test('computeFloatingNotificationBounds centers at top of stream in both normal and borderless modes', () => {
  const windowed = computeFloatingNotificationBounds({
    contentWidth: 1200,
    contentHeight: 720,
    availWidth: 1200,
    topOffset: 94,
    measuredHeight: 112,
  });
  const borderless = computeFloatingNotificationBounds({
    contentWidth: 1200,
    contentHeight: 720,
    availWidth: 1200,
    topOffset: 0,
    measuredHeight: 112,
  });

  assert.equal(windowed.y, 102);
  assert.equal(borderless.y, 8);
  assert.equal(windowed.width, 520);
  assert.equal(windowed.x, 340);
  assert.equal(borderless.x, 340);
});

test('stream-notifications overlay HTML/JS and preload wire cleanly', () => {
  const html = fs.readFileSync(path.join(__dirname, '../src/renderer/stream-notifications.html'), 'utf8');
  const js = fs.readFileSync(path.join(__dirname, '../src/renderer/stream-notifications.js'), 'utf8');
  const preload = fs.readFileSync(path.join(__dirname, '../src/main/notification-preload.js'), 'utf8');
  assert.ok(html.includes('id="notif-stack"'));
  assert.ok(js.includes('is-highlighted'));
  assert.ok(preload.includes('notif:action'));
});

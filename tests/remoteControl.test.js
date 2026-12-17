'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  isConfirmKey,
  isBackKey,
  isHomeKey,
  isMenuKey,
  mapRemoteKeyAction,
} = require('../src/core/remoteControl');

test('KUNSI MX3 Pro remote key helpers identify OK, Back, Home, and Menu keys', () => {
  assert.equal(isConfirmKey('Enter'), true);
  assert.equal(isConfirmKey('NumpadEnter'), true);
  assert.equal(isConfirmKey('Select'), true);
  assert.equal(isBackKey('BrowserBack'), true);
  assert.equal(isBackKey('GoBack'), true);
  assert.equal(isHomeKey('BrowserHome'), true);
  assert.equal(isMenuKey('ContextMenu'), true);
});

test('mapRemoteKeyAction maps MX3 Pro remote keys in home, stream, and multistream contexts', () => {
  assert.deepEqual(mapRemoteKeyAction({ type: 'keyDown', key: 'ContextMenu' }), {
    action: 'toggle-settings',
    preventDefault: true,
  });
  assert.deepEqual(mapRemoteKeyAction({ type: 'keyDown', key: 'BrowserHome' }), {
    action: 'go-home',
    preventDefault: true,
  });
  assert.deepEqual(mapRemoteKeyAction({ type: 'keyDown', key: 'BrowserBack' }), {
    action: 'back',
    preventDefault: true,
  });
  assert.deepEqual(mapRemoteKeyAction({ type: 'keyDown', key: 'MediaPlayPause' }), {
    action: 'play-pause',
    preventDefault: true,
  });
  assert.deepEqual(mapRemoteKeyAction({ type: 'keyDown', key: 'MediaStop' }), {
    action: 'stop',
    preventDefault: true,
  });
  assert.deepEqual(mapRemoteKeyAction({ type: 'keyDown', key: 'MediaTrackNext' }), {
    action: 'next',
    preventDefault: true,
  });
  assert.deepEqual(
    mapRemoteKeyAction({ type: 'keyDown', key: 'PageDown' }, { hasStream: true, slotsCount: 2 }),
    { action: 'focus-next-slot', preventDefault: true }
  );
  assert.deepEqual(
    mapRemoteKeyAction({ type: 'keyDown', key: 'PageUp' }, { hasStream: true, slotsCount: 1 }),
    { action: 'toggle-chat', preventDefault: true }
  );
  assert.deepEqual(
    mapRemoteKeyAction({ type: 'keyDown', key: 'PageDown' }, { hasStream: true, slotsCount: 1 }),
    { action: 'toggle-manual-ad', preventDefault: true }
  );
  // Ignore PageUp/Down capture while playing retro game
  assert.equal(
    mapRemoteKeyAction({ type: 'keyDown', key: 'PageDown' }, { hasStream: true, inRetroGame: true }),
    null
  );
});

test('remote:command IPC and MX3 Pro shortcuts wire across main, preload, app, and scoreboard', () => {
  const preload = fs.readFileSync(path.join(__dirname, '../src/main/preload.js'), 'utf8');
  const mainJs = fs.readFileSync(path.join(__dirname, '../src/main/main.js'), 'utf8');
  const appJs = fs.readFileSync(path.join(__dirname, '../src/renderer/app.js'), 'utf8');
  const scoreboardJs = fs.readFileSync(path.join(__dirname, '../src/renderer/scoreboard.js'), 'utf8');

  assert.ok(preload.includes('onRemoteCommand'));
  assert.ok(mainJs.includes('handleRemoteCommand'));
  assert.ok(appJs.includes('onRemoteCommand'));
  assert.ok(scoreboardJs.includes("case 'PageDown':"));
  assert.ok(scoreboardJs.includes("case 'Select':"));
});

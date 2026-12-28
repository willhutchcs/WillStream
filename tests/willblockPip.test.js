'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const APP_ROOT = path.resolve(__dirname, '..');
const {
  isWillblockPipTransitionEnabled,
  computeCornerPipBounds,
  easeOutCubic,
  lerpBounds,
  boundsEqual,
} = require('../src/core/willblockPip');
const { PresetStore } = require('../src/core/presetStore');

test('willblockPipTransition defaults on while remaining optional and persisted', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'willstream-wbpip-'));
  try {
    const store = new PresetStore(tmp);
    assert.equal(store.getSettings().willblockPipTransition, true);
    assert.equal(isWillblockPipTransitionEnabled(store.getSettings()), true);
    store.updateSettings({ willblockPipTransition: false });
    const reloaded = new PresetStore(tmp);
    assert.equal(reloaded.getSettings().willblockPipTransition, false);
    assert.equal(isWillblockPipTransitionEnabled(reloaded.getSettings()), false);
    assert.equal(isWillblockPipTransitionEnabled({}), true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('computeCornerPipBounds keeps the ad PiP bottom-right and inside single or multistream panes', () => {
  const full = computeCornerPipBounds({ x: 0, y: 80, width: 1120, height: 600 });
  assert.ok(full.width >= 180 && full.width <= 440);
  assert.ok(full.x > 0 && full.y >= 80);
  assert.ok(full.x + full.width <= 1120);
  assert.ok(full.y + full.height <= 680);
  assert.ok(full.x + full.width > 900);
  assert.ok(full.y + full.height > 600);
  assert.ok(Math.abs(full.width / full.height - 16 / 9) < 0.2);

  const gridPanes = [
    { x: 0, y: 80, width: 560, height: 250 },
    { x: 560, y: 80, width: 560, height: 250 },
    { x: 0, y: 330, width: 560, height: 250 },
    { x: 560, y: 330, width: 560, height: 250 },
  ];
  for (const box of gridPanes) {
    const pip = computeCornerPipBounds(box);
    assert.ok(pip.width > 0 && pip.height > 0);
    assert.ok(pip.x >= box.x && pip.y >= box.y);
    assert.ok(pip.x + pip.width <= box.x + box.width);
    assert.ok(pip.y + pip.height <= box.y + box.height);
    assert.ok(pip.x - box.x > box.width / 2);
    assert.ok(pip.y - box.y > box.height / 2);
  }
});

test('PiP easing helpers interpolate smooth bounds', () => {
  assert.equal(easeOutCubic(0), 0);
  assert.equal(easeOutCubic(1), 1);
  assert.ok(easeOutCubic(0.5) > 0.5);
  const from = { x: 0, y: 0, width: 100, height: 100 };
  const to = { x: 200, y: 100, width: 50, height: 50 };
  assert.deepEqual(lerpBounds(from, to, 0), from);
  assert.deepEqual(lerpBounds(from, to, 1), to);
  const mid = lerpBounds(from, to, 0.5);
  assert.ok(mid.x > 0 && mid.x < 200 && mid.width < 100 && mid.width > 50);
  assert.equal(boundsEqual(from, { ...from }), true);
  assert.equal(boundsEqual(from, to), false);
});

test('smooth PiP ad transition is wired to settings, overlay HUD, and per-slot bounds animation', () => {
  const html = fs.readFileSync(path.join(APP_ROOT, 'src/renderer/index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(APP_ROOT, 'src/renderer/app.js'), 'utf8');
  const overlayHtml = fs.readFileSync(path.join(APP_ROOT, 'src/renderer/willblock-overlay.html'), 'utf8');
  const overlayJs = fs.readFileSync(path.join(APP_ROOT, 'src/renderer/willblock-overlay.js'), 'utf8');
  const mainJs = fs.readFileSync(path.join(APP_ROOT, 'src/main/main.js'), 'utf8');

  assert.match(html, /id="chk-willblock-pip-transition"[^>]*checked/);
  assert.match(html, /Smooth ad-break PiP transition/);
  assert.match(html, /works per pane in Multistream/);
  assert.match(appJs, /chkWillblockPipTransition/);
  assert.match(appJs, /willblockPipTransition:/);
  assert.match(appJs, /Ad in Corner/);

  assert.match(overlayJs, /currentAdPipActive/);
  assert.match(overlayJs, /data\.adPipActive/);
  assert.match(overlayJs, /data\.returning/);
  assert.match(overlayJs, /wb-returning/);
  assert.match(overlayJs, /wb-ad-pip/);
  assert.match(overlayJs, /Ad break playing in corner/);
  assert.match(overlayHtml, /wbStageIn/);
  assert.match(overlayHtml, /wb-returning/);
  assert.match(overlayHtml, /overlay-hud\.is-ad-pip/);

  assert.match(mainJs, /function setSlotViewBounds\(/);
  assert.match(mainJs, /function finishAdPipReturn\(/);
  assert.match(mainJs, /returningFromAdPip/);
  assert.match(mainJs, /isSlotAdPipActive/);
  assert.match(mainJs, /streamToPip/);
  assert.match(mainJs, /addChildView\(slot\.view\)/);
  assert.match(mainJs, /addChildView\(slot\.overlayView\)/);
  assert.match(mainJs, /computeGamePipBounds\(box\)/);
  assert.match(mainJs, /setBorderRadius\?\.\(14\)/);
  assert.match(mainJs, /slot\.returningFromAdPip = true/);
  assert.match(mainJs, /onDone: \(\) => \{/);
});

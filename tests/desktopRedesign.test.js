'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('desktop tvOS redesign markup, hero, and shelf hooks are wired', () => {
  const html = fs.readFileSync(path.join(__dirname, '../src/renderer/index.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '../src/renderer/styles.css'), 'utf8');
  const scoreboardJs = fs.readFileSync(path.join(__dirname, '../src/renderer/scoreboard.js'), 'utf8');

  for (const id of [
    'scoreboard-hero',
    'hero-title',
    'hero-desc',
    'hero-league',
    'hero-status',
    'hero-series',
    'hero-art',
    'hero-logo-away',
    'hero-logo-home',
    'hero-fallback-away',
    'hero-fallback-home',
    'hero-vs',
    'btn-hero-watch',
    'btn-hero-multistream',
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing hero element id="${id}"`);
  }

  assert.match(css, /--bg:\s*#000000/);
  assert.match(css, /#scoreboard-hero\.hero\s*\{[^}]*border-radius:\s*var\(--tv-radius-xl\)/);
  assert.match(css, /\.home-section-grid\s*\{[^}]*display:\s*flex[^}]*overflow-x:\s*auto/);
  assert.match(css, /\.shelf-arrow\s*\{/);
  assert.match(css, /\.game-tile\s*\{[^}]*border-radius:\s*20px/);
  assert.match(css, /\.tile-shine\s*\{/);
  assert.match(css, /input\[type="checkbox"\]\s*\{[^}]*-webkit-appearance:\s*none/);
  assert.match(css, /\.settings-nav-btn\.active\s*\{[^}]*background:\s*rgba\(255,\s*255,\s*255,\s*0\.95\)/);

  assert.match(scoreboardJs, /function renderHero\(\)/);
  assert.match(scoreboardJs, /function findDirectionalTile\(/);
  assert.match(scoreboardJs, /function attachTileTilt\(/);
  assert.match(scoreboardJs, /function teamMonogram\(/);
  assert.match(scoreboardJs, /shelf-arrow left/);
  assert.match(scoreboardJs, /btn-hero-watch|heroWatchBtn/);
  assert.match(scoreboardJs, /tile-cta-play/);
});

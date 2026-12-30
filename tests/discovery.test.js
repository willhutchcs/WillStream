'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SportsCatalog, StreamHistory, parseSportsCatalog, discoveryConcurrency } = require('../src/core/discovery');

test('catalog imports primary live sports entries and respects manual overrides', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'willstream-discovery-'));
  try {
    const catalog = new SportsCatalog(dir);
    assert.equal(catalog.data.enabled, false);
    catalog.data.sources = parseSportsCatalog('<h3 id="live-sports">Live Sports</h3><ul><li><a href="https://example.com/sports">Sports</a> / <a href="https://mirror.test">Mirror</a></li><li><a href="https://other.test">Other</a></li></ul><h3>Sports Replays</h3><li><a href="https://replay.test">Replay</a></li>');
    assert.deepEqual(catalog.data.sources.map(s => s.name), ['Sports', 'Other']);
    assert.equal(catalog.merge([]).length, 0);
    catalog.setEnabled(true);
    assert.deepEqual(catalog.merge([{ url: 'https://example.com/custom', enabled: false }]).map(s => s.enabled), [false, true]);
    catalog.setEnabled(false);
    assert.equal(catalog.merge([]).length, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('buffering history outweighs higher bitrate and survives restart', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'willstream-history-'));
  try {
    const history = new StreamHistory(dir);
    for (let i = 0; i < 5; i++) {
      history.record('https://stable.test/stream', { playedMs: 60000, success: 1 });
      history.record('https://unstable.test/stream', { bufferedMs: 30000, playedMs: 30000, success: 1 });
    }
    history.flush();
    const restored = new StreamHistory(dir);
    assert.ok(restored.candidateScore({ ok: true, embedUrl: 'https://stable.test', bitrateBps: 3000000 }) >
      restored.candidateScore({ ok: true, embedUrl: 'https://unstable.test', bitrateBps: 8000000 }));
    assert.ok(discoveryConcurrency() >= 1 && discoveryConcurrency() <= 12);
    assert.ok(discoveryConcurrency('initial') >= 1 && discoveryConcurrency('initial') <= 12);
    assert.equal(discoveryConcurrency('initial'), discoveryConcurrency());
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

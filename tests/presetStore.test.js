'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PresetStore } = require('../src/core/presetStore');

test('persists settings and stream presets to disk', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'willstream-test-'));
  try {
    const store = new PresetStore(tmpDir);
    store.updateSettings({ alwaysOnTop: true, useBuiltinAdblock: false });

    const saved = store.savePreset({
      name: 'Test Stream',
      input: 'https://stream.example/live',
      referer: 'https://parent.example/',
      wrapInIframe: true,
    });

    assert.ok(saved.id);
    assert.equal(store.listPresets().length, 1);

    // Reload from disk in a fresh instance
    const reloaded = new PresetStore(tmpDir);
    assert.equal(reloaded.getSettings().alwaysOnTop, true);
    assert.equal(reloaded.getSettings().useBuiltinAdblock, false);
    const presets = reloaded.listPresets();
    assert.equal(presets.length, 1);
    assert.equal(presets[0].name, 'Test Stream');
    assert.equal(presets[0].referer, 'https://parent.example/');
    assert.equal(presets[0].wrapInIframe, true);

    assert.equal(reloaded.deletePreset(saved.id), true);
    assert.equal(reloaded.listPresets().length, 0);

    const src = reloaded.saveSource({ name: 'Site A', url: 'site-a.example/live' });
    assert.equal(src.url, 'https://site-a.example/live');
    assert.equal(src.enabled, true);

    const reloaded2 = new PresetStore(tmpDir);
    assert.equal(reloaded2.listSources().length, 1);
    reloaded2.toggleSource(src.id, false);
    assert.equal(reloaded2.listSources()[0].enabled, false);
    assert.equal(reloaded2.deleteSource(src.id), true);
    assert.equal(reloaded2.listSources().length, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  PresetStore,
  normalizeHexColor,
  normalizeCustomThemes,
  resolveActiveThemeId,
} = require('../src/core/presetStore');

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

test('custom themes normalize colors, persist cleanly, and expose color pickers in index.html', () => {
  assert.equal(normalizeHexColor('#ABC'), '#aabbcc');
  assert.equal(normalizeHexColor('bad', '#112233'), '#112233');

  const parsedThemes = normalizeCustomThemes([
    {
      id: 'custom-lakers',
      name: '  Showtime Gold  ',
      colors: { bg: '#1A1025', accent: '#fdb927', text: '#fff' },
    },
  ]);
  assert.equal(parsedThemes.length, 1);
  assert.equal(parsedThemes[0].id, 'custom-lakers');
  assert.equal(parsedThemes[0].name, 'Showtime Gold');
  assert.equal(parsedThemes[0].colors.bg, '#1a1025');
  assert.equal(parsedThemes[0].colors.accent, '#fdb927');
  assert.equal(parsedThemes[0].colors.text, '#ffffff');
  assert.equal(resolveActiveThemeId('custom-lakers', parsedThemes), 'custom-lakers');
  assert.equal(resolveActiveThemeId('missing-theme', parsedThemes), 'default');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'willstream-themes-'));
  try {
    const store = new PresetStore(tmpDir);
    const updated = store.updateSettings({
      customThemes: parsedThemes,
      theme: 'custom-lakers',
    });
    assert.equal(updated.theme, 'custom-lakers');
    assert.equal(updated.customThemes.length, 1);

    const reloaded = new PresetStore(tmpDir).getSettings();
    assert.equal(reloaded.theme, 'custom-lakers');
    assert.equal(reloaded.customThemes[0].colors.accent, '#fdb927');

    // Deleting the active custom theme falls back to default
    const afterDelete = store.updateSettings({ customThemes: [] });
    assert.equal(afterDelete.theme, 'default');
    assert.equal(afterDelete.customThemes.length, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  const indexHtml = fs.readFileSync(path.join(__dirname, '../src/renderer/index.html'), 'utf8');
  for (const id of [
    'custom-theme-name',
    'theme-color-bg',
    'theme-color-surface',
    'theme-color-surface2',
    'theme-color-border',
    'theme-color-text',
    'theme-color-muted',
    'theme-color-accent',
    'btn-save-custom-theme',
    'btn-cancel-custom-theme',
    'btn-reset-custom-theme',
  ]) {
    assert.ok(indexHtml.includes(`id="${id}"`), `Missing custom theme control id="${id}"`);
  }
});

test('tvServer settings default to disabled, persist cleanly, and match Server tab DOM IDs', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'willstream-tvsrv-'));
  try {
    const store = new PresetStore(tmpDir);
    const defaults = store.getSettings().tvServer;
    assert.equal(defaults.enabled, false);
    assert.equal(defaults.host, '0.0.0.0');
    assert.equal(defaults.port, 17846);
    assert.equal(defaults.allowWillblockClassify, true);
    assert.equal(defaults.autoBroadcastClutch, true);

    store.updateSettings({
      tvServer: { enabled: true, port: 19000, token: 'abc123', allowWillblockClassify: false },
    });
    const reloaded = new PresetStore(tmpDir).getSettings().tvServer;
    assert.equal(reloaded.enabled, true);
    assert.equal(reloaded.port, 19000);
    assert.equal(reloaded.token, 'abc123');
    assert.equal(reloaded.allowWillblockClassify, false);
    assert.equal(reloaded.autoBroadcastClutch, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  const indexHtml = fs.readFileSync(path.join(__dirname, '../src/renderer/index.html'), 'utf8');
  assert.ok(indexHtml.includes('data-section="server"'), 'Missing TV Server nav tab');
  for (const id of [
    'section-server',
    'server-nav-pill',
    'chk-tv-server-enabled',
    'tv-server-status-text',
    'tv-server-sse-count',
    'tv-server-proxy-count',
    'tv-server-urls-wrap',
    'tv-server-urls-list',
    'btn-refresh-tv-server',
    'btn-copy-tv-url',
    'tv-server-host',
    'tv-server-port',
    'tv-server-token',
    'btn-generate-tv-token',
    'btn-toggle-tv-token',
    'chk-tv-willblock',
    'chk-tv-clutch',
    'btn-save-tv-server',
    'tv-server-save-hint',
  ]) {
    assert.ok(indexHtml.includes(`id="${id}"`), `Missing TV Server control id="${id}"`);
  }
});

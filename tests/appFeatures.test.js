'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const APP_ROOT = path.resolve(__dirname, '..');
const { PresetStore } = require('../src/core/presetStore');
const { createTvHandlers } = require('../src/main/tvServer');

test('disableLoadingSpinnerPictures defaults off, persists, and gates desktop/web/TV spinner assets', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'willstream-spinner-setting-'));
  try {
    const store = new PresetStore(tmp);
    assert.equal(store.getSettings().disableLoadingSpinnerPictures, false);
    store.updateSettings({ disableLoadingSpinnerPictures: true });
    const reloaded = new PresetStore(tmp);
    assert.equal(reloaded.getSettings().disableLoadingSpinnerPictures, true);

    let settings = { disableLoadingSpinnerPictures: false };
    const handlers = createTvHandlers({
      appRoot: APP_ROOT,
      mode: 'test',
      proxyManager: { getActiveCount: () => 0 },
      listSources: () => [],
      getSettings: () => settings,
    });
    const healthOn = handlers.tvHealth({ baseUrl: 'http://127.0.0.1:17846' });
    assert.equal(healthOn.loadingSpinnerPicturesEnabled, true);
    const iconsOn = handlers.tvListLoadingIcons({ baseUrl: 'http://127.0.0.1:17846', authToken: '' });
    assert.ok(Array.isArray(iconsOn) && iconsOn.length > 0);

    settings = { disableLoadingSpinnerPictures: true };
    const healthOff = handlers.tvHealth({ baseUrl: 'http://127.0.0.1:17846' });
    assert.equal(healthOff.loadingSpinnerPicturesEnabled, false);
    const iconsOff = handlers.tvListLoadingIcons({ baseUrl: 'http://127.0.0.1:17846', authToken: '' });
    assert.deepEqual(iconsOff, []);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('desktop updater banner, settings, spinner toggle, and token-free release feed are wired', () => {
  const html = fs.readFileSync(path.join(APP_ROOT, 'src/renderer/index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(APP_ROOT, 'src/renderer/app.js'), 'utf8');
  const preload = fs.readFileSync(path.join(APP_ROOT, 'src/main/preload.js'), 'utf8');
  const mainJs = fs.readFileSync(path.join(APP_ROOT, 'src/main/main.js'), 'utf8');
  const css = fs.readFileSync(path.join(APP_ROOT, 'src/renderer/styles.css'), 'utf8');
  const rendererCode = fs.readFileSync(path.join(APP_ROOT, 'src/webapp/app.js'), 'utf8');
  const webCss = fs.readFileSync(path.join(APP_ROOT, 'src/webapp/styles.css'), 'utf8');

  for (const id of [
    'update-banner',
    'update-banner-title',
    'update-banner-sub',
    'update-banner-progress',
    'update-banner-progress-fill',
    'btn-update-install',
    'btn-update-dismiss',
    'update-current-version',
    'update-status-text',
    'btn-check-updates',
    'btn-install-update',
    'chk-disable-loading-spinner-pictures',
    'loading-spinner-wrap',
  ]) {
    assert.match(html, new RegExp(`id="${id}"`), `Missing desktop element id=${id}`);
    assert.match(appJs, new RegExp(`'${id}'`), `Renderer does not reference id=${id}`);
  }
  assert.match(html, /Loading Screens/);
  assert.match(html, /App Updates/);
  assert.match(appJs, /renderUpdateState\(/);
  assert.match(appJs, /onUpdateState/);
  assert.match(appJs, /disableLoadingSpinnerPictures/);
  assert.match(css, /\.update-banner\s*\{/);
  assert.match(css, /\.spinner-pictures-disabled \.loading-spinner-wrap/);
  assert.match(preload, /update:get-state/);
  assert.match(preload, /update:check/);
  assert.match(preload, /update:install/);
  assert.match(preload, /update:dismiss/);
  assert.match(mainJs, /fetchLatestReleaseUpdate/);
  assert.match(mainJs, /downloadReleaseAsset/);
  assert.match(mainJs, /UPDATE_RELEASES_OWNER[\s\S]*?willhutchcs/);
  assert.match(mainJs, /UPDATE_RELEASES_REPO[\s\S]*?WillStream/);
  assert.match(mainJs, /update:check/);
  assert.match(mainJs, /disableLoadingSpinnerPictures/);
  assert.match(rendererCode, /applyServerUiPreferences/);
  assert.match(webCss, /data-spinner-pictures="off"/);
});

test('Web App redesign includes hero, shelves, pairing modal, and player styling', () => {
  const html = fs.readFileSync(path.join(APP_ROOT, 'src/webapp/index.html'), 'utf8');
  const js = fs.readFileSync(path.join(APP_ROOT, 'src/webapp/app.js'), 'utf8');
  const css = fs.readFileSync(path.join(APP_ROOT, 'src/webapp/styles.css'), 'utf8');
  for (const id of [
    'feature-hero',
    'feature-title',
    'feature-detail',
    'feature-away-logo',
    'feature-away-fallback',
    'feature-home-logo',
    'feature-home-fallback',
    'btn-feature-watch',
  ]) {
    assert.match(html, new RegExp(`id="${id}"`));
    assert.match(js, new RegExp(`'${id}'`));
  }
  assert.match(js, /function renderFeatureHero\(/);
  assert.match(js, /shelf-viewport/);
  assert.match(css, /\.feature-hero\s*\{/);
  assert.match(css, /\.home-section-grid\s*\{[^}]*display:\s*flex[^}]*overflow-x:\s*auto/);
  assert.match(css, /\.modal-card\s*\{/);
});

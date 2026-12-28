'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const APP_ROOT = path.resolve(__dirname, '..');

test('web app assets exist and wire scoreboard, search, player, HLS, and token UI', () => {
  const indexHtml = fs.readFileSync(path.join(APP_ROOT, 'src/webapp/index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(APP_ROOT, 'src/webapp/app.js'), 'utf8');
  const stylesCss = fs.readFileSync(path.join(APP_ROOT, 'src/webapp/styles.css'), 'utf8');
  assert.ok(fs.existsSync(path.join(APP_ROOT, 'src/webapp/favicon.svg')));

  for (const id of [
    'league-tabs',
    'league-title',
    'search-form',
    'search-input',
    'games-grid',
    'loading-state',
    'empty-state',
    'error-banner',
    'player-overlay',
    'player-title',
    'player-status',
    'quality-select',
    'player-video',
    'player-message',
    'candidate-list',
    'btn-player-retry',
    'btn-player-close',
    'token-modal',
    'token-form',
    'token-input',
    'pairing-code-input',
    'device-name-input',
    'btn-auth-mode-toggle',
    'btn-token',
    'btn-refresh',
  ]) {
    assert.match(indexHtml, new RegExp(`id="${id}"`), `Missing web app element id="${id}"`);
    assert.match(appJs, new RegExp(`'${id}'`), `Web app script does not reference id="${id}"`);
  }

  assert.match(indexHtml, /src="\/web\/hls\.min\.js"/);
  assert.match(indexHtml, /src="\/web\/dash\.all\.min\.js"/);
  assert.match(indexHtml, /src="\/web\/app\.js"/);
  assert.match(indexHtml, /href="\/web\/styles\.css"/);
  assert.match(indexHtml, /name="viewport"/);
  assert.match(appJs, /\/api\/tv\/health/);
  assert.match(appJs, /\/api\/tv\/scoreboard/);
  assert.match(appJs, /\/api\/tv\/resolve/);
  assert.match(appJs, /\/api\/tv\/sessions\//);
  assert.match(appJs, /\/api\/tv\/stream-tickets/);
  assert.match(appJs, /\/api\/auth\/options/);
  assert.match(appJs, /\/api\/auth\/pair/);
  assert.match(appJs, /\{ id: 'home', label: 'Home'[\s\S]*?id: 'nba'/);
  assert.match(appJs, /Live Now/);
  assert.match(appJs, /All Events Today/);
  assert.match(stylesCss, /\.home-section-grid/);
  assert.match(appJs, /new EventSource\(/);
  assert.match(appJs, /new window\.Hls|Hls\.isSupported/);
  assert.match(appJs, /window\.dashjs/);
  assert.match(appJs, /handleCandidateFailure/);
  assert.match(appJs, /Authorization/);
  assert.match(stylesCss, /@media \(max-width: 720px\)/);
  assert.match(stylesCss, /\.player-overlay/);
  assert.doesNotMatch(stylesCss, /borderRadius:/);
});

test('desktop Server settings and main process wire the off-by-default Web App server', () => {
  const indexHtml = fs.readFileSync(path.join(APP_ROOT, 'src/renderer/index.html'), 'utf8');
  const rendererJs = fs.readFileSync(path.join(APP_ROOT, 'src/renderer/app.js'), 'utf8');
  const mainJs = fs.readFileSync(path.join(APP_ROOT, 'src/main/main.js'), 'utf8');
  const serverRuntimeJs = fs.readFileSync(path.join(APP_ROOT, 'src/main/serverRuntime.js'), 'utf8');
  const preloadJs = fs.readFileSync(path.join(APP_ROOT, 'src/main/preload.js'), 'utf8');

  assert.match(indexHtml, /id="chk-web-app-enabled"/);
  assert.match(indexHtml, /id="chk-web-app-require-pairing"/);
  assert.match(indexHtml, /id="btn-create-pairing-code"/);
  assert.match(indexHtml, /id="web-app-paired-devices-list"/);
  assert.match(indexHtml, /id="web-app-urls-list"/);
  assert.match(indexHtml, /id="web-app-port"/);
  assert.match(indexHtml, /id="web-app-token"/);
  assert.match(rendererJs, /updateWebAppSettings\(/);
  assert.match(rendererJs, /getWebAppStatus\(/);
  assert.match(rendererJs, /renderWebAppStatus/);
  assert.match(rendererJs, /entry\.kind === 'tailscale'/);
  assert.match(rendererJs, /createWebAppPairingCode/);
  assert.match(rendererJs, /revokePairedDevice/);
  assert.match(preloadJs, /updateWebAppSettings/);
  assert.match(preloadJs, /getWebAppStatus/);
  assert.match(preloadJs, /createWebAppPairingCode/);
  assert.match(mainJs, /ipcMain\.handle\('web-app:update'/);
  assert.match(mainJs, /ipcMain\.handle\('web-app:get-status'/);
  assert.match(mainJs, /createServerRuntime/);
  assert.match(mainJs, /webAppStatus: getWebAppStatusSnapshot\(\)/);
  assert.match(mainJs, /pairingStore/);
  assert.match(serverRuntimeJs, /electron-web-app/);
  assert.match(serverRuntimeJs, /pairingRequired/);
  assert.match(serverRuntimeJs, /verifyAuthToken/);
  assert.match(serverRuntimeJs, /webAppInstance\.broadcastEvent\('clutch'/);
  assert.match(serverRuntimeJs, /path\.join\(appRoot, 'src', 'webapp'\)/);
  assert.match(serverRuntimeJs, /\/web\/hls\.min\.js/);
  assert.match(serverRuntimeJs, /\/web\/dash\.all\.min\.js/);
});

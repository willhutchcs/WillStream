'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  normalizeServerHost,
  isWebAppPairingRequired,
  normalizeAllowedOrigins,
  resolveHlsJsPath,
  resolveDashJsPath,
} = require('../src/main/serverRuntime');

test('serverRuntime normalizes hosts, pairing policy, origins, and finds bundled web players', () => {
  assert.equal(normalizeServerHost('127.0.0.1'), '127.0.0.1');
  assert.equal(normalizeServerHost('0.0.0.0'), '0.0.0.0');
  assert.equal(normalizeServerHost('192.168.1.5'), '0.0.0.0');

  assert.equal(isWebAppPairingRequired({ host: '0.0.0.0', requirePairing: true }), true);
  assert.equal(isWebAppPairingRequired({ host: '0.0.0.0', requirePairing: false }), false);
  assert.equal(isWebAppPairingRequired({ host: '127.0.0.1', requirePairing: true }), false);
  assert.equal(isWebAppPairingRequired({}), true);

  assert.deepEqual(
    normalizeAllowedOrigins('https://a.example, http://192.168.1.5:3000\nhttps://b.example'),
    ['https://a.example', 'http://192.168.1.5:3000', 'https://b.example']
  );
  assert.deepEqual(normalizeAllowedOrigins(['https://a.example']), ['https://a.example']);

  const appRoot = path.resolve(__dirname, '..');
  const hls = resolveHlsJsPath(appRoot);
  const dash = resolveDashJsPath(appRoot);
  assert.ok(hls.endsWith('hls.min.js') && fs.existsSync(hls), 'hls.js bundle should resolve');
  assert.ok(dash.endsWith('dash.all.min.js') && fs.existsSync(dash), 'dash.js bundle should resolve');
});

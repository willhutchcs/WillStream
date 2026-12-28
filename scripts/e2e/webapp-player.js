'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { PROJECT_ROOT, sleep, runElectronHarness } = require('./harness');

const WEBAPP_DIR = path.join(PROJECT_ROOT, 'src', 'webapp');
const HLS_PATH = path.join(PROJECT_ROOT, 'node_modules', 'hls.js', 'dist', 'hls.min.js');
const DASH_PATH = path.join(PROJECT_ROOT, 'node_modules', 'dashjs', 'dist', 'modern', 'umd', 'dash.all.min.js');

const PLAYER_HARNESS = `
const { app, BrowserWindow } = require('electron');
const url = process.env.WEBAPP_TEST_URL;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
app.whenReady().then(async () => {
  const consoleErrors = [];
  const win = new BrowserWindow({
    show: false,
    width: 1280,
    height: 900,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.webContents.on('console-message', (_e, level, message) => {
    if (level >= 3) consoleErrors.push(message);
  });
  try {
    await win.loadURL(url);
    await win.webContents.executeJavaScript(\`(() => {
      window.__errs = [];
      window.addEventListener('error', (e) => window.__errs.push(String(e.message || e.error)));
      window.addEventListener('unhandledrejection', (e) => window.__errs.push(String((e.reason && (e.reason.stack || e.reason)) || e.reason)));
      return true;
    })()\`);
    const waitFor = async (expr, label, timeout = 15000) => {
      const end = Date.now() + timeout;
      while (Date.now() < end) {
        if (await win.webContents.executeJavaScript(expr)) return;
        await sleep(150);
      }
      throw new Error('timeout: ' + label);
    };
    await waitFor("document.querySelectorAll('#games-grid .game-card').length === 1", 'game card');
    await win.webContents.executeJavaScript("document.querySelector('#games-grid .watch-btn').click()");
    await waitFor("!document.getElementById('player-overlay').classList.contains('hidden')", 'player overlay');
    await waitFor("document.querySelectorAll('#candidate-list .candidate-btn').length === 2", 'candidate list');
    const initial = await win.webContents.executeJavaScript("(() => ({ options: document.querySelectorAll('#quality-select option').length, activeIndex: Array.from(document.querySelectorAll('#candidate-list .candidate-btn')).findIndex((b) => b.classList.contains('is-active')), qualityValue: document.getElementById('quality-select').value, dashLoaded: Boolean(window.dashjs && window.dashjs.MediaPlayer), title: document.getElementById('player-title').textContent }))()");
    if (initial.options !== 2 || initial.activeIndex !== 0 || initial.qualityValue !== '0' || !initial.dashLoaded) {
      throw new Error('bad initial player state ' + JSON.stringify(initial));
    }
    // Both stub HLS candidates fail; verify automatic failover picks the backup source
    // and reports failure only after all candidates are exhausted.
    await waitFor("document.getElementById('quality-select').value === '1'", 'auto failover to backup source', 20000);
    await waitFor("/playback failed/i.test(document.getElementById('player-message-text').textContent)", 'final playback error', 20000);
    const failedState = await win.webContents.executeJavaScript("(() => ({ activeIndex: Array.from(document.querySelectorAll('#candidate-list .candidate-btn')).findIndex((b) => b.classList.contains('is-active')), message: document.getElementById('player-message-text').textContent }))()");
    if (failedState.activeIndex !== 1 || !/playback failed/i.test(failedState.message)) {
      throw new Error('expected backup candidate to be active after failover: ' + JSON.stringify(failedState));
    }
    await win.webContents.executeJavaScript("document.getElementById('btn-player-close').click()");
    await waitFor("document.getElementById('player-overlay').classList.contains('hidden')", 'player close');

    // Search form path also resolves keywords.
    await win.webContents.executeJavaScript(\`(() => {
      document.getElementById('search-input').value = 'lakers, nba';
      document.getElementById('search-form').requestSubmit();
      return true;
    })()\`);
    await waitFor("!document.getElementById('player-overlay').classList.contains('hidden')", 'search overlay');
    await waitFor("document.querySelectorAll('#candidate-list .candidate-btn').length === 2", 'search candidates');
    await win.webContents.executeJavaScript("document.getElementById('btn-player-close').click()");
    await waitFor("document.getElementById('player-overlay').classList.contains('hidden')", 'search close');
    await sleep(400);
    const errs = await win.webContents.executeJavaScript('window.__errs || []');
    if (errs.length) throw new Error('page errors: ' + JSON.stringify(errs));
    if (consoleErrors.length) throw new Error('console errors: ' + JSON.stringify(consoleErrors));
    console.log('PLAYER_UI_OK ' + JSON.stringify({ initial, failedState }));
    app.exit(0);
  } catch (err) {
    console.error('PLAYER_UI_FAIL', err && (err.stack || err));
    app.exit(1);
  }
});
`;

async function main() {
  const requests = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = url.pathname;
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      const sendJson = (status, data) => {
        res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(data));
      };
      if (pathname === '/api/auth/options') return sendJson(200, { ok: true, pairingRequired: false, tokenRequired: false });
      if (pathname === '/api/tv/stream-tickets') return sendJson(200, { ok: true, mediaToken: 'media-ticket', eventsToken: 'events-ticket' });
      if (pathname === '/api/tv/health') return sendJson(200, { ok: true, app: 'willstream-tv-server', mode: 'stub', sourcesCount: 2, hasBrowserExtractor: true });
      if (pathname === '/api/tv/scoreboard') {
        return sendJson(200, {
          ok: true,
          league: url.searchParams.get('league') || 'nba',
          gameDate: '2026-12-22',
          updatedAt: new Date().toISOString(),
          source: 'stub',
          games: [{
            gameId: 'g1', league: 'nba', status: 'live', statusLabel: 'Q4 • 2:10', quarter: 'Q4', clock: '2:10', period: 4,
            startTimeUTC: new Date().toISOString(), arena: 'Test Arena', seriesText: '',
            awayTeam: { tricode: 'BOS', city: 'Boston', name: 'Celtics', score: 101, record: '20-5', logoUrl: '' },
            homeTeam: { tricode: 'NYK', city: 'New York', name: 'Knicks', score: 99, record: '18-8', logoUrl: '' },
          }],
        });
      }
      if (pathname === '/api/tv/resolve') {
        let parsed = {};
        try { parsed = JSON.parse(body || '{}'); } catch { /* ignore */ }
        requests.push({ method: 'RESOLVE', body: parsed });
        const port = server.address().port;
        const candidates = [
          { index: 0, title: 'Source A', siteName: 'SiteA', kind: 'hls', playable: true, bitrateBps: 3000000, bitrateLabel: '3.00 Mbps', width: 1280, height: 720, proxySessionId: 'sess-1', proxyUrl: `http://127.0.0.1:${port}/missing-a.m3u8` },
          { index: 1, title: 'Source B', siteName: 'SiteB', kind: 'hls', playable: true, bitrateBps: 1500000, bitrateLabel: '1.50 Mbps', width: 640, height: 360, proxySessionId: 'sess-2', proxyUrl: `http://127.0.0.1:${port}/missing-b.m3u8` },
        ];
        return sendJson(200, { ok: true, best: candidates[0], candidates });
      }
      if (req.method === 'DELETE' && pathname.startsWith('/api/tv/sessions/')) {
        requests.push({ method: 'DELETE', sid: decodeURIComponent(pathname.slice('/api/tv/sessions/'.length)) });
        return sendJson(200, { ok: true, deleted: true });
      }
      if (pathname === '/api/tv/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
        res.write('event: connected\ndata: {"ok":true}\n\n');
        return;
      }
      if (pathname.startsWith('/missing-')) {
        requests.push({ method: 'MISSING', pathname });
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end('{"ok":false,"error":"not found"}');
        return;
      }
      const files = {
        '/': [path.join(WEBAPP_DIR, 'index.html'), 'text/html; charset=utf-8'],
        '/web/app.js': [path.join(WEBAPP_DIR, 'app.js'), 'application/javascript; charset=utf-8'],
        '/web/styles.css': [path.join(WEBAPP_DIR, 'styles.css'), 'text/css; charset=utf-8'],
        '/web/favicon.svg': [path.join(WEBAPP_DIR, 'favicon.svg'), 'image/svg+xml'],
        '/web/hls.min.js': [HLS_PATH, 'application/javascript; charset=utf-8'],
        '/web/dash.all.min.js': [DASH_PATH, 'application/javascript; charset=utf-8'],
      };
      if (files[pathname]) {
        const [filePath, contentType] = files[pathname];
        res.writeHead(200, { 'Content-Type': contentType });
        res.end(fs.readFileSync(filePath));
        return;
      }
      sendJson(404, { ok: false, error: 'not found' });
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  try {
    const out = await runElectronHarness(PLAYER_HARNESS, {
      env: { WEBAPP_TEST_URL: `http://127.0.0.1:${port}/` },
      timeoutMs: 60000,
    });
    const resolves = requests.filter((r) => r.method === 'RESOLVE');
    const deletes = requests.filter((r) => r.method === 'DELETE');
    if (resolves.length < 2) throw new Error('Expected 2 resolve requests');
    if (resolves[0].body.gameId !== 'g1') throw new Error('Watch should resolve with gameId');
    if (resolves[1].body.keywords !== 'lakers, nba') throw new Error('Search should resolve with keywords');
    for (const sid of ['sess-1', 'sess-2']) {
      if (!deletes.some((d) => d.sid === sid)) throw new Error(`Expected session ${sid} deletion`);
    }
    console.log('E2E_WEBAPP_PLAYER_OK ' + out.slice(0, 260));
    server.close();
    process.exit(0);
  } catch (err) {
    console.error('E2E_WEBAPP_PLAYER_FAIL', err?.stack || err);
    server.close();
    process.exit(1);
  }
}

main();

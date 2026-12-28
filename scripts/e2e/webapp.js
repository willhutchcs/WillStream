'use strict';

const fs = require('node:fs');
const { getFreePort, sleep, connectCdp, launchWillStream, runElectronHarness } = require('./harness');

function assert(cond, message) {
  if (!cond) throw new Error(`ASSERT FAILED: ${message}`);
}

const UI_HARNESS = `
const { app, BrowserWindow } = require('electron');
const url = process.env.WEBAPP_TEST_URL;
const code = process.env.WEBAPP_TEST_CODE;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
app.whenReady().then(async () => {
  const consoleErrors = [];
  const win = new BrowserWindow({
    show: false,
    width: 390,
    height: 844,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.webContents.on('console-message', (_e, level, message) => {
    if (level >= 3) consoleErrors.push('console:' + level + ':' + message);
  });
  try {
    await win.loadURL(url);
    await win.webContents.executeJavaScript(\`(() => {
      window.__errs = [];
      window.addEventListener('error', (e) => window.__errs.push(String(e.message || e.error)));
      window.addEventListener('unhandledrejection', (e) => window.__errs.push(String((e.reason && (e.reason.stack || e.reason)) || e.reason)));
      return true;
    })()\`);
    await sleep(900);
    const initial = await win.webContents.executeJavaScript(\`(() => ({
      tabs: document.querySelectorAll('#league-tabs .league-tab').length,
      modalHidden: document.getElementById('token-modal').classList.contains('hidden'),
      pairingVisible: !document.getElementById('pairing-fields').classList.contains('hidden'),
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    }))()\`);
    if (initial.modalHidden || !initial.pairingVisible) throw new Error('Expected pairing modal: ' + JSON.stringify(initial));
    if (initial.tabs !== 14) throw new Error('Expected 14 league tabs, got ' + initial.tabs);
    if (initial.overflow) throw new Error('Mobile layout overflows horizontally');

    await win.webContents.executeJavaScript(\`(() => {
      document.getElementById('pairing-code-input').value = \${JSON.stringify(code)};
      document.getElementById('device-name-input').value = 'E2E Browser';
      document.getElementById('token-form').requestSubmit();
      return true;
    })()\`);
    const deadline = Date.now() + 20000;
    let connected = false;
    while (Date.now() < deadline) {
      connected = await win.webContents.executeJavaScript(
        "document.getElementById('connection').classList.contains('is-online') && document.getElementById('token-modal').classList.contains('hidden')"
      );
      if (connected) break;
      await sleep(250);
    }
    if (!connected) throw new Error('Web app did not connect after pairing');

    let settled = null;
    const settleDeadline = Date.now() + 30000;
    while (Date.now() < settleDeadline) {
      const st = await win.webContents.executeJavaScript(\`(() => ({
        loading: !document.getElementById('loading-state').classList.contains('hidden'),
        cards: document.querySelectorAll('#games-grid .game-card').length,
        empty: !document.getElementById('empty-state').classList.contains('hidden'),
        error: !document.getElementById('error-banner').classList.contains('hidden'),
        online: document.getElementById('connection').classList.contains('is-online'),
        modalHidden: document.getElementById('token-modal').classList.contains('hidden'),
        tokenLabel: document.getElementById('btn-token').textContent,
        errors: window.__errs || [],
        overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      }))()\`);
      if (!st.loading) { settled = st; break; }
      await sleep(300);
    }
    if (!settled) throw new Error('Timed out waiting for scoreboard to settle');
    if (!settled.online || !settled.modalHidden) throw new Error('Web app not connected after pairing: ' + JSON.stringify(settled));
    if (settled.errors.length) throw new Error('Page errors: ' + JSON.stringify(settled.errors));
    if (consoleErrors.length) throw new Error('Console errors: ' + JSON.stringify(consoleErrors));
    if (settled.overflow) throw new Error('Settled mobile layout overflows horizontally');
    console.log('WEBAPP_UI_OK ' + JSON.stringify({ initial, settled }));
    app.exit(0);
  } catch (err) {
    console.error('WEBAPP_UI_FAIL', err && (err.stack || err));
    app.exit(1);
  }
});
`;

async function main() {
  const webPort = await getFreePort();
  const debugPort = await getFreePort();
  const { child, tempRoot, logs } = launchWillStream({ debugPort });
  let cdp = null;
  const cleanup = async () => {
    try { cdp?.ws?.close(); } catch { /* ignore */ }
    try { child.kill(); } catch { /* ignore */ }
    await sleep(250);
    try { fs.rmSync(tempRoot, { recursive: true, force: true }); } catch { /* ignore */ }
  };

  try {
    cdp = await connectCdp(debugPort);
    const { evaluate, waitFor } = cdp;
    await waitFor("document.readyState === 'complete' && !!window.willstream && !!window.WillStreamScoreboard", 'renderer ready');
    await sleep(600);

    await evaluate(`(() => {
      document.getElementById('web-app-port').value = ${JSON.stringify(String(webPort))};
      document.getElementById('web-app-host').value = '0.0.0.0';
      document.getElementById('web-app-token').value = '';
      const pairing = document.getElementById('chk-web-app-require-pairing');
      if (pairing) pairing.checked = true;
      const chk = document.getElementById('chk-web-app-enabled');
      chk.checked = true;
      chk.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    await waitFor(
      `window.willstream.getInitialState().then((s) => s.webAppStatus && s.webAppStatus.running && s.webAppStatus.port === ${webPort} && s.webAppStatus.pairingRequired === true)`,
      'web app server running with pairing required'
    );

    const base = `http://127.0.0.1:${webPort}`;
    const indexRes = await fetch(`${base}/`);
    assert(indexRes.status === 200 && (await indexRes.text()).includes('WillStream Web'), 'web app index');
    for (const asset of ['/web/app.js', '/web/styles.css', '/web/hls.min.js', '/web/dash.all.min.js', '/web/favicon.svg']) {
      const res = await fetch(`${base}${asset}`);
      assert(res.status === 200, `asset ${asset} HTTP ${res.status}`);
    }
    const unauthHealth = await fetch(`${base}/api/tv/health`);
    assert(unauthHealth.status === 401, 'pairing-protected API should be 401 without device token');
    const options = await (await fetch(`${base}/api/auth/options`)).json();
    assert(options.ok && options.pairingRequired === true, 'auth options pairingRequired');

    // Generate a pairing code through the actual desktop UI.
    await evaluate("document.getElementById('btn-create-pairing-code').click()");
    await waitFor("!document.getElementById('web-app-pairing-code-wrap').classList.contains('hidden')", 'pairing code visible');
    const pairingCode = await evaluate("document.getElementById('web-app-pairing-code').textContent");
    assert(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/.test(pairingCode), `unexpected pairing code ${pairingCode}`);

    const badPair = await fetch(`${base}/api/auth/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'ZZZ-ZZZ', deviceName: 'Bad' }),
    });
    assert(badPair.status === 400, 'wrong pairing code should fail');

    const pairedRes = await fetch(`${base}/api/auth/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: pairingCode, deviceName: 'E2E Phone' }),
    });
    assert(pairedRes.status === 200, 'valid pairing code should succeed');
    const paired = await pairedRes.json();
    assert(paired.ok && paired.token, 'pairing returns device token');

    const authHealth = await fetch(`${base}/api/tv/health`, { headers: { Authorization: `Bearer ${paired.token}` } });
    assert(authHealth.status === 200, 'device token authorizes API');
    const ticketsRes = await fetch(`${base}/api/tv/stream-tickets`, { headers: { Authorization: `Bearer ${paired.token}` } });
    assert(ticketsRes.status === 200, 'stream tickets endpoint');
    const tickets = await ticketsRes.json();
    assert(tickets.mediaToken && tickets.eventsToken, 'signed stream tickets returned');
    const mediaOnApi = await fetch(`${base}/api/tv/health?token=${encodeURIComponent(tickets.mediaToken)}`);
    assert(mediaOnApi.status === 401, 'media token must be scoped to media/events routes');

    // Refresh desktop UI to see paired device and test revoke UI.
    await evaluate("document.getElementById('btn-refresh-web-app').click()");
    await waitFor("document.querySelectorAll('#web-app-paired-devices-list > div button').length >= 1", 'paired device listed');
    const deviceListText = await evaluate("document.getElementById('web-app-paired-devices-list').innerText");
    assert(deviceListText.includes('E2E Phone'), `paired device name missing: ${deviceListText}`);

    // Generate a second pairing code for the browser UI harness to pair itself.
    await evaluate("document.getElementById('btn-create-pairing-code').click()");
    await waitFor("!document.getElementById('web-app-pairing-code-wrap').classList.contains('hidden')", 'second pairing code');
    const secondCode = await evaluate("document.getElementById('web-app-pairing-code').textContent");
    await runElectronHarness(UI_HARNESS, {
      env: { WEBAPP_TEST_URL: `${base}/`, WEBAPP_TEST_CODE: secondCode },
      timeoutMs: 60000,
    });

    await evaluate("document.getElementById('btn-refresh-web-app').click()");
    await waitFor("document.querySelectorAll('#web-app-paired-devices-list > div button').length >= 2", 'two paired devices listed');
    await evaluate("document.querySelector('#web-app-paired-devices-list > div button').click()");
    await waitFor("document.querySelectorAll('#web-app-paired-devices-list > div button').length === 1", 'device revoked');

    console.log('E2E_WEBAPP_OK');
    await cleanup();
    process.exit(0);
  } catch (err) {
    console.error('E2E_WEBAPP_FAIL', err?.stack || err);
    if (logs()) console.error('APP_LOGS_TAIL', logs().slice(-2500));
    await cleanup();
    process.exit(1);
  }
}

main();

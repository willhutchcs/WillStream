'use strict';

const http = require('node:http');
const fs = require('node:fs');
const { version: APP_VERSION } = require('../../package.json');
const { getFreePort, sleep, connectCdp, launchWillStream } = require('./harness');

function assert(cond, message) {
  if (!cond) throw new Error(`ASSERT FAILED: ${message}`);
}

async function main() {
  const releaseServer = http.createServer((req, res) => {
    if (req.url === '/latest') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        tag_name: 'v1.99.0',
        name: 'WillStream 1.99.0',
        body: 'Automated test release notes for the desktop updater.',
        html_url: 'https://github.com/willhutchcs/WillStream/releases/tag/v1.99.0',
        published_at: '2026-12-24T00:00:00Z',
        assets: [
          {
            name: 'WillStream-TV.apk',
            size: 2237698,
            browser_download_url: 'https://github.com/willhutchcs/WillStream/releases/download/v1.99.0/WillStream-TV.apk',
            url: 'https://api.github.com/repos/willhutchcs/WillStream/releases/assets/1',
          },
          {
            name: 'WillStream-Desktop-1.99.0-win-x64.exe',
            size: 1234,
            browser_download_url: 'https://github.com/willhutchcs/WillStream/releases/download/v1.99.0/WillStream-Desktop-1.99.0-win-x64.exe',
            url: 'https://api.github.com/repos/willhutchcs/WillStream/releases/assets/2',
            digest: `sha256:${'ab'.repeat(32)}`,
          },
        ],
      }));
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'not found' }));
  });
  await new Promise((resolve) => releaseServer.listen(0, '127.0.0.1', resolve));
  const releasePort = releaseServer.address().port;
  const debugPort = await getFreePort();
  const { child, tempRoot, logs } = launchWillStream({
    debugPort,
    env: {
      WILLSTREAM_UPDATE_API_URL: `http://127.0.0.1:${releasePort}/latest`,
      WILLSTREAM_UPDATE_FORCE_RELEASE_CHECK: '1',
    },
  });
  let cdp = null;
  const cleanup = async () => {
    try { cdp?.ws?.close(); } catch { /* ignore */ }
    try { releaseServer.close(); } catch { /* ignore */ }
    try { child.kill(); } catch { /* ignore */ }
    await sleep(250);
    try { fs.rmSync(tempRoot, { recursive: true, force: true }); } catch { /* ignore */ }
  };

  try {
    cdp = await connectCdp(debugPort);
    const { evaluate, waitFor } = cdp;
    await waitFor("document.readyState === 'complete' && !!window.willstream && !!window.WillStreamScoreboard", 'renderer ready');
    await waitFor("!document.getElementById('update-banner').classList.contains('hidden')", 'update banner visible', 15000);
    const banner = await evaluate(`(() => ({
      title: document.getElementById('update-banner-title').textContent,
      sub: document.getElementById('update-banner-sub').textContent,
      installText: document.getElementById('btn-update-install').textContent,
      state: null,
    }))()`);
    assert(/1\.99\.0/.test(banner.title), `banner title missing version: ${JSON.stringify(banner)}`);
    assert(/Automated test release notes/.test(banner.sub), `banner subtitle missing notes: ${JSON.stringify(banner)}`);
    const state = await evaluate('window.willstream.getUpdateState()');
    assert(state.available === true && state.version === '1.99.0', `unexpected update state: ${JSON.stringify(state)}`);
    assert(state.kind === 'github-release' && state.currentVersion === APP_VERSION, `unexpected update metadata: ${JSON.stringify(state)}`);
    assert(state.assetName === 'WillStream-Desktop-1.99.0-win-x64.exe', `wrong asset selected: ${JSON.stringify(state)}`);

    await evaluate("document.getElementById('btn-update-dismiss').click()");
    await waitFor("document.getElementById('update-banner').classList.contains('hidden')", 'update banner hidden after dismiss');
    const dismissed = await evaluate('window.willstream.getUpdateState()');
    assert(dismissed.available === false, `dismiss did not clear update: ${JSON.stringify(dismissed)}`);

    // Manual check in Settings should re-surface the update and show its status.
    await evaluate("document.getElementById('btn-scoreboard-settings').click()");
    await waitFor("!document.getElementById('settings-screen').classList.contains('hidden')", 'settings open');
    await evaluate("document.getElementById('btn-check-updates').click()");
    await waitFor("!document.getElementById('update-banner').classList.contains('hidden')", 'update banner visible after manual check', 15000);
    await waitFor("/Update available.*1\\.99\\.0/i.test(document.getElementById('update-status-text').textContent)", 'settings update status');
    const settingsStatus = await evaluate(`(() => ({
      status: document.getElementById('update-status-text').textContent,
      version: document.getElementById('update-current-version').textContent,
      installHidden: document.getElementById('btn-install-update').classList.contains('hidden'),
    }))()`);
    assert(settingsStatus.version === `v${APP_VERSION}`, `settings version label: ${JSON.stringify(settingsStatus)}`);
    assert(settingsStatus.installHidden === false, `install button hidden: ${JSON.stringify(settingsStatus)}`);

    // Spinner-picture preference defaults off and hides loading artwork across clients.
    const spinnerDefault = await evaluate("document.getElementById('chk-disable-loading-spinner-pictures').checked");
    assert(spinnerDefault === false, 'disable-loading-spinner-pictures should default off');
    const iconsBefore = await evaluate('window.willstream.listLoadingIcons()');
    assert(Array.isArray(iconsBefore) && iconsBefore.length > 0, 'expected loading icons by default');
    await evaluate(`(() => {
      const chk = document.getElementById('chk-disable-loading-spinner-pictures');
      chk.checked = true;
      chk.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    await waitFor("document.documentElement.classList.contains('spinner-pictures-disabled')", 'spinner pictures disabled class');
    await waitFor("document.getElementById('update-status-text').textContent.length > 0", 'update status rendered');
    const afterToggle = await evaluate(`(async () => ({
      settings: (await window.willstream.getInitialState()).settings.disableLoadingSpinnerPictures,
      icons: await window.willstream.listLoadingIcons(),
    }))()`);
    assert(afterToggle.settings === true, `setting not persisted: ${JSON.stringify(afterToggle)}`);
    assert(afterToggle.icons.length === 0, `loading icons should be empty when disabled: ${JSON.stringify(afterToggle)}`);
    console.log('E2E_UPDATER_OK');
    await cleanup();
    process.exit(0);
  } catch (err) {
    console.error('E2E_UPDATER_FAIL', err?.stack || err);
    if (logs()) console.error('APP_LOGS_TAIL', logs().slice(-2500));
    await cleanup();
    process.exit(1);
  }
}

main();

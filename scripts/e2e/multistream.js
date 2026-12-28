'use strict';

const http = require('node:http');
const fs = require('node:fs');
const { getFreePort, sleep, connectCdp, launchWillStream } = require('./harness');

function assert(cond, message) {
  if (!cond) throw new Error(`ASSERT FAILED: ${message}`);
}

async function main() {
  const server = http.createServer((req, res) => {
    const name = (req.url || '/').replace(/^\//, '') || 'home';
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><title>${name}</title></head><body style="margin:0;background:#123456;color:#fff"><h1>${name}</h1></body></html>`);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const httpPort = server.address().port;
  const debugPort = await getFreePort();
  const { child, tempRoot, logs } = launchWillStream({ debugPort });
  let cdp = null;
  const cleanup = async () => {
    try { cdp?.ws?.close(); } catch { /* ignore */ }
    try { server.close(); } catch { /* ignore */ }
    try { child.kill(); } catch { /* ignore */ }
    await sleep(250);
    try { fs.rmSync(tempRoot, { recursive: true, force: true }); } catch { /* ignore */ }
  };

  try {
    cdp = await connectCdp(debugPort);
    const { evaluate, waitFor } = cdp;
    await waitFor("document.readyState === 'complete' && !!window.willstream && !!window.WillStreamPlayer && !!window.WillStreamScoreboard", 'renderer ready');
    await sleep(500);
    await evaluate(`(() => {
      window.__e2eErrors = [];
      window.addEventListener('error', (e) => window.__e2eErrors.push(String(e.message || e.error)));
      window.addEventListener('unhandledrejection', (e) => window.__e2eErrors.push(String((e.reason && (e.reason.stack || e.reason)) || e.reason)));
      return true;
    })()`);

    const pageUrl = (name) => `http://127.0.0.1:${httpPort}/${name}`;
    const load = async (name, extra = {}) => evaluate(`window.willstream.loadStream(${JSON.stringify({
      input: pageUrl(name),
      label: name,
      league: 'nba',
      keywords: `team ${name}, opponent ${name}`,
      gameId: `g-${name}`,
      ...extra,
    })})`);
    const getState = () => evaluate('window.WillStreamPlayer.getStreamState()');

    let r = await load('game-a');
    assert(r?.ok, `first load failed: ${JSON.stringify(r)}`);
    const slotA = r.stream.slots[0].id;
    await sleep(200);

    r = await load('game-b', { append: true, league: 'nfl' });
    assert(r?.ok && r.stream.slots.length === 2, 'append load should produce 2 slots');
    const slotB = r.stream.slots.find((sl) => sl.label === 'game-b').id;
    await sleep(200);
    let state = await getState();
    assert(state.focusedSlotId === slotB, 'second slot should be focused');
    assert(state.slots.find((sl) => sl.id === slotA).isMuted === true, 'solo audio should mute first slot');

    // Layout toggle
    await evaluate("document.getElementById('btn-layout-toggle').click()");
    await waitFor("window.WillStreamPlayer.getStreamState().layoutMode === 'focus'", 'focus layout');
    await evaluate("document.getElementById('btn-layout-toggle').click()");
    await waitFor("window.WillStreamPlayer.getStreamState().layoutMode === 'grid'", 'grid layout');

    // Drawer open/close
    await evaluate("document.getElementById('btn-add-stream').click()");
    await waitFor("document.getElementById('multistream-drawer') && !document.getElementById('multistream-drawer').classList.contains('hidden')", 'drawer visible');
    await evaluate("document.getElementById('btn-close-ms-drawer').click()");
    await waitFor("document.getElementById('multistream-drawer').classList.contains('hidden')", 'drawer hidden');

    // Focus first slot + mute toggle
    await evaluate("document.querySelector('#stream-slots-bar .slot-pill:first-child .slot-focus-btn').click()");
    await waitFor(`window.WillStreamPlayer.getStreamState().focusedSlotId === ${JSON.stringify(slotA)}`, 'focus slot A');
    await evaluate("document.querySelector('#stream-slots-bar .slot-pill:first-child .slot-mini-btn').click()");
    await waitFor(`window.WillStreamPlayer.getStreamState().slots.find((x) => x.id === ${JSON.stringify(slotA)}).isMuted === true`, 'mute toggle');
    await evaluate("document.querySelector('#stream-slots-bar .slot-pill:first-child .slot-mini-btn').click()");
    await waitFor(`window.WillStreamPlayer.getStreamState().slots.find((x) => x.id === ${JSON.stringify(slotA)}).isMuted === false`, 'unmute toggle');

    // Failed appended load rolls back
    const failed = await evaluate(`window.willstream.loadStream(${JSON.stringify({
      input: 'http://127.0.0.1:1/unreachable',
      label: 'bad',
      append: true,
    })})`);
    assert(failed && failed.ok === false, 'unreachable append should fail');
    await sleep(350);
    state = await getState();
    assert(state.slots.length === 2 && state.focusedSlotId === slotA, 'failed append should roll back state');

    // Close focused slot: remaining slot promoted
    await evaluate("document.querySelector('#stream-slots-bar .slot-pill:last-child .slot-close-btn').click()");
    await waitFor("window.WillStreamPlayer.getStreamState().slots.length === 1", 'close slot B');
    state = await getState();
    assert(state.focusedSlotId === slotA && state.layoutMode === 'grid', 'remaining slot focus/layout correct');

    // Fill to 4 slots and reject 5th
    for (const name of ['game-c', 'game-d', 'game-e']) {
      r = await load(name, { append: true });
      assert(r?.ok, `append ${name}`);
    }
    await sleep(250);
    state = await getState();
    assert(state.slots.length === 4, `expected 4 slots, got ${state.slots.length}`);
    const fifth = await load('game-f', { append: true });
    assert(fifth && fifth.ok === false && /Maximum 4/.test(fifth.error || ''), '5th stream rejected');

    // Stop all
    r = await evaluate('window.willstream.stopStream()');
    assert(r && r.active === false && r.slots.length === 0, 'stop clears slots');
    await sleep(200);
    assert(await evaluate("document.getElementById('stream-strip').classList.contains('hidden')"), 'stream strip hidden');
    const errors = await evaluate('window.__e2eErrors');
    assert(Array.isArray(errors) && errors.length === 0, `page errors: ${JSON.stringify(errors)}`);

    console.log('E2E_MULTISTREAM_OK');
    await cleanup();
    process.exit(0);
  } catch (err) {
    console.error('E2E_MULTISTREAM_FAIL', err?.stack || err);
    if (logs()) console.error('APP_LOGS_TAIL', logs().slice(-2500));
    await cleanup();
    process.exit(1);
  }
}

main();

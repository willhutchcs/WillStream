'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const {
  HlsProxyManager,
  rewriteHlsPlaylist,
  rewriteDashManifest,
  getLanUrls,
} = require('../src/core/hlsProxy');
const { AdBlocker } = require('../src/core/adblock');
const { LocalApiServer } = require('../src/main/apiServer');
const { createTvHandlers, extractDirectManifestUrls } = require('../src/main/tvServer');
const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');

test('rewriteHlsPlaylist rewrites variant playlists, segments, keys, maps, and media URIs', () => {
  const input = [
    '#EXTM3U',
    '#EXT-X-VERSION:6',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a1",NAME="eng",URI="/audio/eng.m3u8"',
    '#EXT-X-KEY:METHOD=AES-128,URI="keys/key1.key"',
    '#EXT-X-MAP:URI="init.mp4"',
    '#EXT-X-STREAM-INF:BANDWIDTH=6000000,RESOLUTION=1920x1080',
    '1080p/index.m3u8?token=abc',
    '#EXTINF:2.0,',
    'https://cdn.example/seg_001.ts',
  ].join('\n');

  const out = rewriteHlsPlaylist(
    input,
    'https://origin.example/live/master.m3u8',
    (abs) => `/api/tv/proxy?sid=S1&url=${encodeURIComponent(abs)}`
  );

  assert.ok(out.includes('URI="/api/tv/proxy?sid=S1&url=https%3A%2F%2Forigin.example%2Faudio%2Feng.m3u8"'));
  assert.ok(out.includes('URI="/api/tv/proxy?sid=S1&url=https%3A%2F%2Forigin.example%2Flive%2Fkeys%2Fkey1.key"'));
  assert.ok(out.includes('URI="/api/tv/proxy?sid=S1&url=https%3A%2F%2Forigin.example%2Flive%2Finit.mp4"'));
  assert.ok(out.includes('/api/tv/proxy?sid=S1&url=https%3A%2F%2Forigin.example%2Flive%2F1080p%2Findex.m3u8%3Ftoken%3Dabc'));
  assert.ok(out.includes('/api/tv/proxy?sid=S1&url=https%3A%2F%2Fcdn.example%2Fseg_001.ts'));
});

test('rewriteDashManifest rewrites BaseURL entries cleanly', () => {
  const mpd = '<MPD><Period><BaseURL>media/video/</BaseURL></Period></MPD>';
  const out = rewriteDashManifest(
    mpd,
    'https://cdn.example/dash/stream.mpd',
    (abs) => `/api/tv/proxy?sid=S2&url=${encodeURIComponent(abs)}`
  );
  assert.ok(out.includes('<BaseURL>/api/tv/proxy?sid=S2&amp;url=https%3A%2F%2Fcdn.example%2Fdash%2Fmedia%2Fvideo%2F</BaseURL>'));
});

test('extractDirectManifestUrls extracts unique HLS and DASH URLs', () => {
  const html = `
    <script>var a = "https://edge1.example/hls/live.m3u8?auth=1&amp;x=2";</script>
    <script>var b = "https://edge2.example/dash/main.mpd";</script>
  `;
  const urls = extractDirectManifestUrls(html);
  assert.deepEqual(urls, [
    'https://edge1.example/hls/live.m3u8?auth=1&x=2',
    'https://edge2.example/dash/main.mpd',
  ]);
});

test('TV resolver preserves failed candidate reasons and saves TV diagnostics on the home server', async () => {
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'willstream-tv-diagnostics-'));
  try {
    const handlers = createTvHandlers({
      appRoot: path.resolve(__dirname, '..'),
      userDataDir,
      proxyManager: {},
      mode: 'test',
      findAndProbe: async () => ({
        ok: true,
        diagnostics: { runId: 'failed-candidate-run', events: [] },
        results: [{ ok: false, title: 'mock.example', kind: 'no-stream', error: 'HTTP 404' }],
      }),
    });
    const result = await handlers.tvResolve({ keywords: 'example game' }, { baseUrl: 'http://tv-server.test', authToken: '' });
    assert.equal(result.ok, false);
    assert.equal(result.diagnostics.outcome, 'no-direct-hls-dash-manifest');
    assert.equal(result.diagnostics.candidates[0].error, 'HTTP 404');

    await handlers.tvReportDiagnostic({
      report: { stage: 'player-error', url: 'https://cdn.example/live.m3u8?token=private' },
    });
    const log = await fs.readFile(path.join(userDataDir, 'stream-diagnostics.jsonl'), 'utf8');
    assert.match(log, /cdn\.example\/live\.m3u8/);
    assert.doesNotMatch(log, /token=private/);
  } finally {
    await fs.rm(userDataDir, { recursive: true, force: true });
  }
});

test('HLS proxy retries segments with the manifest Referer when page headers are rejected', async () => {
  const segmentHits = [];
  const fakeSegment = Buffer.from('MEDIA-SEGMENT-DATA');
  const upstream = http.createServer((req, res) => {
    if (req.url === '/master.m3u8') {
      res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
      res.end('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=3000000\nmedia.m3u8\n');
      return;
    }
    if (req.url === '/media.m3u8') {
      res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
      res.end('#EXTM3U\n#EXTINF:2.0,\nseg0.ts\n');
      return;
    }
    if (req.url === '/seg0.ts') {
      segmentHits.push({ referer: req.headers.referer || '', origin: req.headers.origin || '' });
      if (req.headers.origin === 'https://player.mock.example') {
        res.writeHead(403);
        res.end('hotlink denied');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': String(fakeSegment.length) });
      res.end(fakeSegment);
      return;
    }
    res.writeHead(404);
    res.end('nope');
  });
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  const upstreamPort = upstream.address().port;
  const manifestUrl = `http://127.0.0.1:${upstreamPort}/master.m3u8`;

  const manager = new HlsProxyManager();
  const apiServer = new LocalApiServer({
    host: '127.0.0.1',
    port: 0,
    handlers: { tvProxy: (req, res, params) => manager.handleProxyRequest(req, res, params) },
  });
  const base = `http://127.0.0.1:${await apiServer.start(0, '127.0.0.1')}`;
  try {
    const session = manager.createSession({
      manifestUrl,
      referer: 'https://player.mock.example/embed/1',
      origin: 'https://player.mock.example',
    });
    const masterRes = await fetch(`${base}${manager.buildProxyPath(session.id, manifestUrl)}`);
    assert.equal(masterRes.status, 200);
    const masterText = await masterRes.text();
    const variantPath = masterText.split('\n').find((line) => line.startsWith('/api/tv/proxy?'));
    const variantRes = await fetch(`${base}${variantPath}`);
    assert.equal(variantRes.status, 200);
    const variantText = await variantRes.text();
    const segPath = variantText.split('\n').find((line) => line.startsWith('/api/tv/proxy?'));

    const firstSeg = await fetch(`${base}${segPath}`);
    assert.equal(firstSeg.status, 200);
    assert.equal(Buffer.from(await firstSeg.arrayBuffer()).toString('utf8'), 'MEDIA-SEGMENT-DATA');
    assert.equal(segmentHits.length, 2);
    assert.equal(segmentHits[0].origin, 'https://player.mock.example');
    assert.equal(segmentHits[1].referer, manifestUrl);
    assert.equal(segmentHits[1].origin, '');

    const secondSeg = await fetch(`${base}${segPath}`);
    assert.equal(secondSeg.status, 200);
    assert.equal(segmentHits.length, 3);
    assert.equal(segmentHits[2].referer, manifestUrl);
  } finally {
    await apiServer.stop();
    await new Promise((resolve) => upstream.close(resolve));
  }
});

test('End-to-end TV server + HLS proxy forwards spoofed headers, rewrites playlists, streams Range segments, and enforces auth', async () => {
  const receivedHeaders = [];
  const fakeSegment = Buffer.from('0123456789ABCDEF-FAKE-TS-SEGMENT');

  // Mock upstream HLS origin
  const upstream = http.createServer((req, res) => {
    receivedHeaders.push({
      url: req.url,
      referer: req.headers.referer || '',
      origin: req.headers.origin || '',
      range: req.headers.range || '',
    });

    if (req.url === '/master.m3u8') {
      res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
      res.end('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=4500000,RESOLUTION=1280x720\n720p.m3u8\n');
      return;
    }
    if (req.url === '/720p.m3u8') {
      res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
      res.end('#EXTM3U\n#EXTINF:2.0,\nseg0.ts\n');
      return;
    }
    if (req.url === '/seg0.ts') {
      if (req.headers.range === 'bytes=0-9') {
        res.writeHead(206, {
          'Content-Type': 'video/MP2T',
          'Content-Range': `bytes 0-9/${fakeSegment.length}`,
          'Content-Length': '10',
        });
        res.end(fakeSegment.subarray(0, 10));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'video/MP2T', 'Content-Length': String(fakeSegment.length) });
      res.end(fakeSegment);
      return;
    }
    res.writeHead(404);
    res.end('nope');
  });

  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  const upstreamPort = upstream.address().port;
  const upstreamManifest = `http://127.0.0.1:${upstreamPort}/master.m3u8`;

  const adBlocker = new AdBlocker({ useBuiltin: true });
  const proxyManager = new HlsProxyManager({ adBlocker });
  const appRoot = path.resolve(__dirname, '..');

  const handlers = createTvHandlers({
    appRoot,
    proxyManager,
    adBlocker,
    mode: 'test',
    findAndProbe: async () => ({
      ok: true,
      sitesSearched: 1,
      matchedPagesCount: 1,
      diagnostics: { schemaVersion: 1, runId: 'test-run', events: [{ stage: 'embed-probe', outcome: 'playable' }] },
      results: [
        {
          index: 0,
          ok: true,
          shortTitle: 'mock.example 1',
          websiteHost: 'mock.example',
          manifestUrl: upstreamManifest,
          referer: 'https://player.mock.example/embed/1',
          manifestHeaders: {
            referer: 'https://player.mock.example/embed/1',
            origin: 'https://player.mock.example',
          },
          bitrateBps: 4500000,
          bitrateLabel: '4.50 Mbps',
          width: 1280,
          height: 720,
          kind: 'hls-master',
        },
      ],
    }),
  });

  const apiServer = new LocalApiServer({
    host: '127.0.0.1',
    port: 0,
    token: 'tv-secret',
    handlers,
  });

  const apiPort = await apiServer.start(0, '127.0.0.1');
  const base = `http://127.0.0.1:${apiPort}`;

  try {
    // Unauthorized without token
    const unauth = await fetch(`${base}/api/tv/health`);
    assert.equal(unauth.status, 401);

    // Health with Bearer token
    const healthRes = await fetch(`${base}/api/tv/health`, {
      headers: { Authorization: 'Bearer tv-secret' },
    });
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.ok, true);
    assert.equal(health.app, 'willstream-tv-server');
    assert.equal(health.authRequired, true);
    assert.ok(Array.isArray(getLanUrls(apiPort)));

    // Resolve returns proxied playable URL
    const resolveRes = await fetch(`${base}/api/tv/resolve`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tv-secret',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ keywords: 'celtics, lakers', league: 'nba', gameId: '0022600001' }),
    });
    assert.equal(resolveRes.status, 200);
    const resolved = await resolveRes.json();
    assert.equal(resolved.ok, true);
    assert.equal(resolved.isNba, true);
    assert.equal(resolved.diagnostics.runId, 'test-run');
    assert.equal(resolved.candidates.length, 1);
    const cand = resolved.candidates[0];
    assert.ok(cand.proxyUrl.includes('/api/tv/proxy?'));
    assert.ok(cand.proxyUrl.includes('token='));
    assert.equal(cand.proxyUrl.includes('tv-secret'), false, 'proxy URLs must not leak the master token');

    // Fetch master playlist via proxy (auth via query token, just like ExoPlayer!)
    const masterRes = await fetch(cand.proxyUrl);
    assert.equal(masterRes.status, 200);
    const masterText = await masterRes.text();
    assert.ok(masterText.includes('/api/tv/proxy?'));
    assert.ok(masterText.includes('720p.m3u8'));

    // Verify upstream saw spoofed Referer & Origin
    assert.equal(receivedHeaders[0].referer, 'https://player.mock.example/embed/1');
    assert.equal(receivedHeaders[0].origin, 'https://player.mock.example');

    // Follow rewritten variant playlist URL
    const variantPath = masterText.split('\n').find((l) => l.startsWith('/api/tv/proxy?'));
    assert.ok(variantPath);
    const variantRes = await fetch(`${base}${variantPath}`);
    assert.equal(variantRes.status, 200);
    const variantText = await variantRes.text();
    const segPath = variantText.split('\n').find((l) => l.startsWith('/api/tv/proxy?'));
    assert.ok(segPath);

    // Stream binary segment with Range pass-through
    const segRes = await fetch(`${base}${segPath}`, { headers: { Range: 'bytes=0-9' } });
    assert.equal(segRes.status, 206);
    const segBytes = Buffer.from(await segRes.arrayBuffer());
    assert.equal(segBytes.toString('utf8'), '0123456789');

    // Adblock blocks known ad host through proxy
    const adUrl = `${base}/api/tv/proxy?sid=${cand.proxySessionId}&url=${encodeURIComponent('https://doubleclick.net/ad.ts')}&token=tv-secret`;
    const adRes = await fetch(adUrl);
    assert.equal(adRes.status, 403);

    // Path traversal guard on loading icons
    const travRes = await fetch(`${base}/api/tv/assets/loading-icon/${encodeURIComponent('..%2Fpackage.json')}?token=tv-secret`);
    assert.equal(travRes.status, 404);

    // Delete session cleans up
    const delRes = await fetch(`${base}/api/tv/sessions/${cand.proxySessionId}`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer tv-secret' },
    });
    assert.equal(delRes.status, 200);
    assert.equal(proxyManager.getActiveCount(), 0);
  } finally {
    await apiServer.stop();
    await new Promise((resolve) => upstream.close(resolve));
  }
});

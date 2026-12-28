'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { LocalApiServer } = require('../src/main/apiServer');
const { DevicePairingStore } = require('../src/core/devicePairing');

test('LocalApiServer handles CORS preflight, /api/health, and /api/find', async () => {
  let receivedFindBody = null;
  const server = new LocalApiServer({
    port: 0,
    handlers: {
      getStatus: () => ({ stream: { active: false }, sources: [] }),
      findByKeywords: async (body) => {
        receivedFindBody = body;
        return {
          ok: true,
          best: { embedUrl: 'https://player.example/1', bitrateBps: 6500000, bitrateLabel: '6.50 Mbps' },
          results: [{ embedUrl: 'https://player.example/1', bitrateBps: 6500000 }],
        };
      },
      watchStream: async (body) => ({ ok: true, stream: { url: body.input } }),
      stopStream: async () => ({ active: false }),
      updateWindow: async (body) => ({ alwaysOnTop: Boolean(body.alwaysOnTop) }),
      listSources: () => [{ id: '1', name: 'Site 1', url: 'https://site1.example' }],
      saveSource: (body) => ({ ok: true, saved: { id: '2', url: body.url } }),
      deleteSource: (id) => ({ deleted: id === '1' }),
    },
  });

  const port = await server.start(0);
  try {
    const base = `http://127.0.0.1:${port}`;

    // CORS + Private Network preflight
    const preflight = await fetch(`${base}/api/find`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:5173',
        'Access-Control-Request-Private-Network': 'true',
      },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), 'http://localhost:5173');
    assert.equal(preflight.headers.get('access-control-allow-private-network'), 'true');

    // Health check
    const healthRes = await fetch(`${base}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.ok, true);
    assert.equal(health.app, 'willstream');
    assert.equal(health.port, port);

    // Keyword find request from frontend JS
    const findRes = await fetch(`${base}/api/find`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://localhost:5173',
      },
      body: JSON.stringify({ keywords: 'arsenal, premier league', autoPlay: true }),
    });
    assert.equal(findRes.status, 200);
    assert.equal(findRes.headers.get('access-control-allow-origin'), 'http://localhost:5173');
    const findData = await findRes.json();
    assert.equal(findData.ok, true);
    assert.equal(findData.best.bitrateLabel, '6.50 Mbps');
    assert.equal(receivedFindBody.keywords, 'arsenal, premier league');

    // Invalid JSON returns 400
    const badRes = await fetch(`${base}/api/find`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{bad json',
    });
    assert.equal(badRes.status, 400);

    // Unknown route returns 404
    const notFound = await fetch(`${base}/api/does-not-exist`);
    assert.equal(notFound.status, 404);
  } finally {
    await server.stop();
  }
});

test('LocalApiServer enforces optional Bearer token when configured', async () => {
  const server = new LocalApiServer({
    port: 0,
    token: 'secret-123',
    handlers: {
      getStatus: () => ({ stream: { active: false } }),
    },
  });

  const port = await server.start(0);
  try {
    const base = `http://127.0.0.1:${port}`;
    const unauth = await fetch(`${base}/api/health`);
    assert.equal(unauth.status, 401);

    const wrong = await fetch(`${base}/api/health`, {
      headers: { Authorization: 'Bearer wrong' },
    });
    assert.equal(wrong.status, 401);

    const ok = await fetch(`${base}/api/health`, {
      headers: { Authorization: 'Bearer secret-123' },
    });
    assert.equal(ok.status, 200);
  } finally {
    await server.stop();
  }
});

test('LocalApiServer serves public web app assets while protecting API routes with the token', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'willstream-web-static-'));
  const webDir = path.join(tmpDir, 'webapp');
  fs.mkdirSync(webDir, { recursive: true });
  fs.writeFileSync(path.join(webDir, 'index.html'), '<!doctype html><title>Web App</title><h1>WillStream Web</h1>', 'utf8');
  fs.writeFileSync(path.join(webDir, 'app.js'), 'console.log("web app");', 'utf8');
  fs.writeFileSync(path.join(webDir, 'styles.css'), 'body { color: white; }', 'utf8');
  const hlsPath = path.join(tmpDir, 'hls.min.js');
  fs.writeFileSync(hlsPath, 'window.Hls = {};', 'utf8');
  const secretFile = path.join(tmpDir, 'secret.txt');
  fs.writeFileSync(secretFile, 'TOP SECRET', 'utf8');

  const server = new LocalApiServer({
    port: 0,
    token: 'web-secret',
    webAppDir: webDir,
    staticFiles: { '/web/hls.min.js': hlsPath },
    handlers: {
      getStatus: () => ({ stream: { active: false } }),
    },
  });

  const port = await server.start(0);
  try {
    const base = `http://127.0.0.1:${port}`;

    const indexRes = await fetch(`${base}/`);
    assert.equal(indexRes.status, 200);
    assert.match(indexRes.headers.get('content-type'), /text\/html/);
    assert.match(await indexRes.text(), /WillStream Web/);

    const jsRes = await fetch(`${base}/web/app.js`);
    assert.equal(jsRes.status, 200);
    assert.match(jsRes.headers.get('content-type'), /javascript/);
    assert.match(await jsRes.text(), /web app/);

    const cssRes = await fetch(`${base}/web/styles.css`);
    assert.equal(cssRes.status, 200);
    assert.match(cssRes.headers.get('content-type'), /text\/css/);

    const hlsRes = await fetch(`${base}/web/hls.min.js`);
    assert.equal(hlsRes.status, 200);
    assert.match(await hlsRes.text(), /window\.Hls/);

    const headRes = await fetch(`${base}/web/app.js`, { method: 'HEAD' });
    assert.equal(headRes.status, 200);
    assert.equal(await headRes.text(), '');

    // Static assets are public, but API routes still require the token.
    const unauthApi = await fetch(`${base}/api/health`);
    assert.equal(unauthApi.status, 401);
    const authApi = await fetch(`${base}/api/health`, {
      headers: { Authorization: 'Bearer web-secret' },
    });
    assert.equal(authApi.status, 200);
    assert.equal((await authApi.json()).ok, true);

    // Path traversal must not expose files outside the web app directory.
    const traversal = await fetch(`${base}/web/%2e%2e/secret.txt`);
    assert.notEqual(traversal.status, 200);
    assert.doesNotMatch(await traversal.text(), /TOP SECRET/);
  } finally {
    await server.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('LocalApiServer supports device pairing, signed media tokens, CORS allowlisting, and rate limits', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'willstream-auth-'));
  const pairing = new DevicePairingStore(tmpDir);
  let overlayServed = 0;
  const server = new LocalApiServer({
    port: 0,
    pairingRequired: true,
    verifyAuthToken: (token) => pairing.verifyToken(token),
    corsOrigins: ['https://allowed.example'],
    rateLimit: { windowMs: 60000, max: 50 },
    authRateLimit: { windowMs: 60000, max: 20 },
    handlers: {
      authOptions: () => ({ pairingRequired: true }),
      pairDevice: (payload) => pairing.pairDevice(payload),
      getStatus: () => ({ ok: true }),
      tvServeOverlay: (req, res) => {
        overlayServed += 1;
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('overlay-ok');
      },
    },
  });
  const port = await server.start(0);
  const base = `http://127.0.0.1:${port}`;
  try {
    // Public UI/auth metadata, protected API.
    const optionsRes = await fetch(`${base}/api/auth/options`);
    assert.equal(optionsRes.status, 200);
    assert.equal((await optionsRes.json()).pairingRequired, true);
    const blocked = await fetch(`${base}/api/health`);
    assert.equal(blocked.status, 401);

    const created = pairing.createPairingCode();
    const wrongPair = await fetch(`${base}/api/auth/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'ZZZ-ZZZ', deviceName: 'Phone' }),
    });
    assert.equal(wrongPair.status, 400);
    const fresh = pairing.createPairingCode();
    const pairedRes = await fetch(`${base}/api/auth/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: fresh.code || created.code, deviceName: 'Phone' }),
    });
    assert.equal(pairedRes.status, 200);
    const paired = await pairedRes.json();
    assert.ok(paired.token);
    assert.equal(pairing.listDevices().length, 1);

    const health = await fetch(`${base}/api/health`, {
      headers: { Authorization: `Bearer ${paired.token}` },
    });
    assert.equal(health.status, 200);
    assert.equal(health.headers.get('access-control-allow-origin'), null);

    // CORS allowlist checks.
    const preflightAllowed = await fetch(`${base}/api/health`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://allowed.example' },
    });
    assert.equal(preflightAllowed.headers.get('access-control-allow-origin'), 'https://allowed.example');
    const preflightDenied = await fetch(`${base}/api/health`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example' },
    });
    assert.equal(preflightDenied.headers.get('access-control-allow-origin'), null);
    // Same-origin requests are always allowed.
    const sameOrigin = await fetch(`${base}/api/health`, {
      method: 'OPTIONS',
      headers: { Origin: base },
    });
    assert.equal(sameOrigin.headers.get('access-control-allow-origin'), base);

    // Short-lived scoped media tokens work only for media routes.
    const ticketsRes = await fetch(`${base}/api/tv/stream-tickets`, {
      headers: { Authorization: `Bearer ${paired.token}` },
    });
    assert.equal(ticketsRes.status, 200);
    const tickets = await ticketsRes.json();
    assert.ok(tickets.mediaToken && tickets.eventsToken);
    const assetRes = await fetch(`${base}/api/tv/assets/overlay?token=${encodeURIComponent(tickets.mediaToken)}`);
    assert.equal(assetRes.status, 200);
    assert.equal(await assetRes.text(), 'overlay-ok');
    assert.equal(overlayServed, 1);
    const wrongScope = await fetch(`${base}/api/tv/assets/overlay?token=${encodeURIComponent(tickets.eventsToken)}`);
    assert.equal(wrongScope.status, 401);
    const mediaOnApi = await fetch(`${base}/api/health?token=${encodeURIComponent(tickets.mediaToken)}`);
    assert.equal(mediaOnApi.status, 401);

    // Rate limiting returns 429 with Retry-After.
    const limited = new LocalApiServer({
      port: 0,
      rateLimit: { windowMs: 60000, max: 2 },
      handlers: { getStatus: () => ({ ok: true }) },
    });
    const limitedPort = await limited.start(0);
    try {
      const limitedBase = `http://127.0.0.1:${limitedPort}`;
      assert.equal((await fetch(`${limitedBase}/api/health`)).status, 200);
      assert.equal((await fetch(`${limitedBase}/api/health`)).status, 200);
      const tooMany = await fetch(`${limitedBase}/api/health`);
      assert.equal(tooMany.status, 429);
      assert.ok(Number(tooMany.headers.get('retry-after')) >= 1);
    } finally {
      await limited.stop();
    }
  } finally {
    await server.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('LocalApiServer accepts Android TV stream diagnostic reports', async () => {
  let receivedReport = null;
  const server = new LocalApiServer({
    port: 0,
    token: 'tv-diagnostic-secret',
    handlers: {
      tvReportDiagnostic: async ({ report }) => {
        receivedReport = report;
        return { ok: true };
      },
    },
  });
  const port = await server.start(0);
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/tv/diagnostics`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tv-diagnostic-secret',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ report: { stage: 'player-error', errorCode: 'ERROR_CODE_IO_NETWORK_CONNECTION_FAILED' } }),
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).ok, true);
    assert.equal(receivedReport.stage, 'player-error');
  } finally {
    await server.stop();
  }
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { LocalApiServer } = require('../src/main/apiServer');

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

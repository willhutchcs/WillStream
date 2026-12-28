'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const {
  fetchLatestReleaseUpdate,
  downloadReleaseAsset,
  pickReleaseAsset,
  parseSha256Digest,
} = require('../src/core/releaseUpdater');
const { buildFloatingNotifications } = require('../src/core/notificationState');

function makeRelease(overrides = {}) {
  return {
    tag_name: 'v1.3.0',
    name: 'WillStream 1.3.0',
    body: 'Desktop updater + new UI.',
    html_url: 'https://github.com/willhutchcs/WillStream/releases/tag/v1.3.0',
    published_at: '2026-12-24T00:00:00Z',
    assets: [
      {
        name: 'WillStream-TV.apk',
        size: 2200000,
        browser_download_url: 'https://github.com/willhutchcs/WillStream/releases/download/v1.3.0/WillStream-TV.apk',
        url: 'https://api.github.com/repos/willhutchcs/WillStream/releases/assets/1',
      },
      {
        name: 'WillStream-Desktop-1.3.0-win-x64.exe',
        size: 100,
        browser_download_url: 'https://github.com/willhutchcs/WillStream/releases/download/v1.3.0/WillStream-Desktop-1.3.0-win-x64.exe',
        url: 'https://api.github.com/repos/willhutchcs/WillStream/releases/assets/2',
        digest: `sha256:${'ab'.repeat(32)}`,
      },
    ],
    ...overrides,
  };
}

test('fetchLatestReleaseUpdate selects the desktop EXE and works without an access token', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(makeRelease()), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const res = await fetchLatestReleaseUpdate({
    currentVersion: '1.2.0',
    platform: 'win32',
    arch: 'x64',
    fetchImpl,
  });
  assert.equal(res.ok, true);
  assert.equal(res.hasUpdate, true);
  assert.equal(res.version, '1.3.0');
  assert.equal(res.kind, 'github-release');
  assert.equal(res.asset.name, 'WillStream-Desktop-1.3.0-win-x64.exe');
  assert.equal(res.asset.browserUrl.includes('/releases/download/v1.3.0/'), true);
  assert.equal(res.asset.sha256, 'ab'.repeat(32));
  assert.equal(calls[0].url, 'https://api.github.com/repos/willhutchcs/WillStream/releases/latest');
  assert.equal(calls[0].init.headers.Authorization, undefined);
  assert.match(calls[0].init.headers['User-Agent'], /WillStream-Desktop/);
});

test('fetchLatestReleaseUpdate reports up-to-date and handles missing assets', async () => {
  const upToDate = await fetchLatestReleaseUpdate({
    currentVersion: '1.3.0',
    platform: 'win32',
    arch: 'x64',
    fetchImpl: async () => new Response(JSON.stringify(makeRelease()), { status: 200 }),
  });
  assert.equal(upToDate.ok, true);
  assert.equal(upToDate.hasUpdate, false);

  const missing = await fetchLatestReleaseUpdate({
    currentVersion: '1.2.0',
    platform: 'win32',
    arch: 'x64',
    fetchImpl: async () => new Response(JSON.stringify(makeRelease({ assets: [] })), { status: 200 }),
  });
  assert.equal(missing.hasUpdate, false);
  assert.match(missing.error, /no desktop asset/i);
});

test('pickReleaseAsset ignores installers/APKs and parseSha256Digest validates digests', () => {
  const asset = pickReleaseAsset(makeRelease(), 'win32', 'x64');
  assert.equal(asset.name, 'WillStream-Desktop-1.3.0-win-x64.exe');
  assert.equal(parseSha256Digest(`sha256:${'0f'.repeat(32)}`), '0f'.repeat(32));
  assert.equal(parseSha256Digest('not-a-digest'), '');
});

test('downloadReleaseAsset streams, verifies sha256, reports progress, and cleans up on mismatch', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'willstream-release-update-'));
  try {
    const payload = Buffer.from('willstream-update-binary');
    const sha = crypto.createHash('sha256').update(payload).digest('hex');
    const progress = [];
    const asset = {
      name: 'WillStream-Desktop-1.3.0-win-x64.exe',
      size: payload.length,
      browserUrl: 'https://github.com/willhutchcs/WillStream/releases/download/v1.3.0/WillStream-Desktop-1.3.0-win-x64.exe',
      apiUrl: '',
      digest: `sha256:${sha}`,
      sha256: sha,
    };
    const dest = path.join(tmp, 'update.exe');
    const ok = await downloadReleaseAsset({
      asset,
      destinationPath: dest,
      fetchImpl: async () => new Response(payload, { status: 200, headers: { 'content-length': String(payload.length) } }),
      onProgress: (p) => progress.push(p),
    });
    assert.equal(ok.ok, true);
    assert.equal(fs.readFileSync(dest, 'utf8'), payload.toString());
    assert.equal(ok.sha256, sha);
    assert.ok(progress.length >= 1);
    assert.equal(progress[progress.length - 1].percent, 100);

    const badDest = path.join(tmp, 'bad.exe');
    const bad = await downloadReleaseAsset({
      asset: { ...asset, sha256: '0'.repeat(64), digest: `sha256:${'0'.repeat(64)}` },
      destinationPath: badDest,
      fetchImpl: async () => new Response(payload, { status: 200 }),
    });
    assert.equal(bad.ok, false);
    assert.match(bad.error, /checksum mismatch/i);
    assert.equal(fs.existsSync(badDest), false);
    assert.equal(fs.existsSync(`${badDest}.download`), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('floating update notification formats release progress', () => {
  const items = buildFloatingNotifications({
    updateAlert: {
      hasUpdate: true,
      kind: 'github-release',
      version: '1.3.0',
      releaseName: 'WillStream 1.3.0',
      releaseNotes: 'Desktop updater and new UI.',
      updating: true,
      progress: 42,
    },
    slotsCount: 0,
  });
  assert.equal(items.length, 1);
  assert.equal(items[0].badge, 'APP UPDATE');
  assert.match(items[0].title, /Downloading update v1\.3\.0 \(42%\)/);
  assert.equal(items[0].buttons[0].disabled, true);

  const available = buildFloatingNotifications({
    updateAlert: {
      hasUpdate: true,
      kind: 'github-release',
      version: '1.3.0',
      releaseName: 'WillStream 1.3.0',
      releaseNotes: 'Desktop updater and new UI.',
    },
    slotsCount: 0,
  });
  assert.match(available[0].title, /Update Available \(v1\.3\.0\)/);
  assert.deepEqual(available[0].buttons.map((b) => b.id), ['update', 'dismiss']);
});

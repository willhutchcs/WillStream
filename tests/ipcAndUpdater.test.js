'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const {
  IPC_CHANNELS,
  IPC_INVOKE_CHANNELS,
  validateIpcPayload,
} = require('../src/core/ipcContract');
const {
  compareVersions,
  checkSignedReleaseUpdate,
  downloadVerifiedArtifact,
  pickArtifactForPlatform,
} = require('../src/core/signedUpdater');
const { signUpdateManifest } = require('../src/core/updateVerifier');

test('IPC contract covers every preload invoke and validates sensitive payloads', () => {
  const appRoot = path.resolve(__dirname, '..');
  const mainJs = fs.readFileSync(path.join(appRoot, 'src/main/main.js'), 'utf8');
  const preloadJs = fs.readFileSync(path.join(appRoot, 'src/main/preload.js'), 'utf8');
  const handles = [...new Set([...mainJs.matchAll(/ipcMain\.handle\('([^']+)'/g)].map((m) => m[1]))].sort();
  const invokes = [...new Set([...preloadJs.matchAll(/ipcRenderer\.invoke\('([^']+)'/g)].map((m) => m[1]))].sort();

  assert.deepEqual([...IPC_INVOKE_CHANNELS].sort(), invokes);
  for (const channel of invokes) {
    assert.ok(handles.includes(channel), `preload invokes unregistered channel ${channel}`);
    assert.ok(IPC_INVOKE_CHANNELS.includes(channel), `channel missing from IPC contract: ${channel}`);
  }
  assert.ok(Object.values(IPC_CHANNELS).includes(IPC_CHANNELS.WEB_APP_UPDATE));

  assert.equal(validateIpcPayload(IPC_CHANNELS.WEB_APP_UPDATE, { port: 17847, host: '0.0.0.0' }).ok, true);
  assert.equal(validateIpcPayload(IPC_CHANNELS.WEB_APP_UPDATE, { port: 22 }).ok, false);
  assert.equal(validateIpcPayload(IPC_CHANNELS.TV_SERVER_UPDATE, { host: '8.8.8.8' }).ok, false);
  assert.equal(validateIpcPayload(IPC_CHANNELS.STREAM_LOAD, { input: 'https://example.test' }).ok, true);
  assert.equal(validateIpcPayload(IPC_CHANNELS.STREAM_LOAD, {}).ok, false);
  assert.equal(validateIpcPayload(IPC_CHANNELS.STREAM_SET_LAYOUT, 'focus').ok, true);
  assert.equal(validateIpcPayload(IPC_CHANNELS.STREAM_SET_LAYOUT, 'tiles').ok, false);
});

test('signed update flow verifies manifest, version comparison, and artifact checksums', async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const publicPem = publicKey.export({ type: 'spki', format: 'pem' });
  const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const bytes = Buffer.from('installer-bytes-for-signed-update');
  const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');

  assert.equal(compareVersions('1.10.0', '1.2.0'), 1);
  assert.equal(compareVersions('1.0.0', '1.0.0'), 0);
  assert.equal(compareVersions('0.9.9', '1.0.0'), -1);

  const manifest = signUpdateManifest({
    schemaVersion: 1,
    channel: 'stable',
    version: '2.0.0',
    publishedAt: '2026-12-22T00:00:00.000Z',
    artifacts: [{
      platform: process.platform,
      arch: process.arch,
      url: 'https://updates.example/WillStream-installer',
      sha256,
      size: bytes.length,
    }],
  }, privatePem);

  const fakeFetch = async (url) => {
    if (String(url).includes('manifest')) {
      return { ok: true, status: 200, json: async () => manifest };
    }
    return {
      ok: true,
      status: 200,
      headers: { get: () => String(bytes.length) },
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    };
  };

  const checked = await checkSignedReleaseUpdate({
    manifestUrl: 'https://updates.example/manifest.json',
    publicKeyPem: publicPem,
    currentVersion: '1.0.0',
    platform: process.platform,
    arch: process.arch,
    fetchImpl: fakeFetch,
  });
  assert.equal(checked.ok, true);
  assert.equal(checked.hasUpdate, true);
  assert.equal(checked.kind, 'signed');
  assert.equal(checked.version, '2.0.0');
  assert.ok(pickArtifactForPlatform(checked.manifest, process.platform, process.arch));

  const noUpdate = await checkSignedReleaseUpdate({
    manifestUrl: 'https://updates.example/manifest.json',
    publicKeyPem: publicPem,
    currentVersion: '2.0.1',
    fetchImpl: fakeFetch,
  });
  assert.equal(noUpdate.hasUpdate, false);

  const tampered = await checkSignedReleaseUpdate({
    manifestUrl: 'https://updates.example/manifest.json',
    publicKeyPem: publicPem,
    currentVersion: '1.0.0',
    fetchImpl: async (url) => {
      if (String(url).includes('manifest')) {
        return { ok: true, status: 200, json: async () => ({ ...manifest, version: '9.9.9' }) };
      }
      return fakeFetch(url);
    },
  });
  assert.equal(tampered.ok, false);

  const dest = path.join(require('node:os').tmpdir(), `willstream-update-${Date.now()}.bin`);
  try {
    const downloaded = await downloadVerifiedArtifact({
      artifact: manifest.artifacts[0],
      destinationPath: dest,
      fetchImpl: fakeFetch,
    });
    assert.equal(downloaded.ok, true);
    assert.equal(fs.readFileSync(dest, 'utf8'), bytes.toString('utf8'));

    const badDownload = await downloadVerifiedArtifact({
      artifact: { ...manifest.artifacts[0], sha256: '0'.repeat(64) },
      destinationPath: `${dest}.bad`,
      fetchImpl: fakeFetch,
    });
    assert.equal(badDownload.ok, false);
    assert.equal(fs.existsSync(`${dest}.bad`), false);
  } finally {
    fs.rmSync(dest, { force: true });
  }
});

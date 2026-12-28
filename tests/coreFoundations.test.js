'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createSignedTokenSigner } = require('../src/core/signedTokens');
const { RateLimiter } = require('../src/core/rateLimiter');
const { DevicePairingStore } = require('../src/core/devicePairing');
const { createSecretCodec } = require('../src/core/secretCodec');
const { ProviderHealth, ProviderRegistry, createDefaultProviders } = require('../src/core/providerRegistry');
const { signUpdateManifest, verifyUpdateManifest, verifyArtifactFile } = require('../src/core/updateVerifier');
const { createLogger, redactValue } = require('../src/core/logger');
const { summarizeProcessMetrics, evaluatePerformanceBudget } = require('../src/core/performanceBudget');
const {
  applyFocusToSlots,
  resolveCloseTransition,
  cycleFocusId,
  normalizeLayoutMode,
} = require('../src/core/streamSessionCore');
const {
  backupModelFiles,
  recordModelVersion,
  rollbackModel,
  getModelRegistryStatus,
  ModelTelemetry,
} = require('../src/core/modelRegistry');

test('signedTokens signs, verifies scope/expiry, and rejects tampering', () => {
  const signer = createSignedTokenSigner('test-secret');
  const now = 1_700_000_000_000;
  const token = signer.sign('media', 60_000, now);
  assert.equal(signer.verify(token, 'media', now + 1000).scope, 'media');
  assert.equal(signer.verify(token, 'events', now + 1000), null);
  assert.equal(signer.verify(token, 'media', now + 61_000), null);
  assert.equal(signer.verify(`${token}x`, 'media', now + 1000), null);
  assert.equal(createSignedTokenSigner('other-secret').verify(token, 'media', now + 1000), null);
});

test('RateLimiter enforces windows and resets after expiry', () => {
  const limiter = new RateLimiter({ windowMs: 1000, max: 2 });
  assert.equal(limiter.check('ip', 0).allowed, true);
  assert.equal(limiter.check('ip', 100).allowed, true);
  const blocked = limiter.check('ip', 200);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAfterSec, 1);
  assert.equal(limiter.check('ip', 1200).allowed, true);
});

test('DevicePairingStore issues expiring codes, hashes paired tokens, and revokes devices', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'willstream-pairing-'));
  try {
    let now = 1_700_000_000_000;
    const store = new DevicePairingStore(tmpDir, { now: () => now });
    const created = store.createPairingCode({ now });
    assert.match(created.code, /^[A-Z0-9]{3}-[A-Z0-9]{3}$/);

    const wrong = store.pairDevice({ code: 'ZZZ-ZZZ', deviceName: 'Phone', now: now + 1000 });
    assert.equal(wrong.ok, false);
    // Cancel the failed attempt and create a fresh code for the success path.
    store.cancelPairingCode();
    const code2 = store.createPairingCode({ now: now + 2000 });
    const paired = store.pairDevice({ code: code2.code, deviceName: 'Phone', now: now + 3000 });
    assert.equal(paired.ok, true);
    assert.ok(paired.token.length > 20);

    const rawStored = fs.readFileSync(path.join(tmpDir, 'paired-devices.json'), 'utf8');
    assert.doesNotMatch(rawStored, new RegExp(paired.token));
    assert.match(rawStored, /tokenHash/);

    const reloaded = new DevicePairingStore(tmpDir, { now: () => now + 4000 });
    assert.equal(reloaded.verifyToken(paired.token, { now: now + 4000 }).name, 'Phone');
    assert.equal(reloaded.verifyToken('wrong-token'), null);
    assert.equal(reloaded.listDevices().length, 1);
    assert.equal(reloaded.revokeDevice(paired.deviceId), true);
    assert.equal(reloaded.verifyToken(paired.token, { now: now + 5000 }), null);

    const expired = reloaded.createPairingCode({ now });
    const expiredRes = reloaded.pairDevice({ code: expired.code, deviceName: 'Late', now: now + expired.ttlMs + 1 });
    assert.equal(expiredRes.ok, false);
    assert.equal(store.getActivePairingCode(now + 1), null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('secretCodec encrypts and decodes values while tolerating legacy plaintext', () => {
  const backend = {
    encrypt: (value) => Buffer.from(`enc:${value}`).toString('base64'),
    decrypt: (encoded) => Buffer.from(encoded, 'base64').toString('utf8').replace(/^enc:/, ''),
  };
  const codec = createSecretCodec(backend);
  const encoded = codec.encode('my-secret-token');
  assert.ok(encoded.startsWith('enc:v1:'));
  assert.equal(codec.encode(encoded), encoded);
  assert.equal(codec.decode(encoded), 'my-secret-token');
  assert.equal(codec.decode('legacy-plain'), 'legacy-plain');
  assert.equal(createSecretCodec(null).available, false);
  assert.equal(createSecretCodec(null).encode('plain'), 'plain');
});

test('ProviderRegistry wraps adapters with circuit breakers and health scores', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'willstream-provider-'));
  try {
    let now = 1000;
    const health = new ProviderHealth({
      filePath: path.join(tmpDir, 'provider-health.json'),
      failureThreshold: 2,
      cooldownMs: 5000,
      now: () => now,
    });
    let calls = 0;
    const registry = new ProviderRegistry({ health });
    registry.register({
      id: 'fake',
      matches: () => true,
      search: async ({ site }) => {
        calls += 1;
        if (site.fail) return { matches: [], requestFailed: true, error: 'boom' };
        return { matches: [{ url: 'https://example/game', score: 100 }] };
      },
    });
    const site = { id: 's1', name: 'Site 1', url: 'https://s1.example' };
    const ok = await registry.searchSite(site, ['nba'], { now: () => now });
    assert.equal(ok.matches.length, 1);
    assert.ok(health.score('s1') > 0.9);

    const badSite = { id: 's2', name: 'Site 2', url: 'https://s2.example', fail: true };
    await registry.searchSite(badSite, ['nba'], { now: () => now });
    await registry.searchSite(badSite, ['nba'], { now: () => now });
    assert.equal(health.isCircuitOpen('s2', now), true);
    const before = calls;
    const skipped = await registry.searchSite(badSite, ['nba'], { now: () => now });
    assert.equal(skipped.circuitOpen, true);
    assert.equal(calls, before);
    now += 6000;
    assert.equal(health.isCircuitOpen('s2', now), false);
    await registry.searchSite(badSite, ['nba'], { now: () => now });
    assert.equal(calls, before + 1);

    const persisted = JSON.parse(fs.readFileSync(path.join(tmpDir, 'provider-health.json'), 'utf8'));
    assert.equal(persisted.s1.success, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('site provider skips browser scraping in fast batch mode for static pages and uses it on full/fallback path', async () => {
  let browserCalls = 0;
  const providers = createDefaultProviders({
    isSports4u: () => false,
    searchSports4uEvents: async () => [],
    fetchAndScrapeSite: async () => ({ matches: [], dynamicShell: false, jsonStreamCatalog: null }),
    searchJsonStreamCatalog: async () => [],
    scrapeSiteWithBrowser: async () => { browserCalls += 1; return { matches: [{ url: 'https://site.example/game', score: 120 }] }; },
    withDiscoverySlot: async (work) => work(),
    adBlocker: null,
  });
  const provider = providers.find((item) => item.id === 'site-scraper');
  const streamSession = { fetch: async () => ({}) };
  const site = { id: 's1', name: 'Site', url: 'https://site.example' };
  const fast = await provider.search({ site, keywords: ['game'], streamSession, fastMode: true, batch: true });
  assert.equal(browserCalls, 0);
  assert.deepEqual(fast.matches, []);
  const slow = await provider.search({ site, keywords: ['game'], streamSession, fastMode: true, batch: false });
  assert.equal(browserCalls, 1);
  assert.equal(slow.matches.length, 1);
});

test('updateVerifier validates Ed25519 manifests and artifact checksums', () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const publicPem = publicKey.export({ type: 'spki', format: 'pem' });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'willstream-update-'));
  try {
    const artifactPath = path.join(tmpDir, 'WillStream-setup.exe');
    fs.writeFileSync(artifactPath, 'signed-installer-bytes');
    const sha256 = crypto.createHash('sha256').update('signed-installer-bytes').digest('hex');
    const baseManifest = {
      schemaVersion: 1,
      channel: 'stable',
      version: '1.2.3',
      publishedAt: '2026-12-22T00:00:00.000Z',
      artifacts: [{ platform: 'win', arch: 'x64', url: 'https://example/WillStream-setup.exe', sha256, size: 22 }],
    };
    const signed = signUpdateManifest(baseManifest, privateKey.export({ type: 'pkcs8', format: 'pem' }));
    assert.equal(verifyUpdateManifest(signed, publicPem).ok, true);
    assert.equal(verifyUpdateManifest({ ...signed, version: '9.9.9' }, publicPem).ok, false);
    assert.equal(verifyUpdateManifest({ ...signed, signature: '' }, publicPem).ok, false);
    assert.equal(verifyArtifactFile(artifactPath, baseManifest.artifacts[0]).ok, true);
    assert.equal(verifyArtifactFile(artifactPath, { ...baseManifest.artifacts[0], sha256: '0'.repeat(64) }).ok, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('logger writes redacted JSON lines and rotates; performance budget evaluates metrics', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'willstream-log-'));
  try {
    let ticks = 0;
    const logger = createLogger({
      dir: tmpDir,
      maxBytes: 220,
      maxFiles: 3,
      now: () => new Date(1_700_000_000_000 + (ticks++) * 1000),
    });
    logger.info('request', { url: 'http://host/x?token=secret', password: 'p', ok: true });
    logger.error('boom', { Authorization: 'Bearer abc', msg: 'failed' });
    logger.info('third', { value: 'x'.repeat(180) });
    const recent = logger.readRecent(10);
    assert.ok(recent.length >= 1);
    const text = fs.readFileSync(logger.filePath, 'utf8');
    assert.doesNotMatch(text, /secret|Bearer abc/);
    assert.ok(fs.existsSync(`${logger.filePath}.1`));
    assert.equal(redactValue({ token: 'abc', nested: { secret: 'x' } }).token, '[redacted]');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  const summary = summarizeProcessMetrics([
    { pid: 1, type: 'Browser', memory: { workingSetSize: 200 * 1024 }, cpu: { percentCPUUsage: 2 } },
    { pid: 2, type: 'Tab', memory: { workingSetSize: 512 * 1024 }, cpu: { percentCPUUsage: 5 } },
  ]);
  assert.equal(summary.totals.workingSetMB, 712);
  assert.equal(summary.totals.rendererWorkingSetMB, 512);
  assert.equal(evaluatePerformanceBudget(summary, { slotsCount: 4, budget: { maxTotalWorkingSetMB: 1000 } }).withinBudget, true);
  const over = evaluatePerformanceBudget(summary, { slotsCount: 5, budget: { maxTotalWorkingSetMB: 500 } });
  assert.equal(over.withinBudget, false);
  assert.equal(over.violations.length, 2);
});

test('streamSessionCore handles focus, close promotion, cycling, and layout normalization', () => {
  const slots = [
    { id: 'slot-1', isMuted: true },
    { id: 'slot-2', isMuted: false },
    { id: 'slot-3', isMuted: true },
  ];
  applyFocusToSlots(slots, 'slot-1', { soloAudio: true });
  assert.deepEqual(slots.map((s) => s.isMuted), [false, true, true]);
  const closed = resolveCloseTransition(slots, 'slot-1', 'slot-1');
  assert.equal(closed.wasFocused, true);
  assert.equal(closed.promoted.id, 'slot-2');
  assert.equal(closed.nextFocusedId, 'slot-2');
  assert.equal(closed.remaining.length, 2);
  const notFocused = resolveCloseTransition(slots, 'slot-3', 'slot-1');
  assert.equal(notFocused.wasFocused, false);
  assert.equal(notFocused.nextFocusedId, 'slot-1');
  assert.equal(cycleFocusId(slots, 'slot-1', -1), 'slot-3');
  assert.equal(cycleFocusId(slots, 'slot-3', 1), 'slot-1');
  assert.equal(normalizeLayoutMode('focus', 1), 'grid');
  assert.equal(normalizeLayoutMode('focus', 3), 'focus');
});

test('modelRegistry backs up, versions, rolls back, and telemetry tracks counters', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'willstream-models-'));
  try {
    const onnxPath = path.join(tmpDir, 'willblock', 'soccer_vs_ad.onnx');
    const weightsPath = path.join(tmpDir, 'willblock', 'models', 'soccer_vs_ad.pth');
    fs.mkdirSync(path.dirname(onnxPath), { recursive: true });
    fs.writeFileSync(onnxPath, 'v1-onnx');
    fs.mkdirSync(path.dirname(weightsPath), { recursive: true });
    fs.writeFileSync(weightsPath, 'v1-weights');

    const backup = backupModelFiles({ appRoot: tmpDir, sport: 'soccer', onnxPath, weightsPath });
    assert.ok(backup.id.startsWith('soccer-'));
    assert.ok(fs.existsSync(onnxPath));
    fs.writeFileSync(onnxPath, 'v2-onnx');
    fs.writeFileSync(weightsPath, 'v2-weights');
    recordModelVersion({ appRoot: tmpDir, sport: 'soccer', onnxPath, weightsPath, metrics: { valAcc: 0.99 } });

    let status = getModelRegistryStatus(tmpDir);
    assert.equal(status.models.soccer.metrics.valAcc, 0.99);
    assert.equal(status.backups.soccer.length, 1);

    const rolled = rollbackModel({ appRoot: tmpDir, sport: 'soccer' });
    assert.equal(rolled.ok, true);
    assert.equal(fs.readFileSync(onnxPath, 'utf8'), 'v1-onnx');
    assert.equal(fs.readFileSync(weightsPath, 'utf8'), 'v1-weights');
    status = getModelRegistryStatus(tmpDir);
    assert.equal(status.backups.soccer.length, 0);

    const telemetry = new ModelTelemetry({ filePath: path.join(tmpDir, 'telemetry.json'), flushThrottleMs: 0 });
    telemetry.record('soccer', 'scan', 1);
    telemetry.record('soccer', 'ad', 1);
    telemetry.record('soccer', 'wrongRead', 2);
    assert.equal(telemetry.snapshot().sports.soccer.scan, 1);
    assert.equal(telemetry.snapshot().totals.wrongRead, 2);
    assert.equal(fs.existsSync(path.join(tmpDir, 'telemetry.json')), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

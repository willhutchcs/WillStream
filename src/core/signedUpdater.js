'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { verifyUpdateManifest } = require('./updateVerifier');

const MAX_UPDATE_ARTIFACT_BYTES = 500 * 1024 * 1024;

function compareVersions(a, b) {
  const parse = (v) => String(v || '').replace(/^v/i, '').split('.').map((p) => Number.parseInt(p, 10) || 0);
  const left = parse(a);
  const right = parse(b);
  const len = Math.max(left.length, right.length);
  for (let i = 0; i < len; i += 1) {
    const diff = (left[i] || 0) - (right[i] || 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

async function fetchSignedUpdateManifest({ manifestUrl, publicKeyPem, fetchImpl = globalThis.fetch, now = Date.now() }) {
  if (!manifestUrl) return { ok: false, hasUpdate: false, error: 'No signed update feed URL configured.' };
  if (!publicKeyPem) return { ok: false, error: 'Update public key is not configured.' };
  try {
    const res = await fetchImpl(manifestUrl, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const manifest = await res.json();
    const verification = verifyUpdateManifest(manifest, publicKeyPem, now);
    if (!verification.ok) return { ok: false, error: verification.error };
    return { ok: true, manifest, verified: true };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}

function pickArtifactForPlatform(manifest, platform = process.platform, arch = process.arch) {
  const artifacts = Array.isArray(manifest?.artifacts) ? manifest.artifacts : [];
  return artifacts.find((a) => a.platform === platform && a.arch === arch)
    || artifacts.find((a) => a.platform === platform)
    || null;
}

async function downloadVerifiedArtifact({ artifact, destinationPath, fetchImpl = globalThis.fetch }) {
  if (!artifact?.url || !artifact?.sha256) {
    return { ok: false, error: 'Update artifact metadata is incomplete.' };
  }
  const dest = path.resolve(destinationPath);
  const tmp = `${dest}.download`;
  try {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const res = await fetchImpl(artifact.url, { signal: AbortSignal.timeout(120_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const contentLength = Number(res.headers?.get?.('content-length') || 0);
    if (contentLength > MAX_UPDATE_ARTIFACT_BYTES) throw new Error('Update artifact exceeds size limit.');
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length > MAX_UPDATE_ARTIFACT_BYTES) throw new Error('Update artifact exceeds size limit.');
    const actual = crypto.createHash('sha256').update(bytes).digest('hex');
    if (actual !== String(artifact.sha256).toLowerCase()) {
      throw new Error('Update artifact checksum mismatch.');
    }
    if (artifact.size && Number(artifact.size) !== bytes.length) {
      throw new Error('Update artifact size mismatch.');
    }
    fs.writeFileSync(tmp, bytes);
    fs.renameSync(tmp, dest);
    return { ok: true, path: dest, bytes: bytes.length, sha256: actual };
  } catch (err) {
    try {
      if (fs.existsSync(tmp)) fs.rmSync(tmp, { force: true });
    } catch {
      // Ignore temp cleanup errors.
    }
    return { ok: false, error: err?.message || String(err) };
  }
}

async function checkSignedReleaseUpdate({
  manifestUrl,
  publicKeyPem,
  currentVersion,
  platform = process.platform,
  arch = process.arch,
  fetchImpl = globalThis.fetch,
  now = Date.now(),
} = {}) {
  const result = await fetchSignedUpdateManifest({ manifestUrl, publicKeyPem, fetchImpl, now });
  if (!result.ok) return { ok: false, hasUpdate: false, error: result.error };
  const artifact = pickArtifactForPlatform(result.manifest, platform, arch);
  if (!artifact) return { ok: true, hasUpdate: false, reason: 'No artifact for this platform.' };
  const hasUpdate = compareVersions(result.manifest.version, currentVersion) > 0;
  return {
    ok: true,
    hasUpdate,
    manifest: result.manifest,
    artifact,
    version: result.manifest.version,
    currentVersion,
    latestMessage: hasUpdate ? `Signed release v${result.manifest.version} available` : '',
    remoteSha: `signed:${result.manifest.version}`,
    branch: result.manifest.channel || 'stable',
    behindCount: hasUpdate ? 1 : 0,
    kind: 'signed',
  };
}

module.exports = {
  compareVersions,
  fetchSignedUpdateManifest,
  pickArtifactForPlatform,
  downloadVerifiedArtifact,
  checkSignedReleaseUpdate,
};
